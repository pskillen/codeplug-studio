/**
 * Read a headerless open-firmware codeplug image into library entities.
 * File offsets are the layout constants (RadioFoundry docs/spec/open-firmware-cps.md §7
 * and docs/spec/tftp.md §3). Cardinality comes from RADIOFOUNDRY_LIMITS; power steps from the radio profile's board.
 */

import { isM17Contact } from '@core/domain/m17Contacts.ts';
import {
  contactHasMode,
  contactIdFieldsForMode,
  contactWithMode,
} from '@core/domain/digitalContactModes.ts';
import type { SendTalkerAliasOverride } from '@core/models/channelBehaviourDefaults.ts';
import {
  newChannel,
  newDigitalContact,
  newOwnDigitalId,
  newRxGroupList,
  newTalkGroup,
  newZone,
} from '@core/domain/factories.ts';
import type {
  Channel,
  ChannelModeProfileAnalog,
  ChannelModeProfileDMR,
  ChannelModeProfileM17,
  ChannelModeProfileNxdn,
  ChannelModeProfileDpmr,
  ChannelModeProfileP25,
  DigitalContact,
  OwnDigitalId,
  RxGroupList,
  TalkGroup,
  Zone,
  ZoneMemberEntry,
} from '@core/models/library.ts';
import type { DMRTimeSlot, EntityRef, GeoPoint } from '@core/models/libraryTypes.ts';
import { formatCtcssHz } from '@core/domain/tones.ts';
import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';
import {
  DEFAULT_RADIOFOUNDRY_PROFILE_ID,
  resolveRadioFoundryProfile,
  type RadioFoundryRadioProfile,
} from './profiles.ts';
import type { BinaryCpsImportResult } from '../../types.ts';
import {
  ALL_CALL_DMR_ID,
  CHANNEL_RECORD_SIZE,
  CONTACT_BASE,
  CONTACT_RECORD_SIZE,
  GENERAL_SETTINGS,
  RADIOFOUNDRY_IMAGE_SIZE,
  RX_LIST_BASE,
  RX_LIST_LENGTH,
  RX_LIST_RECORD_SIZE,
  SQUELCH_LEVEL_MAX,
  ZONE_BITMAP,
  ZONE_BITMAP_SIZE,
  ZONE_LAYOUT_BYTE,
  ZONE_RECORD_SIZE,
  ZONE_RECORD_SIZE_16,
  channelSlotAddress,
} from './layout.ts';
import {
  CHANNEL_TAG_KEY_FIRST,
  CHANNEL_TAG_KEY_LAST,
  isChannelTagLive,
  RADIOFOUNDRY_KIND_M17,
  radioFoundryChannelKindLabel,
  readChannelTagHeaders,
  type ChannelTagHeader,
} from './channelTags.ts';
import { decodeM17CallsignRecord, decodeM17ChannelBlock, M17_RADIO_WIDE_KEY } from './m17.ts';
import { decodeM17ContactAddress, isKindContactRecord } from './contactRecords.ts';
import {
  NXDN_RADIO_WIDE_KEY,
  RADIOFOUNDRY_KIND_NXDN,
  decodeNxdnChannelBlock,
  decodeNxdnUnitIdRecord,
  isNxdnUnitId,
} from './nxdn.ts';
import { isDpmrOwnNumber } from '@core/domain/dpmrAddress.ts';
import { RADIOFOUNDRY_KIND_DPMR, decodeDpmrChannelBlock, dpmrBlockDialed } from './dpmr.ts';
import {
  RADIOFOUNDRY_KIND_YSF,
  YSF_RADIO_WIDE_KEY,
  decodeYsfCallsignRecord,
  decodeYsfChannelBlock,
} from './ysf.ts';
import {
  P25_RADIO_WIDE_KEY,
  RADIOFOUNDRY_KIND_P25,
  decodeP25ChannelBlock,
  decodeP25UnitIdRecord,
  isP25UnitId,
  p25TxNacDefault,
} from './p25.ts';
import {
  contactGroupNumber,
  contactNumberFits,
  contactScopeModes,
  isSystemScope,
  readContactScope,
  settingsSystemTypes,
  type ContactScopeMode,
} from './contactScope.ts';
import { M17_FIXED_DESTINATIONS } from '@core/domain/m17Address.ts';
import { radioFoundryByteToLevel } from './power.ts';
import {
  firstSettingsEntry,
  readRadioFoundrySettingsArea,
  settingsAreaSector,
  type SettingsArea,
} from './settingsArea.ts';

const LIMITS = RADIOFOUNDRY_LIMITS;

const CALL_GROUP = 0;
const CALL_PRIVATE = 1;
const CALL_ALL = 2;

const FLAG1_DMO = 0x04;
const FLAG1_LOCATION = 0x08;
const FLAG1_DMR_ID = 0x80;
const FLAG2_TIMESLOT_2 = 0x40;
const FLAG4_BANDWIDTH_25 = 0x02;
const FLAG4_RX_ONLY = 0x04;
const FLAG4_SCAN_SKIP = 0x30;

/**
 * Import warning texts. Plain sentences for the operator; none carries a value from the settings area.
 */
function unknownModeWarning(number: number, name: string, modeByte: number): string {
  const hex = modeByte.toString(16).padStart(2, '0');
  return `Channel ${number} "${name}" has mode byte 0x${hex}, which Studio does not know. RadioFoundry runs it as FM, so it was imported as FM.`;
}

function listNumbers(numbers: readonly number[]): string {
  if (numbers.length === 1) return `channel ${numbers[0]}`;
  const head = numbers.slice(0, -1).join(', ');
  return `channels ${head} and ${numbers[numbers.length - 1]}`;
}

function zoneEmptyMembersWarning(zone: string, numbers: readonly number[]): string {
  const subject = numbers.length === 1 ? 'which is' : 'which are';
  const left = numbers.length === 1 ? 'It was' : 'They were';
  return `Zone "${zone}" lists ${listNumbers(numbers)}, ${subject} empty in this codeplug. ${left} left out of the zone.`;
}

function unknownKindContactsWarning(count: number): string {
  const subject = count === 1 ? '1 contact is' : `${count} contacts are`;
  const them = count === 1 ? 'It was' : 'They were';
  return `${subject} of a kind Studio does not know (not DMR, P25, NXDN or M17). ${them} not imported. Writing to the radio over the cable keeps such contacts where there is room; writing a codeplug file does not.`;
}

function systemScopedContactsWarning(count: number): string {
  const subject = count === 1 ? '1 contact is' : `${count} contacts are`;
  const them = count === 1 ? 'It was' : 'Each was';
  return `${subject} for one system only on the radio. Studio cannot hold that. ${them} imported for every system of the same mode, and writing stores it that way.`;
}

