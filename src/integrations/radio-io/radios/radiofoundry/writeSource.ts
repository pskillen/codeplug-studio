/**
 * The bytes a cable write may send: the same image as `codeplug.bin`, plus the
 * mask of addresses that serialiser stored. The DMR ID database is added only
 * when the write source includes the directory. With the library's contacts in
 * the write, the contact table is replaced. Without them, or with contacts
 * alone, `contactTable` says how it is fitted to the radio's own table, which
 * is known only after the pre-write read (`fitContactTable`).
 */

import { contactIdForMode, contactModes } from '@core/domain/digitalContactModes.ts';
import { radioFoundryAprsDestination } from '@core/import-export/formats/radiofoundry/aprsDestination.ts';
import {
  pushGeneralInfoWarning,
  pushGeneralWarning,
  type ExportWarning,
} from '@core/import-export/exportWarning.ts';
import { skipContacts, type ContactListOutcome } from '@core/domain/contactListOutcome.ts';
import { normalizeM17ContactCallsign } from '@core/domain/m17Address.ts';
import {
  M17_CONTACT_TYPE,
  RADIOFOUNDRY_M17_CONTACTS_FEATURE,
  mergeRadioKindContacts,
} from '@core/import-export/formats/radiofoundry/contactRecords.ts';
import {
  fitCodeplugContacts,
  mergeLibraryContacts,
  namedContactSlots,
  type ReadStored,
} from '@core/import-export/formats/radiofoundry/contactTableMerge.ts';
import type { CpsExportOptions } from '@core/import-export/types.ts';
import {
  ALL_CALL_DMR_ID,
  CHANNEL_RECORD_SIZE,
  CHANNELS_PER_BANK,
  CONTACT_BASE,
  CONTACT_RECORD_SIZE,
  RADIOFOUNDRY_IMAGE_SIZE,
  RX_LIST_BASE,
  RX_LIST_LENGTH,
  RX_LIST_RECORD_SIZE,
  channelSlotAddress,
} from '@core/import-export/formats/radiofoundry/layout.ts';
import { RADIOFOUNDRY_TALK_TARGET_RANGE } from '@core/import-export/formats/radiofoundry/contactScope.ts';
import {
  SETTINGS_AREA_KEPT_NOTE,
  radioFoundryLibraryContactRecords,
  serialiseRadioFoundryCodeplug,
} from '@core/import-export/formats/radiofoundry/serialise.ts';
import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';
import { withOnlyCalledContacts, type AssembledBuild } from '@core/services/assemble.ts';
import type { RadioDigitalContactDto } from '../../radioWriteProjection.ts';
import { DM32UV_RADIOFOUNDRY_CABLE_BOARD, type RadioFoundryCableBoard } from './board.ts';
import { BLOCK_SIZE } from './constants.ts';
import {
  DMR_ID_DATABASE_ADDRESS,
  DMR_ID_DATABASE_AREA2_ADDRESS,
  encodeDmrIdDatabase,
  type DmrIdDatabaseRow,
} from './idDatabase.ts';

/** Open-firmware contact record: byte 0x14 is the call type. 1 is private. */
const CONTACT_CALL_TYPE_OFFSET = 0x14;
const PRIVATE_CALL_TYPE = 1;
const CONTACT_TABLE_BYTES = RADIOFOUNDRY_LIMITS.CONTACTS_MAX * CONTACT_RECORD_SIZE;
const RX_LISTS_BYTES = RADIOFOUNDRY_LIMITS.RX_GROUPS_MAX * RX_LIST_RECORD_SIZE;

export const RADIOFOUNDRY_CABLE_M17_CONTACTS_NOTE =
  "This codeplug's M17 contacts replace the M17 contacts on the radio, including any made on the radio. Contacts of a kind Studio does not know are kept where there is room.";

export function radioFoundryM17ContactsLeftOutNote(count: number): string {
  const subject = count === 1 ? 'the 1 M17 contact' : `the ${count} M17 contacts`;
  const verb = count === 1 ? 'is' : 'are';
  return `This radio's firmware does not store M17 contacts, so ${subject} in this codeplug ${verb} left out.`;
}