function contactModeLeftOutWarning(count: number): string {
  const subject =
    count === 1
      ? '1 contact has a mode that its number'
      : `${count} contacts have a mode that their number`;
  return `${subject} cannot be used in. That mode was left out.`;
}

function settingsAreaBadWarning(): string {
  return 'The RadioFoundry settings area in this codeplug is not valid, so a radio ignores it too. Studio did not read it.';
}

function settingsAreaNewerWarning(version: number): string {
  return `The RadioFoundry settings area was written by a newer RadioFoundry (area version ${version}). Studio did not read it.`;
}

function liveTagWarning(number: number, name: string, kindLabel: string): string {
  return `Channel ${number} "${name}" is a ${kindLabel} channel on the radio. Studio does not support that mode yet and imported it as the receive-only DMR channel stored under it.`;
}

function liveTagAlsoWarning(
  number: number,
  name: string,
  kindLabel: string,
  baseMode: 'FM' | 'DMR',
): string {
  return `Channel ${number} "${name}" is also a ${kindLabel} channel on the radio. Studio imported only its ${baseMode} settings.`;
}

function staleTagsWarning(count: number): string {
  const noun =
    count === 1 ? 'tag no longer matches its channel' : 'tags no longer match their channel';
  return `${count} RadioFoundry channel ${noun}; the radio ignores ${count === 1 ? 'it' : 'them'}.`;
}

function otherSettingsWarning(count: number): string {
  const noun = count === 1 ? 'setting' : 'settings';
  return `The settings area also holds ${count} RadioFoundry ${noun} Studio does not import (such as trunked systems, unit IDs or keys).`;
}

export class RadioFoundryImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RadioFoundryImportError';
  }
}

interface ZoneLayout {
  recordSize: number;
  members: number;
}

interface ImportedRecord {
  name: string;
  record: Uint8Array;
}

/** One contact record that carries a mode scope. Its talk groups, one per mode, share one of these. */
interface ScopedContact {
  name: string;
  /** The record's number. An all call's is the DMR one. */
  number: number;
  talkGroups: Partial<Record<ContactScopeMode, TalkGroup>>;
}

interface ParsedContacts {
  talkGroups: TalkGroup[];
  digitalContacts: DigitalContact[];
  bySlot: Map<number, EntityRef>;
  rxMemberSlotByContactIndex: Map<number, DMRTimeSlot>;
  /** Contact records of a kind Studio cannot read (type bit 7, not a valid M17 contact). */
  unknownKindContacts: number;
  /** Library id to the scoped record it came from. Records with no scope have no entry. */
  scoped: Map<string, ScopedContact>;
  /** Records for one system, imported for its mode. */
  systemScopedContacts: number;
  /** Records with a mode that their number cannot be used in. */
  modeLeftOutContacts: number;
}

export function parseRadioFoundryCodeplug(
  bytes: Uint8Array,
  projectId = '',
  profile: RadioFoundryRadioProfile | string = DEFAULT_RADIOFOUNDRY_PROFILE_ID,
): BinaryCpsImportResult {
  const codec = typeof profile === 'string' ? resolveRadioFoundryProfile(profile) : profile;
  const powerLevels = codec.board.POWER_LEVELS;
  if (bytes.length < RADIOFOUNDRY_IMAGE_SIZE) {
    throw new RadioFoundryImportError(
      `This RadioFoundry codeplug is ${bytes.length} bytes. It has to be at least ${RADIOFOUNDRY_IMAGE_SIZE} bytes.`,
    );
  }
  const image = bytes.subarray(0, RADIOFOUNDRY_IMAGE_SIZE);
  const zoneLayout = readZoneLayout(image);
  const radio = readRadioIdentity(image, projectId);
  const contacts = readContacts(image, projectId);
  const rxGroupLists = readRxLists(
    image,
    projectId,
    contacts.bySlot,
    contacts.rxMemberSlotByContactIndex,
  );
  const warnings: string[] = [];
  if (contacts.systemScopedContacts > 0) {
    warnings.push(systemScopedContactsWarning(contacts.systemScopedContacts));
  }
  if (contacts.modeLeftOutContacts > 0) {
    warnings.push(contactModeLeftOutWarning(contacts.modeLeftOutContacts));
  }
  if (contacts.unknownKindContacts > 0) {
    warnings.push(unknownKindContactsWarning(contacts.unknownKindContacts));
  }
  const channels = readChannels(
    image,
    projectId,
    radio,
    contacts.bySlot,
    rxGroupLists.bySlot,
    warnings,
    powerLevels,
  );
  const zones = readZones(image, projectId, zoneLayout, channels.byNumber, warnings);
  reportSettingsArea(
    image,
    channels.records,
    channels.rows,
    channels.byNumber,
    radio.ownDigitalIds,
    projectId,
    warnings,
    { contacts, rxGroupLists: rxGroupLists.rows },
  );
  // After the channel tags: until then a P25 or NXDN stand-in looks like a DMR channel.
  giveDmrTargets(channels.rows, rxGroupLists.rows, contacts, projectId);
  linkM17Destinations(channels.rows, contacts.digitalContacts);

  return {
    channels: channels.rows,
    talkGroups: contacts.talkGroups,
    digitalContacts: contacts.digitalContacts,
    rxGroupLists: rxGroupLists.rows,
    zones,
    ownDigitalIds: radio.ownDigitalIds,
    warnings,
  };
}

/**
 * The radio stores a channel's destination as a callsign and shows a contact's name for it when
 * a contact has that callsign. Point the channel at that contact, so the library reads the same.
 * The fixed rows (ALL, ECHO, INFO, UNLINK) stay as they are.
 */
function linkM17Destinations(channels: Channel[], contacts: readonly DigitalContact[]): void {
  const byCallsign = new Map<string, DigitalContact>();
  for (const contact of contacts) {
    if (isM17Contact(contact) && !byCallsign.has(contact.callsign)) {
      byCallsign.set(contact.callsign, contact);
    }
  }
  if (byCallsign.size === 0) return;
  for (const channel of channels) {
    channel.modeProfiles = channel.modeProfiles.map((profile) => {
      if (profile.mode !== 'm17') return profile;
      if ((M17_FIXED_DESTINATIONS as readonly string[]).includes(profile.destination))
        return profile;
      const contact = byCallsign.get(profile.destination);
      return contact
        ? { ...profile, destinationRef: { kind: 'digitalContact', id: contact.id } }
        : profile;
    });
  }
}