/**
 * What a cable write does to the settings area. The sector bytes stay unowned;
 * the protocol merges this into the radio's own sector.
 */
export interface RadioFoundryCableSettingsIntent {
  /** True when this write owns a channel bitmap or channel record (D24). */
  ownsChannelTable: boolean;
  /** Merge the sender from the radio only for a codeplug write. */
  mergeAprsRecord?: boolean;
  /** Omission preserves the connected radio's destination. */
  aprsDestination?: number;
  /** Channel number → full tag. Empty when the codeplug has no tagged channels. */
  channelTags: ReadonlyMap<number, Uint8Array>;
  /** 10-byte 0x0A06. Absent leaves the radio's record, including bytes past 10. */
  callsignRecord?: Uint8Array;
  /** 2-byte 0x0A04, the NXDN unit ID. Absent leaves the radio's record. */
  nxdnUnitIdRecord?: Uint8Array;
  /** 4-byte 0x0A02, the P25 unit ID. Absent leaves the radio's record. */
  p25UnitIdRecord?: Uint8Array;
  /** 10-byte 0x0A67, the YSF callsign. Absent leaves the radio's record, including bytes past 10. */
  ysfCallsignRecord?: Uint8Array;
}

export const RADIOFOUNDRY_CABLE_SETTINGS_MERGE_NOTE =
  'Writing to the radio merges its settings area. This codeplug replaces the channel tags. The radio keeps its tones, systems and keys. It also keeps its M17 callsign, YSF callsign, NXDN unit ID and P25 unit ID unless this codeplug has a channel of that mode and sets the matching default Digital ID.';

export interface RadioFoundryWriteSource {
  bytes: Uint8Array;
  owned: Uint8Array;
  warnings: ExportWarning[];
  /** Present on a source built from a codeplug. Absent on a hand-built mask. */
  settings?: RadioFoundryCableSettingsIntent;
  /** M17 contact records this source owns. Absent on a hand-built mask. */
  m17ContactCount?: number;
  /**
   * Records past area 1, placed at image `0xD8000`. Absent when the directory
   * fits in area 1 or is not part of this write. The gap before `0xD8000` is
   * not owned.
   */
  area2?: Uint8Array;
  area2Owned?: Uint8Array;
  /** This write owns the ID database and nothing else: progress names it. */
  idDatabaseOnly?: boolean;
  /**
   * How the contact table goes in. Absent: this source's table replaces the radio's.
   * `fit`: the build is placed around the contacts the radio keeps, and its channels and RX lists
   * follow; `records` are only compared with what is kept. `merge`: `records` are added to the
   * radio's table and nothing else of the codeplug is sent. `records` are all the library's contacts.
   */
  contactTable?: {
    kind: 'fit' | 'merge';
    records: readonly Uint8Array[];
    /** M17 contacts taken out because the firmware stores none. */
    m17LeftOut?: number;
  };
}

export interface RadioFoundryCableWriteOptions {
  /** False: no codeplug. Library contacts are merged into the radio's table. */
  codeplug?: boolean;
  /**
   * The build's digital contacts. Default sends them all in place of the radio's. False sends only
   * those its channels and RX lists call, and the radio keeps its own.
   */
  includeLibraryContacts?: boolean;
  /** ID-directory rows. Omitted or empty leaves 0x50000 unowned. */
  directoryRows?: readonly RadioDigitalContactDto[];
  /** Build and library defaults for scan, receive-only, and talker alias. */
  exportOptions?: CpsExportOptions;
  /** The board being written. Default is the DM-32UV. Its image end sets the ID database ceiling. */
  board?: RadioFoundryCableBoard;
}