function readZoneLayout(image: Uint8Array): ZoneLayout {
  const marker = image[ZONE_LAYOUT_BYTE] ?? 0xff;
  if (marker <= 0x04) {
    return { recordSize: ZONE_RECORD_SIZE, members: LIMITS.ZONE_MEMBERS_MAX };
  }
  if (marker === 0xff) {
    return {
      recordSize: ZONE_RECORD_SIZE_16,
      members: Math.max(0, Math.floor((ZONE_RECORD_SIZE_16 - LIMITS.NAME_MAX) / 2)),
    };
  }
  const hex = marker.toString(16).padStart(2, '0').toUpperCase();
  throw new RadioFoundryImportError(
    `This RadioFoundry codeplug zone layout cannot be read (byte 0x806F is 0x${hex}). ` +
      '0x00-0x04 is 80 channels per zone. 0xFF is the 16-channel layout.',
  );
}

function readRadioIdentity(
  image: Uint8Array,
  projectId: string,
): { radioNumber: number; ownDigitalIds: OwnDigitalId[] } {
  const name = readAscii(image, GENERAL_SETTINGS, LIMITS.RADIO_NAME_MAX);
  const number = readBcd(image, GENERAL_SETTINGS + 8, 4);
  if (number == null) {
    throw new RadioFoundryImportError(
      'This RadioFoundry codeplug does not contain an 8-digit BCD radio ID.',
    );
  }
  const radio = newOwnDigitalId(projectId, 'dmr', name, number);
  radio.isDefault = true;
  return { radioNumber: number, ownDigitalIds: [radio] };
}

function readContactTimeslotOverride(tsByte: number): DMRTimeSlot | null {
  if (tsByte === 0x01 || tsByte === 0xff) return null;
  if ((tsByte & 0x01) !== 0) return null;
  return ((tsByte >> 1) & 1) === 1 ? 2 : 1;
}

function stripTimeslotCloneSuffix(name: string): string {
  if (name.endsWith(' TS2')) return name.slice(0, -4);
  if (name.endsWith(' TS1')) return name.slice(0, -4);
  return name;
}

function readContacts(image: Uint8Array, projectId: string): ParsedContacts {
  const talkGroups: TalkGroup[] = [];
  const digitalContacts: DigitalContact[] = [];
  const bySlot = new Map<number, EntityRef>();
  const rxMemberSlotByContactIndex = new Map<number, DMRTimeSlot>();
  const foldedGroups = new Map<number, TalkGroup>();
  const scoped = new Map<string, ScopedContact>();
  const systemType = settingsSystemTypes(settingsAreaSector(image));
  let unknownKindContacts = 0;
  let systemScopedContacts = 0;
  let modeLeftOutContacts = 0;
  for (let index = 0; index < LIMITS.CONTACTS_MAX; index++) {
    const offset = CONTACT_BASE + index * CONTACT_RECORD_SIZE;
    const first = image[offset] ?? 0xff;
    const callType = image[offset + 0x14] ?? 0xff;
    if (first === 0xff || callType === 0xff) continue;
    const record = image.subarray(offset, offset + CONTACT_RECORD_SIZE);
    if (isKindContactRecord(record)) {
      // A kind contact is never a channel's contact or an RX list member, so it gets no slot entry.
      const callsign = decodeM17ContactAddress(record.subarray(0x10, 0x18));
      if (callsign == null) {
        unknownKindContacts += 1;
        continue;
      }
      const name = readAscii(image, offset, LIMITS.NAME_MAX);
      digitalContacts.push({ ...newDigitalContact(projectId, name, 0, 'm17'), callsign });
      continue;
    }
    if (callType !== CALL_GROUP && callType !== CALL_PRIVATE && callType !== CALL_ALL) continue;
    const name = readAscii(image, offset, LIMITS.NAME_MAX);
    const tsByte = image[offset + 0x17] ?? 0x01;
    const slot = index + 1;
    const number = callType === CALL_ALL ? ALL_CALL_DMR_ID : readBcd(image, offset + 0x10, 4);
    if (number == null) continue;
    const scope = readContactScope(record, systemType);
    const isGroup = callType !== CALL_PRIVATE;
    const scopeModes = contactScopeModes(scope, systemType);
    // A mode the number cannot be written in is left out, or the next write would drop the row.
    const modes = scopeModes.filter((mode) =>
      contactNumberFits(mode, isGroup, isGroup ? contactGroupNumber(mode, number) : number),
    );
    if (modes.length < scopeModes.length) modeLeftOutContacts += 1;
    // Empty: the record is for every mode, so it is read as it always was, as DMR.
    if (isSystemScope(scope) && modes.length > 0) systemScopedContacts += 1;

    if (callType === CALL_PRIVATE) {
      const [main = 'dmr', ...others] = modes;
      let row = newDigitalContact(projectId, name, number, main);
      for (const mode of others) row = contactWithMode(row, mode, number);
      digitalContacts.push(row);
      bySlot.set(slot, { kind: 'digitalContact', id: row.id });
      if (modes.length > 0) scoped.set(row.id, { name, number, talkGroups: {} });
      continue;
    }

    let dmr: TalkGroup | null = null;
    // A timeslot override is DMR's, so it keeps the DMR form whatever the scope says.
    const cloneSlot = callType === CALL_GROUP ? readContactTimeslotOverride(tsByte) : null;
    if (modes.length === 0 || modes.includes('dmr') || cloneSlot != null) {
      if (cloneSlot != null) {
        dmr = foldedGroups.get(number) ?? null;
        if (!dmr) {
          dmr = newTalkGroup(projectId, stripTimeslotCloneSuffix(name), number, 'dmr');
          foldedGroups.set(number, dmr);
          talkGroups.push(dmr);
        }
        rxMemberSlotByContactIndex.set(slot, cloneSlot);
      } else {
        dmr = newTalkGroup(projectId, name, number, 'dmr');
        talkGroups.push(dmr);
      }
      bySlot.set(slot, { kind: 'talkGroup', id: dmr.id });
    }
    if (modes.length === 0) continue;

    // A talk group has one mode, so a record for several is one talk group each.
    const entry = (dmr && scoped.get(dmr.id)) ?? {
      name: dmr?.name ?? name,
      number,
      talkGroups: {},
    };
    if (dmr) {
      entry.talkGroups.dmr = dmr;
      scoped.set(dmr.id, entry);
    }
    for (const mode of modes) {
      if (mode === 'dmr') continue;
      const id = scopedTalkGroup(entry, mode, projectId, talkGroups, scoped);
      if (!dmr && !bySlot.has(slot)) bySlot.set(slot, { kind: 'talkGroup', id });
    }
  }
  return {
    talkGroups,
    digitalContacts,
    bySlot,
    rxMemberSlotByContactIndex,
    unknownKindContacts,
    scoped,
    systemScopedContacts,
    modeLeftOutContacts,
  };
}

/** The id of a scoped record's talk group in `mode`, made on first use. */
function scopedTalkGroup(
  entry: ScopedContact,
  mode: ContactScopeMode,
  projectId: string,
  talkGroups: TalkGroup[],
  scoped: Map<string, ScopedContact>,
): string {
  let group = entry.talkGroups[mode];
  if (!group) {
    const number = contactGroupNumber(mode, entry.number);
    group = newTalkGroup(projectId, entry.name, number, mode);
    entry.talkGroups[mode] = group;
    talkGroups.push(group);
    scoped.set(group.id, entry);
  }
  return group.id;
}

/**
 * What a channel or RX list of `mode` points at, for a scoped record. A scope never overrules
 * a channel: a mode it leaves out is added.
 */
function scopedTarget(
  contacts: ParsedContacts,
  ref: EntityRef,
  mode: ContactScopeMode,
  projectId: string,
): EntityRef {
  const entry = contacts.scoped.get(ref.id);
  if (!entry) return ref;
  if (ref.kind === 'talkGroup') {
    const id = scopedTalkGroup(entry, mode, projectId, contacts.talkGroups, contacts.scoped);
    return { kind: 'talkGroup', id };
  }
  const found = contacts.digitalContacts.find((row) => row.id === ref.id);
  if (found && !contactHasMode(found, mode)) {
    Object.assign(found, contactWithMode(found, mode, entry.number));
  }
  return ref;
}

/** Point DMR channels and RX lists at the DMR form of a scoped record, adding it if need be. */
function giveDmrTargets(
  channels: readonly Channel[],
  rxLists: readonly RxGroupList[],
  contacts: ParsedContacts,
  projectId: string,
): void {
  for (const channel of channels) {
    channel.modeProfiles = channel.modeProfiles.map((profile) =>
      profile.mode === 'dmr' && profile.contactRef
        ? { ...profile, contactRef: scopedTarget(contacts, profile.contactRef, 'dmr', projectId) }
        : profile,
    );
  }
  for (const list of rxLists) {
    list.members = list.members.map((member) => ({
      ...member,
      ref: scopedTarget(contacts, member.ref, 'dmr', projectId),
    }));
  }
}

function readRxLists(
  image: Uint8Array,
  projectId: string,
  contacts: Map<number, EntityRef>,
  rxMemberSlotByContactIndex: Map<number, DMRTimeSlot>,
): { rows: RxGroupList[]; bySlot: Map<number, string> } {
  const rows: RxGroupList[] = [];
  const bySlot = new Map<number, string>();
  for (let index = 0; index < LIMITS.RX_GROUPS_MAX; index++) {
    const lengthByte = image[RX_LIST_LENGTH + index] ?? 0;
    if (lengthByte === 0) continue;
    const offset = RX_LIST_BASE + index * RX_LIST_RECORD_SIZE;
    const declared = Math.min(LIMITS.RX_GROUP_MEMBERS_MAX, Math.max(0, lengthByte - 1));
    const members: RxGroupList['members'] = [];
    for (let member = 0; member < declared; member++) {
      const contactIndex = readU16(image, offset + LIMITS.NAME_MAX + member * 2);
      if (contactIndex === 0) break;
      const ref = contacts.get(contactIndex);
      if (!ref) continue;
      const timeSlotOverride = rxMemberSlotByContactIndex.get(contactIndex);
      members.push(timeSlotOverride != null ? { ref, timeSlotOverride } : { ref });
    }
    const row = {
      ...newRxGroupList(projectId, readAscii(image, offset, LIMITS.NAME_MAX)),
      members,
    };
    rows.push(row);
    bySlot.set(index + 1, row.id);
  }
  return { rows, bySlot };
}

function readChannels(
  image: Uint8Array,
  projectId: string,
  radio: { radioNumber: number; ownDigitalIds: OwnDigitalId[] },
  contacts: Map<number, EntityRef>,
  rxLists: Map<number, string>,
  warnings: string[],
  powerLevels: number,
): { rows: Channel[]; byNumber: Map<number, string>; records: Map<number, ImportedRecord> } {
  const rows: Channel[] = [];
  const byNumber = new Map<number, string>();
  const records = new Map<number, ImportedRecord>();
  for (let number = 1; number <= LIMITS.CHANNEL_MAX; number++) {
    const slot = channelSlotAddress(number);
    if (!bitmapBit(image, slot.bitmap, slot.bitIndex)) continue;
    const record = image.subarray(slot.record, slot.record + CHANNEL_RECORD_SIZE);
    const modeByte = record[0x18] ?? 0xff;
    const name = readAscii(record, 0, LIMITS.NAME_MAX);
    // RadioFoundry decodes every mode byte other than 1 as FM, so do the same and say so.
    if (modeByte !== 0 && modeByte !== 1) warnings.push(unknownModeWarning(number, name, modeByte));
    const flag4 = record[0x33] ?? 0;
    const location = readLocation(record);
    const channel: Channel = {
      ...newChannel(projectId, name),
      rxFrequency: readFrequency(record, 0x10),
      txFrequency: readFrequency(record, 0x14),
      power: powerPercent(record[0x19] ?? 0, powerLevels),
      location: location.location,
      useLocation: location.useLocation,
      scanInclusion: flag4 & FLAG4_SCAN_SKIP ? 'skip' : 'alwaysScan',
      forbidTransmit: flag4 & FLAG4_RX_ONLY ? 'forbid' : 'default',
      primaryMode: modeByte === 1 ? 'dmr' : 'fm',
      modeProfiles: [
        modeByte === 1
          ? readDmrProfile(record, radio, contacts, rxLists)
          : readFmProfile(record, flag4),
      ],
    };
    rows.push(channel);
    byNumber.set(number, channel.id);
    records.set(number, { name, record });
  }
  return { rows, byNumber, records };
}

function readFmProfile(record: Uint8Array, flag4: number): ChannelModeProfileAnalog {
  return {
    mode: 'fm',
    squelch: squelchPercent(record[0x37] ?? 0),
    rxTone: readTone(record, 0x20),
    txTone: readTone(record, 0x22),
    bandwidthKHz: flag4 & FLAG4_BANDWIDTH_25 ? 25 : 12.5,
  };
}