export function radioFoundryWriteSourceFromAssembled(
  sourceAssembled: AssembledBuild,
  options?: RadioFoundryCableWriteOptions,
): RadioFoundryWriteSource {
  if (options?.codeplug === false) return contactsWriteSource(sourceAssembled, options);
  const keepsRadioContacts = options?.includeLibraryContacts === false;
  const assembled = keepsRadioContacts ? withOnlyCalledContacts(sourceAssembled) : sourceAssembled;
  const image = serialiseRadioFoundryCodeplug(assembled, options?.exportOptions);
  const m17ContactCount = keepsRadioContacts ? 0 : ownedM17ContactSlots(image).length;
  if (m17ContactCount > 0) {
    pushGeneralInfoWarning(
      image.warnings,
      RADIOFOUNDRY_CABLE_M17_CONTACTS_NOTE,
      'Contacts and directories',
    );
  }
  const directory = options?.directoryRows ?? [];
  const area2 =
    directory.length > 0
      ? writeIdDatabase(
          image.bytes,
          image.owned,
          directory,
          image.warnings,
          options?.board ?? DM32UV_RADIOFOUNDRY_CABLE_BOARD,
        )
      : undefined;
  const modeSettings = image.modeSettings;
  const aprs = radioFoundryAprsDestination(assembled.aprsConfiguration?.channelSlots ?? []);
  if (aprs) {
    const note = aprs.problem ? pushGeneralWarning : pushGeneralInfoWarning;
    note(
      image.warnings,
      aprs.message +
        (assembled.aprsConfiguration
          ? ' Write the APRS name and comment.'
          : ' Clear all eight APRS records.') +
        ' The radio uses the active DMR channel. Set TX on/off, interval and Send via on the radio.',
      'APRS over DMR',
    );
    if (aprs.id === 5057) {
      pushGeneralWarning(
        image.warnings,
        'BrandMeister retired 5057. Use your master’s MCC followed by 999, for example 310999.',
        'APRS over DMR',
      );
    }
  }
  return {
    bytes: image.bytes,
    owned: image.owned,
    warnings: cableSettingsWarnings(image.warnings, modeSettings),
    settings: {
      ownsChannelTable: radioFoundryWriteOwnsChannelTable(image.owned),
      mergeAprsRecord: true,
      ...(aprs?.id != null ? { aprsDestination: aprs.id } : {}),
      channelTags: modeSettings?.channelTags ?? new Map(),
      ...(modeSettings?.callsignRecord ? { callsignRecord: modeSettings.callsignRecord } : {}),
      ...(modeSettings?.nxdnUnitIdRecord
        ? { nxdnUnitIdRecord: modeSettings.nxdnUnitIdRecord }
        : {}),
      ...(modeSettings?.p25UnitIdRecord ? { p25UnitIdRecord: modeSettings.p25UnitIdRecord } : {}),
      ...(modeSettings?.ysfCallsignRecord
        ? { ysfCallsignRecord: modeSettings.ysfCallsignRecord }
        : {}),
    },
    m17ContactCount,
    ...(keepsRadioContacts
      ? {
          contactTable: {
            kind: 'fit' as const,
            // Nothing is sent from these, so what can't be encoded needs no warning.
            records: libraryContactRecords(sourceAssembled, options, []),
          },
        }
      : {}),
    ...(area2 ? { area2: area2.bytes, area2Owned: area2.owned } : {}),
  };
}

const libraryContactRecords = (
  assembled: AssembledBuild,
  options: RadioFoundryCableWriteOptions,
  warnings: ExportWarning[],
) =>
  radioFoundryLibraryContactRecords(
    assembled,
    options.exportOptions?.profileId ?? assembled.profileId,
    warnings,
  );

/**
 * Contacts without the codeplug: the ID directory, the library's contacts for the radio's own
 * table, or both. No other codeplug byte is owned and the settings area is not edited.
 */