function readDmrProfile(
  record: Uint8Array,
  radio: { radioNumber: number; ownDigitalIds: OwnDigitalId[] },
  contacts: Map<number, EntityRef>,
  rxLists: Map<number, string>,
): ChannelModeProfileDMR {
  const flag1 = record[0x26] ?? 0;
  const color = record[0x2c] ?? 0;
  const timeslot: DMRTimeSlot = (record[0x31] ?? 0) & FLAG2_TIMESLOT_2 ? 2 : 1;
  const contactIndex = readU16(record, 0x2e);
  const rxIndex = record[0x2b] ?? 0;
  return {
    mode: 'dmr',
    dmrMode: flag1 & FLAG1_DMO ? 'dmo-simplex' : null,
    colourCode: color <= 15 ? color : null,
    timeslot,
    ownDigitalIdId: flag1 & FLAG1_DMR_ID ? ownIdOverride(record, radio) : null,
    contactRef: contactIndex === 0 ? null : (contacts.get(contactIndex) ?? null),
    rxGroupListId: rxIndex === 0 ? null : (rxLists.get(rxIndex) ?? null),
    sendTalkerAlias: readTalkerAlias(record[0x30] ?? 0, timeslot),
  };
}

function ownIdOverride(
  record: Uint8Array,
  radio: { radioNumber: number; ownDigitalIds: OwnDigitalId[] },
): string | null {
  const number = ((record[0x27] ?? 0) << 16) | ((record[0x28] ?? 0) << 8) | (record[0x29] ?? 0);
  if (number <= 0 || number === radio.radioNumber) return null;
  const existing = radio.ownDigitalIds.find(
    (row) => row.protocol === 'dmr' && !row.isDefault && row.number === number,
  );
  if (existing) return existing.id;
  const created = newOwnDigitalId(radio.ownDigitalIds[0]?.projectId ?? '', 'dmr', '', number);
  radio.ownDigitalIds.push(created);
  return created.id;
}

function readZones(
  image: Uint8Array,
  projectId: string,
  layout: ZoneLayout,
  channels: Map<number, string>,
  warnings: string[],
): Zone[] {
  const zones: Zone[] = [];
  for (let index = 0; index < LIMITS.ZONE_MAX; index++) {
    if (!bitmapBit(image, ZONE_BITMAP, index)) continue;
    const offset = ZONE_BITMAP + ZONE_BITMAP_SIZE + index * layout.recordSize;
    const members: ZoneMemberEntry[] = [];
    const missing: number[] = [];
    for (let member = 0; member < layout.members; member++) {
      const channelNumber = readU16(image, offset + LIMITS.NAME_MAX + member * 2);
      if (channelNumber === 0) break;
      const channelId = channels.get(channelNumber);
      if (!channelId) {
        missing.push(channelNumber);
        continue;
      }
      members.push({ kind: 'channel', channelId });
    }
    const zoneName = readAscii(image, offset, LIMITS.NAME_MAX);
    if (missing.length > 0) warnings.push(zoneEmptyMembersWarning(zoneName, missing));
    zones.push({
      ...newZone(projectId, zoneName),
      members,
    });
  }
  return zones;
}

/**
 * Read the settings area. A live M17 tag becomes an M17 profile, and a valid
 * radio-wide callsign becomes the default M17 own ID. Other live tags are
 * still only a warning. Secrets and keys are never decoded, and no value from
 * the area is copied into a warning.
 */
function reportSettingsArea(
  image: Uint8Array,
  channels: Map<number, ImportedRecord>,
  rows: Channel[],
  byNumber: Map<number, string>,
  ownDigitalIds: OwnDigitalId[],
  projectId: string,
  warnings: string[],
  library: { contacts: ParsedContacts; rxGroupLists: readonly RxGroupList[] },
): void {
  const area = readRadioFoundrySettingsArea(settingsAreaSector(image));
  if (area.state === 'bad') {
    warnings.push(settingsAreaBadWarning());
    return;
  }
  if (area.state === 'newer') {
    warnings.push(settingsAreaNewerWarning(area.version ?? 0));
    return;
  }
  if (area.state !== 'valid') return;

  let stale = 0;
  const nxdn: Array<{ tag: ChannelTagHeader; record: Uint8Array }> = [];
  const p25: Array<{ tag: ChannelTagHeader; record: Uint8Array }> = [];
  for (const tag of readChannelTagHeaders(area)) {
    const imported = channels.get(tag.channelNumber);
    if (!imported || !isChannelTagLive(tag, imported.record)) {
      stale++;
      continue;
    }
    if (tag.kind === RADIOFOUNDRY_KIND_M17) {
      applyLiveM17(area, tag, rows, byNumber);
      continue;
    }
    // A stand-in only: an NXDN tag over a record that is a channel of its own stays a report.
    if (tag.kind === RADIOFOUNDRY_KIND_NXDN && !tag.baseStandsAlone) {
      nxdn.push({ tag, record: imported.record });
      continue;
    }
    if (tag.kind === RADIOFOUNDRY_KIND_DPMR && !tag.baseStandsAlone) {
      applyLiveDpmr(area, tag, rows, byNumber, warnings);
      continue;
    }
    if (tag.kind === RADIOFOUNDRY_KIND_YSF && !tag.baseStandsAlone) {
      applyLiveYsf(area, tag, rows, byNumber);
      continue;
    }
    if (tag.kind === RADIOFOUNDRY_KIND_P25 && !tag.baseStandsAlone) {
      p25.push({ tag, record: imported.record });
      continue;
    }
    const kind = radioFoundryChannelKindLabel(tag.kind);
    if (tag.baseStandsAlone) {
      const baseMode = imported.record[0x18] === 1 ? 'DMR' : 'FM';
      warnings.push(liveTagAlsoWarning(tag.channelNumber, imported.name, kind, baseMode));
    } else {
      warnings.push(liveTagWarning(tag.channelNumber, imported.name, kind));
    }
  }
  if (stale > 0) warnings.push(staleTagsWarning(stale));
  applyM17Callsign(area, ownDigitalIds, projectId);
  applyYsfCallsign(area, ownDigitalIds, projectId);
  const numbers = new Map(
    [...library.contacts.talkGroups, ...library.contacts.digitalContacts].map((row) => [
      row.id,
      row.digitalId,
    ]),
  );
  const p25Ids = new Set(p25.map(({ tag }) => byNumber.get(tag.channelNumber)));
  applyLiveNxdn(area, nxdn, rows, byNumber, ownDigitalIds, projectId, library, p25Ids);
  applyLiveP25(area, p25, rows, byNumber, ownDigitalIds, projectId, library, numbers, warnings);

  const otherKeys = new Set<number>();
  for (const entry of area.entries) {
    if (
      entry.key === M17_RADIO_WIDE_KEY ||
      entry.key === NXDN_RADIO_WIDE_KEY ||
      entry.key === P25_RADIO_WIDE_KEY ||
      entry.key === YSF_RADIO_WIDE_KEY
    )
      continue;
    if (entry.key < CHANNEL_TAG_KEY_FIRST || entry.key > CHANNEL_TAG_KEY_LAST) {
      otherKeys.add(entry.key);
    }
  }
  if (otherKeys.size > 0) warnings.push(otherSettingsWarning(otherKeys.size));
}

function applyLiveM17(
  area: SettingsArea,
  tag: ChannelTagHeader,
  rows: Channel[],
  byNumber: Map<number, string>,
): void {
  const channelId = byNumber.get(tag.channelNumber);
  const channel = rows.find((row) => row.id === channelId);
  const value = firstSettingsEntry(area, CHANNEL_TAG_KEY_FIRST + tag.channelNumber - 1)?.value;
  if (!channel || !value) return;
  const blockAt = (value[4]! & 0x04) !== 0 ? 9 : 5;
  const decoded = decodeM17ChannelBlock(value.subarray(blockAt));
  const profile: ChannelModeProfileM17 = {
    mode: 'm17',
    can: decoded.can,
    playEveryCan: !decoded.squelchOn,
    destination: decoded.destination,
  };
  channel.forbidTransmit = tag.txAllowed ? 'default' : 'forbid';
  if (tag.baseStandsAlone) {
    channel.modeProfiles = [...channel.modeProfiles, profile];
    return;
  }
  channel.modeProfiles = [profile];
  channel.primaryMode = 'm17';
}

/**
 * NXDN channels (kind 4, nxdn-codeplug.md 2). The base record is the stand-in: its contact is
 * the talk target and its per-channel ID the unit ID. A record with no scope has no mode, so the
 * contact an NXDN channel calls becomes an NXDN talk group or contact here; when a DMR channel
 * or RX list uses the same record, the DMR one stays and the NXDN channel gets a copy. A scoped
 * record gains NXDN instead (`scopedTarget`).
 */
function applyLiveNxdn(
  area: SettingsArea,
  tags: ReadonlyArray<{ tag: ChannelTagHeader; record: Uint8Array }>,
  rows: Channel[],
  byNumber: Map<number, string>,
  ownDigitalIds: OwnDigitalId[],
  projectId: string,
  library: { contacts: ParsedContacts; rxGroupLists: readonly RxGroupList[] },
  p25Ids: ReadonlySet<string | undefined>,
): void {
  const radioWide = decodeNxdnUnitIdRecord(firstSettingsEntry(area, NXDN_RADIO_WIDE_KEY)?.value);
  if (radioWide != null && !ownDigitalIds.some((row) => row.protocol === 'nxdn')) {
    ownDigitalIds.push({ ...newOwnDigitalId(projectId, 'nxdn', '', radioWide), isDefault: true });
  }
  if (tags.length === 0) return;

  const nxdnChannelIds = new Set(tags.map(({ tag }) => byNumber.get(tag.channelNumber)));
  const usedByDmr = new Set<string>();
  for (const channel of rows) {
    if (nxdnChannelIds.has(channel.id) || p25Ids.has(channel.id)) continue;
    for (const profile of channel.modeProfiles) {
      if (profile.mode === 'dmr' && profile.contactRef) usedByDmr.add(profile.contactRef.id);
    }
  }
  for (const list of library.rxGroupLists) {
    for (const member of list.members) usedByDmr.add(member.ref.id);
  }
  const copies = new Map<string, EntityRef>();
  const { contacts } = library;
  const nxdnTarget = (ref: EntityRef | undefined): EntityRef | null => {
    if (!ref) return null;
    if (contacts.scoped.has(ref.id)) return scopedTarget(contacts, ref, 'nxdn', projectId);
    const known = copies.get(ref.id);
    if (known) return known;
    if (ref.kind === 'talkGroup') {
      const found = contacts.talkGroups.find((row) => row.id === ref.id);
      if (!found) return null;
      let target = found;
      if (usedByDmr.has(ref.id)) {
        target = newTalkGroup(projectId, found.name, found.digitalId, 'nxdn');
        contacts.talkGroups.push(target);
      } else found.mode = 'nxdn';
      const out: EntityRef = { kind: 'talkGroup', id: target.id };
      copies.set(ref.id, out);
      return out;
    }
    const found = contacts.digitalContacts.find((row) => row.id === ref.id);
    if (!found) return null;
    // One record, one contact: a DMR channel or RX list that also uses it keeps the DMR mode
    // and the contact gains NXDN with the same number; otherwise it is an NXDN contact.
    const unitId = found.digitalId;
    Object.assign(
      found,
      usedByDmr.has(ref.id)
        ? contactWithMode(found, 'nxdn', unitId)
        : contactIdFieldsForMode('nxdn', unitId),
    );
    const out: EntityRef = { kind: 'digitalContact', id: found.id };
    copies.set(ref.id, out);
    return out;
  };

  for (const { tag, record } of tags) {
    const channel = rows.find((row) => row.id === byNumber.get(tag.channelNumber));
    const value = firstSettingsEntry(area, CHANNEL_TAG_KEY_FIRST + tag.channelNumber - 1)?.value;
    if (!channel || !value) continue;
    const blockAt = (value[4]! & 0x04) !== 0 ? 9 : 5;
    const block = decodeNxdnChannelBlock(value.subarray(blockAt));
    const slot = readU16(record, 0x2e);
    let ownDigitalIdId: string | null = null;
    if ((record[0x26]! & FLAG1_DMR_ID) !== 0) {
      const unitId = (record[0x27]! << 16) | (record[0x28]! << 8) | record[0x29]!;
      if (isNxdnUnitId(unitId)) {
        let own = ownDigitalIds.find((row) => row.protocol === 'nxdn' && row.number === unitId);
        if (!own) {
          own = newOwnDigitalId(projectId, 'nxdn', '', unitId);
          ownDigitalIds.push(own);
        }
        ownDigitalIdId = own.isDefault ? null : own.id;
      }
    }
    const profile: ChannelModeProfileNxdn = {
      mode: 'nxdn',
      rxRan: block.rxRan,
      txRan: block.txRan,
      ownDigitalIdId,
      contactRef: nxdnTarget(slot === 0 ? undefined : contacts.bySlot.get(slot)),
      rxGroupListId: null,
      nxdnRate: block.rate,
    };
    channel.forbidTransmit = tag.txAllowed ? 'default' : 'forbid';
    channel.modeProfiles = [profile];
    channel.primaryMode = 'nxdn';
  }
}