function contactsWriteSource(
  assembled: AssembledBuild,
  options: RadioFoundryCableWriteOptions,
): RadioFoundryWriteSource {
  const bytes = new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE).fill(0xff);
  const owned = new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE);
  const warnings: ExportWarning[] = [];
  const area2 = writeIdDatabase(
    bytes,
    owned,
    options.directoryRows ?? [],
    warnings,
    options.board ?? DM32UV_RADIOFOUNDRY_CABLE_BOARD,
  );
  const records =
    options.includeLibraryContacts === false
      ? null
      : libraryContactRecords(assembled, options, warnings);
  return {
    bytes,
    owned,
    warnings,
    settings: { ownsChannelTable: false, mergeAprsRecord: false, channelTags: new Map() },
    m17ContactCount: records?.filter(isM17Record).length ?? 0,
    ...(records ? { contactTable: { kind: 'merge' as const, records } } : { idDatabaseOnly: true }),
    ...(area2 ? { area2: area2.bytes, area2Owned: area2.owned } : {}),
  };
}

/** True when any channel bitmap or channel record byte is owned. */
export function radioFoundryWriteOwnsChannelTable(owned: Uint8Array): boolean {
  const banks = RADIOFOUNDRY_LIMITS.CHANNEL_MAX / CHANNELS_PER_BANK;
  for (let bank = 0; bank < banks; bank += 1) {
    const slot = channelSlotAddress(bank * CHANNELS_PER_BANK + 1);
    const bitmapEnd = slot.bitmap + 16;
    const recordsEnd = slot.record + CHANNELS_PER_BANK * CHANNEL_RECORD_SIZE;
    if (recordsEnd > owned.length) return false;
    for (let i = slot.bitmap; i < bitmapEnd; i += 1) if (owned[i]) return true;
    for (let i = slot.record; i < recordsEnd; i += 1) if (owned[i]) return true;
  }
  return false;
}

function cableSettingsWarnings(
  warnings: ExportWarning[],
  settings: ReturnType<typeof serialiseRadioFoundryCodeplug>['modeSettings'],
): ExportWarning[] {
  return warnings.map((warning) =>
    warning.kind === 'general' && warning.message === SETTINGS_AREA_KEPT_NOTE
      ? {
          ...warning,
          fact: {
            type: 'settings-merge',
            replaces: {
              'M17 callsign': !!settings?.callsignRecord,
              'YSF callsign': !!settings?.ysfCallsignRecord,
              'NXDN unit ID': !!settings?.nxdnUnitIdRecord,
              'P25 unit ID': !!settings?.p25UnitIdRecord,
            },
          },
          message: RADIOFOUNDRY_CABLE_SETTINGS_MERGE_NOTE,
        }
      : warning,
  );
}

/**
 * Rows the review line counts. Undefined when the contacts part is off, so a
 * codeplug-only write does not claim a contact write. An empty array means the
 * chosen source produced no rows.
 */
export function radioFoundryReviewContacts(
  assembled: AssembledBuild,
  directoryRows: readonly RadioDigitalContactDto[],
  options: { includeLibraryContacts: boolean; includeDigitalIdDirectory: boolean },
): RadioDigitalContactDto[] | undefined {
  if (!options.includeLibraryContacts && !options.includeDigitalIdDirectory) return undefined;
  const rows: RadioDigitalContactDto[] = [];
  if (options.includeLibraryContacts) {
    for (const row of assembled.digitalContacts) {
      // One row per mode the contact has, as the contact table gets one record per mode.
      for (const mode of contactModes(row.entity)) {
        // An M17 row has no number: its callsign is its address.
        const m17 = mode === 'm17';
        const id = contactIdForMode(row.entity, mode);
        // P25 and NXDN rows are private records in the same table, within their unit ID range.
        const unitMax =
          mode === 'nxdn' || mode === 'p25' ? RADIOFOUNDRY_TALK_TARGET_RANGE[mode].unit : null;
        const numeric =
          unitMax != null
            ? Number.isInteger(id) && id >= 1 && id <= unitMax
            : mode === 'dmr' && Number.isInteger(id) && id >= 0 && id <= ALL_CALL_DMR_ID;
        if (m17 ? normalizeM17ContactCallsign(row.entity.callsign) == null : !numeric) continue;
        rows.push({
          wireName: row.wireName,
          digitalId: id,
          callsign: row.entity.callsign,
          city: row.entity.city,
          province: row.entity.state,
          country: row.entity.country,
          remark: row.entity.remarks,
        });
      }
    }
  }
  // A loop, not push(...rows): spreading a 300k-row ID directory as call
  // arguments overflows the JS stack ("Maximum call stack size exceeded").
  if (options.includeDigitalIdDirectory) {
    for (const row of directoryRows) rows.push(row);
  }
  return rows;
}