function applyLiveP25(
  area: SettingsArea,
  tags: ReadonlyArray<{ tag: ChannelTagHeader; record: Uint8Array }>,
  rows: Channel[],
  byNumber: Map<number, string>,
  ownDigitalIds: OwnDigitalId[],
  projectId: string,
  library: { contacts: ParsedContacts; rxGroupLists: readonly RxGroupList[] },
  numbers: Map<string, number>,
  warnings: string[],
): void {
  const radioWide = decodeP25UnitIdRecord(firstSettingsEntry(area, P25_RADIO_WIDE_KEY)?.value);
  if (radioWide != null && !ownDigitalIds.some((row) => row.protocol === 'p25'))
    ownDigitalIds.push({ ...newOwnDigitalId(projectId, 'p25', '', radioWide), isDefault: true });
  if (!tags.length) return;
  const ids = new Set(tags.map(({ tag }) => byNumber.get(tag.channelNumber)));
  const used = new Set<string>();
  for (const channel of rows)
    if (!ids.has(channel.id))
      for (const profile of channel.modeProfiles)
        if ((profile.mode === 'dmr' || profile.mode === 'nxdn') && profile.contactRef)
          used.add(profile.contactRef.id);
  for (const list of library.rxGroupLists)
    for (const member of list.members) used.add(member.ref.id);
  const copies = new Map<string, EntityRef>();
  const { contacts } = library;
  for (const { tag, record } of tags) {
    const channel = rows.find((row) => row.id === byNumber.get(tag.channelNumber));
    const value = firstSettingsEntry(area, CHANNEL_TAG_KEY_FIRST + tag.channelNumber - 1)?.value;
    if (!channel || !value) continue;
    const p25Target = (ref: EntityRef | undefined): EntityRef | null => {
      if (!ref) return null;
      const known = copies.get(ref.id);
      if (known) return known;
      const scopedNumber = contacts.scoped.get(ref.id)?.number;
      const number = scopedNumber ?? numbers.get(ref.id);
      if (number == null) return null;
      if (ref.kind === 'talkGroup') {
        const found = contacts.talkGroups.find((row) => row.id === ref.id);
        if (!found) return null;
        const id = number === 16777215 ? 65535 : number;
        if (id < 1 || id > 65535) {
          warnings.push(
            `Channel ${tag.channelNumber} "${channel.name}" calls talk group ${number}, which is not a P25 talk group, so the radio calls talk group 1.`,
          );
          return null;
        }
        if (scopedNumber != null) return scopedTarget(contacts, ref, 'p25', projectId);
        let target = found;
        if (used.has(ref.id)) {
          target = newTalkGroup(projectId, found.name, id, 'p25');
          contacts.talkGroups.push(target);
        } else {
          found.mode = 'p25';
          found.digitalId = id;
        }
        const result: EntityRef = { kind: 'talkGroup', id: target.id };
        copies.set(ref.id, result);
        return result;
      }
      const found = contacts.digitalContacts.find((row) => row.id === ref.id);
      if (!found) return null;
      if (!isP25UnitId(number)) {
        warnings.push(
          `Channel ${tag.channelNumber} "${channel.name}" calls unit ${number}, which is not a P25 unit, so the radio calls talk group 1.`,
        );
        return null;
      }
      if (scopedNumber != null) return scopedTarget(contacts, ref, 'p25', projectId);
      Object.assign(
        found,
        used.has(ref.id)
          ? contactWithMode(found, 'p25', number)
          : contactIdFieldsForMode('p25', number),
      );
      const result: EntityRef = { kind: 'digitalContact', id: found.id };
      copies.set(ref.id, result);
      return result;
    };
    const block = decodeP25ChannelBlock(value.subarray(value[4]! & 4 ? 9 : 5));
    const slot = readU16(record, 0x2e);
    let ownDigitalIdId: string | null = null;
    if (record[0x26]! & FLAG1_DMR_ID) {
      const unitId = (record[0x27]! << 16) | (record[0x28]! << 8) | record[0x29]!;
      if (isP25UnitId(unitId)) {
        let own = ownDigitalIds.find((row) => row.protocol === 'p25' && row.number === unitId);
        if (!own) {
          own = newOwnDigitalId(projectId, 'p25', '', unitId);
          ownDigitalIds.push(own);
        }
        ownDigitalIdId = own.isDefault ? null : own.id;
      }
    }
    const profile: ChannelModeProfileP25 = {
      mode: 'p25',
      rxNac: block.rxNac,
      txNac: block.txNac === p25TxNacDefault(block.rxNac) ? null : block.txNac,
      squelchMode: block.squelch === 'selective' ? 'selective' : null,
      operatingMode: record[0x26]! & FLAG1_DMO ? 'direct' : null,
      ownDigitalIdId,
      contactRef: p25Target(slot === 0 ? undefined : contacts.bySlot.get(slot)),
      rxGroupListId: null,
    };
    channel.forbidTransmit = tag.txAllowed ? 'default' : 'forbid';
    channel.modeProfiles = [profile];
    channel.primaryMode = 'p25';
  }
}

/**
 * dPMR channels (kind 7, dpmr-codeplug.md 2). The base record is the stand-in and carries nothing
 * of the call, so the profile is the block alone. An address that is no dialed number cannot be
 * held, so it reads as not set, with a note.
 */
function applyLiveDpmr(
  area: SettingsArea,
  tag: ChannelTagHeader,
  rows: Channel[],
  byNumber: Map<number, string>,
  warnings: string[],
): void {
  const channel = rows.find((row) => row.id === byNumber.get(tag.channelNumber));
  const value = firstSettingsEntry(area, CHANNEL_TAG_KEY_FIRST + tag.channelNumber - 1)?.value;
  if (!channel || !value) return;
  const block = decodeDpmrChannelBlock(value.subarray(5));
  const configured = block.addressing === 'configured';
  const dialed = (address: number, which: string, own: boolean): string | null => {
    if (address === 0) return null;
    const text = dpmrBlockDialed(address);
    if (text != null && (!own || isDpmrOwnNumber(text))) return text;
    warnings.push(
      `Channel ${tag.channelNumber} "${channel.name}" has a dPMR ${which} (${address.toString(16).toUpperCase()}) that is not a dialed number. Studio reads it as not set.`,
    );
    return null;
  };
  const profile: ChannelModeProfileDpmr = {
    mode: 'dpmr',
    addressing: configured ? 'configured' : null,
    channelCode: block.channelCode,
    commonId: !configured && block.commonId !== 1 ? block.commonId : null,
    calledId: configured ? dialed(block.calledAddress, 'called ID', false) : null,
    ownId: configured ? dialed(block.ownAddress, 'own ID', true) : null,
    squelchMode: block.squelch === 'all' ? 'all' : null,
  };
  channel.forbidTransmit = tag.txAllowed ? 'default' : 'forbid';
  channel.modeProfiles = [profile];
  channel.primaryMode = 'dpmr';
}

/**
 * YSF channels (kind 103, ysf-codeplug.md 1). The base record is the stand-in and carries nothing
 * of the call, so the profile is the block alone.
 */
function applyLiveYsf(
  area: SettingsArea,
  tag: ChannelTagHeader,
  rows: Channel[],
  byNumber: Map<number, string>,
): void {
  const channel = rows.find((row) => row.id === byNumber.get(tag.channelNumber));
  const value = firstSettingsEntry(area, CHANNEL_TAG_KEY_FIRST + tag.channelNumber - 1)?.value;
  if (!channel || !value) return;
  const block = decodeYsfChannelBlock(value.subarray((value[4]! & 0x04) !== 0 ? 9 : 5));
  channel.forbidTransmit = tag.txAllowed ? 'default' : 'forbid';
  channel.modeProfiles = [
    {
      mode: 'ysf',
      dgId: block.txDgId,
      rxDgId: block.rxDgId,
      voiceMode: block.txVw ? 'vw' : 'dn',
      wiresDtmfId: '',
    },
  ];
  channel.primaryMode = 'ysf';
}

function applyYsfCallsign(
  area: SettingsArea,
  ownDigitalIds: OwnDigitalId[],
  projectId: string,
): void {
  const callsign = decodeYsfCallsignRecord(firstSettingsEntry(area, YSF_RADIO_WIDE_KEY)?.value);
  if (!callsign || ownDigitalIds.some((row) => row.protocol === 'ysf')) return;
  ownDigitalIds.push({
    ...newOwnDigitalId(projectId, 'ysf', callsign, callsign),
    isDefault: true,
  });
}

function applyM17Callsign(
  area: SettingsArea,
  ownDigitalIds: OwnDigitalId[],
  projectId: string,
): void {
  const value = firstSettingsEntry(area, M17_RADIO_WIDE_KEY)?.value;
  const callsign = decodeM17CallsignRecord(value);
  if (!callsign || ownDigitalIds.some((row) => row.protocol === 'm17')) return;
  const created = newOwnDigitalId(projectId, 'm17', callsign, callsign);
  created.isDefault = true;
  ownDigitalIds.push(created);
}

function readLocation(record: Uint8Array): { location: GeoPoint | null; useLocation: boolean } {
  if (((record[0x26] ?? 0) & FLAG1_LOCATION) === 0) {
    return { location: null, useLocation: false };
  }
  return {
    useLocation: true,
    location: {
      lat: decodeCoordinate(
        (record[0x1a] ?? 0) | ((record[0x1c] ?? 0) << 8) | ((record[0x1d] ?? 0) << 16),
      ),
      lon: decodeCoordinate(
        (record[0x1e] ?? 0) | ((record[0x1f] ?? 0) << 8) | ((record[0x24] ?? 0) << 16),
      ),
    },
  };
}

/** 24-bit fixed coordinate: sign, whole degrees, then 1/10000 degree. */
function decodeCoordinate(bits: number): number {
  const sign = bits & 0x800000 ? -1 : 1;
  const degrees = (bits >>> 15) & 0xff;
  const fraction = Math.min(bits & 0x7fff, 9999);
  return sign * (degrees + fraction / 10000);
}

/**
 * Byte 0 is the radio default. Otherwise the byte selects a level by the power byte rule (power.ts).
 * Store the lowest percent whose level is that one, and 100 for the top level.
 */
function powerPercent(byte: number, powerLevels: number): number | null {
  const level = radioFoundryByteToLevel(byte, powerLevels);
  if (level == null) return null;
  if (level >= powerLevels - 1) return 100;
  for (let percent = 1; percent <= 100; percent++) {
    const index = Math.min(powerLevels - 1, Math.floor(((percent - 1) * powerLevels) / 100));
    if (index === level) return percent;
  }
  return null;
}

/** Level 0 is the radio default. Above 21 is read as level 10. */
function squelchPercent(level: number): number | null {
  if (level <= 0) return null;
  const stored = level > SQUELCH_LEVEL_MAX ? 10 : level;
  return Math.round((stored * 100) / SQUELCH_LEVEL_MAX);
}

function readTone(bytes: Uint8Array, offset: number): ChannelModeProfileAnalog['rxTone'] {
  const word = readU16(bytes, offset);
  if (word === 0 || word === 0xffff) return 'none';
  if (word & 0x8000) {
    const code = (word & 0x0fff).toString(16).padStart(3, '0').toUpperCase();
    return `D${code}${word & 0x4000 ? 'I' : 'N'}`;
  }
  const hex = word.toString(16).padStart(4, '0');
  if (/[a-f]/.test(hex)) return 'none';
  return formatCtcssHz(Number.parseInt(hex, 10) / 10);
}

/** Bits 0-1 are TS1, bits 2-3 are TS2. 0 off, 2 text, 3 text and APRS. 1 is APRS only. */
function readTalkerAlias(flag: number, timeslot: DMRTimeSlot): SendTalkerAliasOverride {
  const field = timeslot === 2 ? (flag >> 2) & 0x03 : flag & 0x03;
  if (field === 0) return 'off';
  if (field === 2 || field === 3) return 'on';
  return 'default';
}

function readFrequency(bytes: Uint8Array, offset: number): number | null {
  const word =
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0;
  if (word === 0) return null;
  const hex = word.toString(16).padStart(8, '0');
  if (/[a-f]/.test(hex)) return null;
  return Number.parseInt(hex, 10) * 10;
}

function readBcd(bytes: Uint8Array, offset: number, byteLength: number): number | null {
  let digits = '';
  for (let i = 0; i < byteLength; i++) {
    const byte = bytes[offset + i] ?? 0xff;
    const hi = byte >> 4;
    const lo = byte & 0x0f;
    if (hi > 9 || lo > 9) return null;
    digits += `${hi}${lo}`;
  }
  return Number.parseInt(digits, 10);
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let text = '';
  for (let i = 0; i < length; i++) {
    const byte = bytes[offset + i] ?? 0xff;
    if (byte === 0xff || byte === 0x00) break;
    if (byte >= 0x20 && byte <= 0x7e) text += String.fromCharCode(byte);
  }
  return text;
}

function readU16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function bitmapBit(bytes: Uint8Array, bitmap: number, bitIndex: number): boolean {
  const at = bitmap + (bitIndex >> 3);
  return ((bytes[at] ?? 0) & (1 << (bitIndex & 7))) !== 0;
}