/** Block addresses that contain an owned private-contact record. */
export function ownedPrivateContactBlocks(source: {
  bytes: Uint8Array;
  owned: Uint8Array;
}): number[] {
  const addrs: number[] = [];
  const end = Math.min(source.bytes.length, RX_LIST_LENGTH);
  for (
    let offset = CONTACT_BASE;
    offset + CONTACT_RECORD_SIZE <= end;
    offset += CONTACT_RECORD_SIZE
  ) {
    if (!source.owned[offset]) continue;
    if (source.bytes[offset + CONTACT_CALL_TYPE_OFFSET] !== PRIVATE_CALL_TYPE) continue;
    const start = offset - (offset % BLOCK_SIZE);
    if (!addrs.includes(start)) addrs.push(start);
    const last = offset + CONTACT_RECORD_SIZE - 1;
    const endBlock = last - (last % BLOCK_SIZE);
    if (!addrs.includes(endBlock)) addrs.push(endBlock);
  }
  return addrs;
}

const isM17Record = (record: Uint8Array) => record[CONTACT_CALL_TYPE_OFFSET] === M17_CONTACT_TYPE;

/** Offsets of the contact slots where this source stores an M17 contact. */
function ownedM17ContactSlots(source: { bytes: Uint8Array; owned: Uint8Array }): number[] {
  const offsets: number[] = [];
  for (
    let offset = CONTACT_BASE;
    offset < CONTACT_BASE + CONTACT_TABLE_BYTES;
    offset += CONTACT_RECORD_SIZE
  ) {
    if (
      source.owned[offset] &&
      source.bytes[offset] !== 0xff &&
      source.bytes[offset + CONTACT_CALL_TYPE_OFFSET] === M17_CONTACT_TYPE
    ) {
      offsets.push(offset);
    }
  }
  return offsets;
}

/**
 * M17 contact records go only to a radio whose VERSION lists M17_CONTACTS (m17-codeplug.md 5.3).
 * An older firmware reads such a slot as empty and may reuse it, so for one the slots are
 * written empty instead. The source is not changed; a gated copy comes back.
 */
export function gateRadioFoundryM17Contacts(
  source: RadioFoundryWriteSource,
  features: readonly string[] | undefined,
): RadioFoundryWriteSource {
  if (features?.includes(RADIOFOUNDRY_M17_CONTACTS_FEATURE)) return source;
  if (source.contactTable?.kind === 'merge') {
    const all = source.contactTable.records;
    const records = all.filter((record) => !isM17Record(record));
    const m17LeftOut = all.length - records.length;
    return { ...source, contactTable: { kind: 'merge', records, m17LeftOut }, m17ContactCount: 0 };
  }
  const slots = ownedM17ContactSlots(source);
  if (slots.length === 0) return source;
  const bytes = source.bytes.slice();
  for (const offset of slots) bytes.fill(0xff, offset, offset + CONTACT_RECORD_SIZE);
  return { ...source, bytes, m17ContactCount: 0 };
}

/** True for a 4 KB block that holds part of the contact table. */
export function isRadioFoundryContactTableBlock(addr: number): boolean {
  return addr < CONTACT_BASE + CONTACT_TABLE_BYTES && addr + BLOCK_SIZE > CONTACT_BASE;
}

/**
 * Put the radio's contacts that this write does not hold or understand back into the table
 * (see `mergeRadioKindContacts`). `radioTable` is the contact table as just read. The source
 * is not changed; the same object comes back when there is nothing to keep.
 */
export function keepRadioKindContacts(
  source: RadioFoundryWriteSource,
  radioTable: Uint8Array,
): RadioFoundryWriteSource {
  const ours = source.bytes.subarray(CONTACT_BASE, CONTACT_BASE + CONTACT_TABLE_BYTES);
  const owned: boolean[] = [];
  for (let slot = 0; slot < RADIOFOUNDRY_LIMITS.CONTACTS_MAX; slot += 1) {
    owned.push(source.owned[CONTACT_BASE + slot * CONTACT_RECORD_SIZE] === 1);
  }
  const merge = mergeRadioKindContacts(ours, owned, radioTable);
  if (merge.kept + merge.moved === 0) return source;
  const bytes = source.bytes.slice();
  bytes.set(merge.table, CONTACT_BASE);
  return { ...source, bytes };
}

/**
 * Fit this source to the contact, RX list and VFO bytes the radio holds, as its `contactTable`
 * says. `radio` reads an image range from the pre-write read. Throws `ContactTableRefusal` when
 * the build has no room beside what the radio must keep. The source is not changed.
 */
export function fitContactTable(
  source: RadioFoundryWriteSource,
  radio: ReadStored,
): { source: RadioFoundryWriteSource; outcome: ContactListOutcome } {
  const how = source.contactTable;
  if (!how) throw new Error('This write replaces the contact table.');
  const bytes = source.bytes.slice();
  const owned = source.owned.slice();
  const own = (address: number, data: Uint8Array) => {
    bytes.set(data, address);
    owned.fill(1, address, address + data.length);
  };
  if (how.kind === 'merge') {
    const { contacts, outcome } = mergeLibraryContacts(
      radio(CONTACT_BASE, CONTACT_TABLE_BYTES),
      how.records,
      namedContactSlots(radio),
    );
    skipContacts(outcome, 'no-m17-contacts', how.m17LeftOut ?? 0);
    own(CONTACT_BASE, contacts);
    return { source: { ...source, bytes, owned }, outcome };
  }
  const { writes, outcome } = fitCodeplugContacts(
    radio,
    (address, length) => source.bytes.subarray(address, address + length),
    how.records,
  );
  // The record of an unused list stays as the radio has it, as in any other write.
  owned.fill(0, RX_LIST_BASE, RX_LIST_BASE + RX_LISTS_BYTES);
  for (const write of writes) own(write.address, write.bytes);
  return { source: { ...source, bytes, owned }, outcome };
}

/**
 * True for a block the pre-write read must fetch even when this write owns all of it: what goes
 * there depends on what the radio has.
 */
export function needsRadioContactBytes(source: RadioFoundryWriteSource, addr: number): boolean {
  if (isRadioFoundryContactTableBlock(addr)) return true;
  if (source.contactTable?.kind !== 'fit') return false;
  const overlaps = (start: number, end: number) => addr < end && addr + BLOCK_SIZE > start;
  // The VFOs' block also holds settings no write owns, so it is always read.
  return overlaps(RX_LIST_LENGTH, RX_LIST_BASE + RX_LISTS_BYTES);
}

function writeIdDatabase(
  bytes: Uint8Array,
  owned: Uint8Array,
  rows: readonly RadioDigitalContactDto[],
  warnings: ExportWarning[],
  board: RadioFoundryCableBoard,
): { bytes: Uint8Array; owned: Uint8Array } | undefined {
  const encoded = encodeDmrIdDatabase(rows.map(directoryRow), warnings, {
    area2Bytes: board.limits.IMAGE_END - DMR_ID_DATABASE_AREA2_ADDRESS,
  });
  if (!encoded) return undefined;
  bytes.set(encoded.area1, DMR_ID_DATABASE_ADDRESS);
  owned.fill(1, DMR_ID_DATABASE_ADDRESS, DMR_ID_DATABASE_ADDRESS + encoded.area1.length);
  if (encoded.area2.length === 0) return undefined;
  const area2Owned = new Uint8Array(encoded.area2.length);
  area2Owned.fill(1);
  return { bytes: encoded.area2, owned: area2Owned };
}

function directoryRow(row: RadioDigitalContactDto): DmrIdDatabaseRow {
  const callsign = row.callsign.trim();
  const wire = row.wireName.trim();
  return { digitalId: row.digitalId, callsign, name: wire === callsign ? '' : wire };
}
