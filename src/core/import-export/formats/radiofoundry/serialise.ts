/**
 * Project an assembled build into a headerless open-firmware codeplug image.
 * Bytes outside the records written here stay 0xFF, except the zone table, which
 * is zeroed so slot 0 cannot be read as the 16-channel layout. The contact
 * table is filled out to its cap; an unused slot is the empty record.
 */

import type { CpsExportOptions } from '@core/import-export/types.ts';
import {
  resolveEffectiveForbidTransmit,
  resolveEffectiveSendTalkerAlias,
} from '@core/import-export/channelBehaviourDefaults/resolve.ts';
import { resolveChannelScanInclusionForExport } from '@core/import-export/scanInclusion/resolve.ts';
import { resolveDmrOperatingMode } from '@core/domain/dmrOperatingMode.ts';
import type { AssembledBuild, AssembledChannel, AssembledZone } from '@core/services/assemble.ts';
import type {
  ChannelModeProfileAnalog,
  ChannelModeProfileDMR,
  ChannelModeProfileM17,
  ChannelModeProfileNxdn,
  ChannelModeProfileDpmr,
  ChannelModeProfileYsf,
  ChannelModeProfileP25,
  NumericOwnDigitalId,
  OwnDigitalId,
} from '@core/models/library.ts';
import {
  buildTalkGroupTimeslotCloneIndex,
  collectTalkGroupSlotDemand,
  profileHasTalkGroupTimeslotClones,
  type TalkGroupTimeslotCloneIndex,
} from '@core/import-export/channelExpansion/talkGroupTimeslotClones.ts';
import type { DMRTimeSlot, EntityRef } from '@core/models/libraryTypes.ts';
import { isM17Can, normalizeM17ContactCallsign } from '@core/domain/m17Address.ts';
import { modeDisplayName } from '@core/domain/modeProfiles.ts';
import { isM17Contact, resolveM17Destination } from '@core/domain/m17Contacts.ts';
import { isDmrDigitalEntity } from '@core/import-export/dmrContactBanks.ts';
import {
  contactHasMode,
  contactIdForMode,
  contactModes,
} from '@core/domain/digitalContactModes.ts';
import { NXDN_ALL_CALL_ID, NXDN_ID_MAX } from '@core/domain/validation.ts';
import { defaultOwnDigitalId } from '@core/domain/ownDigitalIds.ts';
import {
  RADIOFOUNDRY_LIMITS,
  formatRadioFoundryBands,
  isInRadioFoundryBand,
  type RadioFoundryBand,
} from '@core/radios/radiofoundry/limits.ts';
import {
  RADIOFOUNDRY_M17_CAN_NOTE,
  RADIOFOUNDRY_M17_CAN_ON_AIR,
} from '@core/radios/radiofoundry/firmware.ts';
import { sanitiseAsciiWireString } from '@core/import-export/sanitiseAsciiWireString.ts';
import { filterExpandedRowsByOverrides } from '@core/domain/formatBuildOverrides.ts';
import { expandChannelsForTarget } from '@core/import-export/channelExpansion/targetChannelRows.ts';
import { radioTargetIdForProfile } from '@core/radio-targets/index.ts';
import {
  NXDN_RADIO_WIDE_KEY,
  RADIOFOUNDRY_KIND_NXDN,
  encodeNxdnChannelBlock,
  encodeNxdnUnitIdRecord,
  isNxdnRan,
  isNxdnUnitId,
} from './nxdn.ts';
import {
  RADIOFOUNDRY_KIND_DPMR,
  dpmrBlockAddress,
  encodeDpmrChannelBlock,
  isDpmrChannelCode,
  isDpmrCommonId,
} from './dpmr.ts';
import {
  RADIOFOUNDRY_KIND_YSF,
  YSF_RADIO_WIDE_KEY,
  encodeYsfCallsignRecord,
  encodeYsfChannelBlock,
} from './ysf.ts';
import { isYsfDgId } from '@core/domain/ysfAddress.ts';
import { isDpmrOwnNumber, isDpmrDialedNumber } from '@core/domain/dpmrAddress.ts';
import {
  P25_RADIO_WIDE_KEY,
  RADIOFOUNDRY_KIND_P25,
  encodeP25ChannelBlock,
  encodeP25UnitIdRecord,
  isP25RxNac,
  isP25TxNac,
  isP25UnitId,
  p25TxNacDefault,
} from './p25.ts';
import { resolveRadioFoundryProfile, type RadioFoundryRadioProfile } from './profiles.ts';
import { radioFoundryLevelToByte } from './power.ts';
import { RADIOFOUNDRY_KIND_M17, writeRadioFoundryChannelTag } from './channelTags.ts';
import {
  buildContactPool,
  CONTACT_POOL_MODES,
  contactPoolRowKey,
  contactPoolRowRefKey,
  describeContactPool,
  type ContactPoolRow,
} from './contactPool.ts';
import { encodeM17ContactAddress } from './contactRecords.ts';
import {
  encodeM17CallsignRecord,
  encodeM17ChannelBlock,
  M17_RADIO_WIDE_KEY,
  m17CallsignFromRadioName,
} from './m17.ts';
import { encodeRadioFoundrySettingsSector, type SettingsAreaValue } from './settingsAreaWrite.ts';
import {
  pushGeneralInfoWarning,
  pushGeneralWarning,
  type ExportWarning,
} from '@core/import-export/exportWarning.ts';
import {
  ALL_CALL_DMR_ID,
  APRS_BASE,
  APRS_COMMENT_LEN,
  APRS_COMMENT_OFFSET,
  APRS_MAGIC_OFFSET,
  APRS_NAME_LEN,
  APRS_PATH1_OFFSET,
  APRS_RECORD_COUNT,
  APRS_RECORD_SIZE,
  CHANNEL_RECORD_SIZE,
  CHANNELS_PER_BANK,
  CONTACT_BASE,
  CONTACT_RECORD_SIZE,
  GENERAL_SETTINGS,
  PER_CHANNEL_DMR_ID_MAX,
  RADIOFOUNDRY_IMAGE_SIZE,
  SETTINGS_AREA_ADDRESS,
  RX_LIST_BASE,
  RX_LIST_LENGTH,
  RX_LIST_LENGTH_SIZE,
  RX_LIST_RECORD_SIZE,
  SQUELCH_LEVEL_MAX,
  ZONE_BITMAP,
  ZONE_BITMAP_SIZE,
  ZONE_RECORD_SIZE,
  channelSlotAddress,
} from './layout.ts';

const LIMITS = RADIOFOUNDRY_LIMITS;

export class RadioFoundryExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RadioFoundryExportError';
  }
}

/** Tags and radio-wide records for the M17, NXDN and P25 rows that survived overrides and the cap. */
export interface RadioFoundryModeSettingsIntent {
  /** Channel number → full tag value (kind 6 M17, kind 4 NXDN, kind 2 P25). */
  channelTags: ReadonlyMap<number, Uint8Array>;
  /** 10-byte 0x0A06. Absent leaves the radio's record. */
  callsignRecord?: Uint8Array;
  /** 2-byte 0x0A04, the NXDN unit ID. Absent leaves the radio's record. */
  nxdnUnitIdRecord?: Uint8Array;
  /** 4-byte 0x0A02, the P25 unit ID. Absent leaves the radio's record. */
  p25UnitIdRecord?: Uint8Array;
  /** 10-byte 0x0A67, the YSF callsign. Absent leaves the radio's record. */
  ysfCallsignRecord?: Uint8Array;
  /** Which kinds have a tag: file-export notes differ. */
  hasM17: boolean;
  hasNxdn: boolean;
  hasP25: boolean;
  hasDpmr?: boolean;
  hasYsf?: boolean;
}

export interface RadioFoundryImage {
  bytes: Uint8Array;
  /**
   * 1 where this serialiser stored a byte, 0 where the image is still the
   * initial 0xFF hole. A cable write may replace only the owned addresses.
   * The settings area stays unowned: a file export may fill the bytes, and
   * the cable write merges them later.
   */
  owned: Uint8Array;
  warnings: ExportWarning[];
  /** Set when this image wrote at least one M17 channel. Absent from the cable bytes. */
  modeSettings?: RadioFoundryModeSettingsIntent;
  /** M17 contact records in the contact table (type 0x86). */
  m17ContactCount: number;
}

type KeptMode = 'fm' | 'dmr' | 'm17' | 'nxdn' | 'p25' | 'dpmr' | 'ysf';

function asKeptMode(mode: string): KeptMode | null {
  if (
    mode === 'fm' ||
    mode === 'dmr' ||
    mode === 'm17' ||
    mode === 'nxdn' ||
    mode === 'p25' ||
    mode === 'dpmr' ||
    mode === 'ysf'
  )
    return mode;
  return null;
}

interface KeptChannel {
  row: AssembledChannel;
  mode: KeptMode;
  /** 1-based channel number in the image. */
  number: number;
  /** Per-mode expansion wire name; absent when same as row wire name. */
  exportWireName?: string;
}

/**
 * Null power is the radio default (byte 0). Otherwise percent 1-100 maps onto one of the board's levels,
 * which the power byte rule turns into the wire byte (see power.ts).
 */
export function radioFoundryPowerByte(percent: number | null, powerLevels: number): number {
  if (percent == null || !Number.isFinite(percent) || percent <= 0) return 0;
  const clamped = Math.min(100, percent);
  const index = Math.min(powerLevels - 1, Math.floor(((clamped - 1) * powerLevels) / 100));
  return radioFoundryLevelToByte(index, powerLevels);
}

function markOwned(owned: Uint8Array, offset: number, length: number): void {
  owned.fill(1, offset, offset + length);
}

export const SETTINGS_AREA_KEPT_NOTE =
  'This codeplug leaves the RadioFoundry settings area blank, so a radio keeps the one it has. ' +
  'Channel modes set on the radio (DMR Tier III, P25, NXDN) stay as they are, and come back on any channel ' +
  'written as receive-only DMR at the same number with the same name.';

export function serialiseRadioFoundryCodeplug(
  assembled: AssembledBuild,
  options?: CpsExportOptions,
): RadioFoundryImage {
  const requested = options?.profileId ?? assembled.profileId;
  let codec: RadioFoundryRadioProfile;
  try {
    codec = resolveRadioFoundryProfile(requested || undefined);
  } catch {
    throw new RadioFoundryExportError(
      `RadioFoundry export does not know the radio profile "${requested}".`,
    );
  }
  return serialiseRadioFoundryCodeplugWithProfile(assembled, codec, options);
}

/** The codec body for an already-resolved profile. Tests pass a synthetic board here. */
export function serialiseRadioFoundryCodeplugWithProfile(
  assembled: AssembledBuild,
  codec: RadioFoundryRadioProfile,
  options?: CpsExportOptions,
): RadioFoundryImage {
  const warnings: ExportWarning[] = [];
  const radio = requireDefaultDmrId(assembled.ownDigitalIds);
  const image = new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE);
  image.fill(0xff);
  const owned = new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE);

  writeRadioIdentity(image, owned, radio, warnings);
  const profileId = options?.profileId ?? assembled.profileId ?? codec.id;
  const {
    slots: contacts,
    cloneIndex,
    m17ContactCount,
  } = writeContacts(image, owned, assembled, warnings, profileId);
  writeRxLists(image, owned, assembled, contacts.indexByKey, cloneIndex, warnings);
  const channels = writeChannels(
    image,
    owned,
    assembled,
    radio,
    contacts,
    cloneIndex,
    warnings,
    options,
    codec,
  );
  writeZones(image, owned, assembled, channels.numbers, warnings);
  writeAprs(image, owned, assembled, warnings);
  warnScanLists(assembled, warnings);
  // 0xE000-0xEFFF stays 0xFF and unowned. A file export fills it when M17 rows exist.
  pushGeneralInfoWarning(warnings, SETTINGS_AREA_KEPT_NOTE, { type: 'settings-kept' });
  const modeSettings = modeSettingsIntent(
    image,
    assembled.ownDigitalIds ?? [],
    channels.modeTags,
    warnings,
  );

  return {
    bytes: image,
    owned,
    warnings,
    ...(modeSettings ? { modeSettings } : {}),
    m17ContactCount,
  };
}

function requireDefaultDmrId(ids: readonly OwnDigitalId[] | undefined): NumericOwnDigitalId {
  const chosen = (ids ?? []).find(
    (row): row is NumericOwnDigitalId => row.protocol === 'dmr' && row.isDefault,
  );
  if (!chosen) {
    throw new RadioFoundryExportError(
      `RadioFoundry export needs a default DMR radio ID from 1 to ${LIMITS.DMR_ID_MAX}.`,
    );
  }
  if (!Number.isInteger(chosen.number) || chosen.number < 1 || chosen.number > LIMITS.DMR_ID_MAX) {
    throw new RadioFoundryExportError(
      `RadioFoundry export refused radio ID ${chosen.number}: it must be from 1 to ${LIMITS.DMR_ID_MAX}.`,
    );
  }
  return chosen;
}

function writeRadioIdentity(
  image: Uint8Array,
  owned: Uint8Array,
  radio: NumericOwnDigitalId,
  warnings: ExportWarning[],
): void {
  markOwned(owned, GENERAL_SETTINGS, LIMITS.RADIO_NAME_MAX + 4);
  writeAsciiField(
    image,
    GENERAL_SETTINGS,
    radio.name,
    LIMITS.RADIO_NAME_MAX,
    'Radio name',
    warnings,
  );
  writeBcdBigEndian(image, GENERAL_SETTINGS + 8, radio.number, 4);
}

function writeChannels(
  image: Uint8Array,
  owned: Uint8Array,
  assembled: AssembledBuild,
  radio: NumericOwnDigitalId,
  contacts: ContactSlots,
  cloneIndex: TalkGroupTimeslotCloneIndex | null,
  warnings: ExportWarning[],
  options: CpsExportOptions | undefined,
  codec: RadioFoundryRadioProfile,
): { numbers: Map<string, number[]>; modeTags: Map<number, Uint8Array> } {
  zeroChannelBitmaps(image, owned);
  const expandModes = options?.expandModes ?? true;
  const profileId = options?.profileId ?? assembled.profileId ?? codec.id;
  const channelWireOptions: CpsExportOptions = {
    ...options,
    maxNameLength: options?.maxNameLength ?? LIMITS.NAME_MAX,
  };
  const pending: Array<{ row: AssembledChannel; mode: KeptMode; wireName: string }> = [];

  if (expandModes) {
    // The shared rule says what each channel becomes; the cable and the preview ask the same one.
    const expanded = filterExpandedRowsByOverrides(
      expandChannelsForTarget({
        assembled,
        radioTargetId: radioTargetIdForProfile(profileId) ?? 'baofeng-dm32uv-radiofoundry',
        options: { ...channelWireOptions, profileId },
        warnings,
      }),
      options?.channelOverrides,
    );
    const reported: (typeof expanded)[number][] = [];
    for (const exp of expanded) {
      const mode = asKeptMode(exp.mode);
      if (!mode) continue;
      const assembledRow = assembled.channels.find((c) => c.entity.id === exp.sourceChannelId)!;
      pending.push({ row: assembledRow, mode, wireName: exp.wireName });
      if (options?.reportRows && pending.length <= LIMITS.CHANNEL_MAX) reported.push(exp);
    }
    options?.reportRows?.(reported);
  } else {
    for (const row of assembled.channels) {
      const mode = selectMode(row, warnings);
      if (!mode) continue;
      pending.push({ row, mode, wireName: row.wireNameOverride?.trim() || row.wireName });
    }
  }

  if (pending.length > LIMITS.CHANNEL_MAX) {
    const dropped = pending.length - LIMITS.CHANNEL_MAX;
    pushGeneralWarning(
      warnings,
      `Dropped ${dropped} channel(s) past the ${LIMITS.CHANNEL_MAX} channel limit.`,
      'Channel entries',
    );
    pending.length = LIMITS.CHANNEL_MAX;
  }

  const numbers = new Map<string, number[]>();
  const modeTags = new Map<number, Uint8Array>();
  let channelNumber = 0;
  for (const item of pending) {
    channelNumber += 1;
    const channel: KeptChannel = {
      row: item.row,
      mode: item.mode,
      number: channelNumber,
      exportWireName: item.wireName,
    };
    const id = channel.row.entity.id;
    const list = numbers.get(id);
    if (list) list.push(channel.number);
    else numbers.set(id, [channel.number]);
    writeChannelRecord(
      image,
      owned,
      channel,
      assembled,
      radio,
      contacts,
      cloneIndex,
      warnings,
      options,
      codec,
      modeTags,
    );
    markInUse(image, channel.number);
  }
  return { numbers, modeTags };
}

function selectMode(row: AssembledChannel, warnings: ExportWarning[]): KeptMode | null {
  const channel = row.entity;
  const label = row.wireName || channel.name;
  const supported = channel.modeProfiles.flatMap((profile) => asKeptMode(profile.mode) ?? []);
  if (supported.length === 0) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" was dropped. This codeplug can't store its mode.`,
      'Channel modes',
    );
    return null;
  }
  for (const profile of channel.modeProfiles) {
    if (asKeptMode(profile.mode)) continue;
    pushGeneralInfoWarning(
      warnings,
      `Channel "${label}" mode ${profile.mode} was dropped. This codeplug can't store it.`,
      'Channel modes',
    );
  }
  if (supported.length === 1) return supported[0]!;
  // The channel's main mode when the radio stores it, else the first of DMR, FM, M17, NXDN, P25, dPMR, YSF.
  const primary = channel.primaryMode ? asKeptMode(channel.primaryMode) : null;
  const order: KeptMode[] = ['dmr', 'fm', 'm17', 'nxdn', 'p25', 'dpmr', 'ysf'];
  const kept =
    primary && supported.includes(primary)
      ? primary
      : order.find((mode) => supported.includes(mode))!;
  const keptLabel = {
    dmr: 'DMR',
    fm: 'FM',
    m17: 'M17',
    nxdn: 'NXDN',
    p25: 'P25',
    dpmr: 'dPMR',
    ysf: 'YSF',
  }[kept];
  pushGeneralInfoWarning(
    warnings,
    `Channel "${label}" has more than one mode; kept ${keptLabel}.`,
    'Channel modes',
  );
  return kept;
}

function writeChannelRecord(
  image: Uint8Array,
  owned: Uint8Array,
  channel: KeptChannel,
  assembled: AssembledBuild,
  radio: NumericOwnDigitalId,
  contacts: ContactSlots,
  cloneIndex: TalkGroupTimeslotCloneIndex | null,
  warnings: ExportWarning[],
  options: CpsExportOptions | undefined,
  codec: RadioFoundryRadioProfile,
  modeTags: Map<number, Uint8Array>,
): void {
  const { row, mode } = channel;
  const entity = row.entity;
  const wireName = channel.exportWireName ?? (row.wireNameOverride?.trim() || row.wireName);
  const label = wireName || entity.name;
  const slot = channelSlotAddress(channel.number);
  markOwned(owned, slot.record, CHANNEL_RECORD_SIZE);
  const record = image.subarray(slot.record, slot.record + CHANNEL_RECORD_SIZE);
  record.fill(0);
  // The whole record is sent. Unmodelled fields stay 0: the radio uses its
  // own TX timeout, SFR is off, beep and power saving stay on, and roaming,
  // out of band, VOX, talkaround, and the vendor power and squelch bits stay
  // off. Byte 0x2D, the OpenGD77 APRS index, stays 0. This firmware does not
  // read it, so the channel report slot is not stored there. Talker-alias
  // APRS bits stay clear, flag2 holds only the timeslot, STE is off, and the
  // VFO offset and step are zero.
  writeAsciiField(
    record,
    0,
    wireName || entity.name,
    LIMITS.NAME_MAX,
    'Channel',
    warnings,
    entity.id,
  );
  writeFrequency(record, 0x10, entity.rxFrequency, label, 'RX', warnings, codec.board.BANDS_HZ);
  writeFrequency(
    record,
    0x14,
    entity.txFrequency ?? entity.rxFrequency,
    label,
    'TX',
    warnings,
    codec.board.BANDS_HZ,
  );
  record[0x18] = mode === 'fm' ? 0 : 1;
  record[0x19] = radioFoundryPowerByte(entity.power, codec.board.POWER_LEVELS);
  record[0x1b] = 0;
  record[0x20] = 0xff;
  record[0x21] = 0xff;
  record[0x22] = 0xff;
  record[0x23] = 0xff;
  record[0x26] = 0;
  record[0x27] = 0x00;
  record[0x28] =
    mode === 'm17' || mode === 'nxdn' || mode === 'p25' || mode === 'dpmr' || mode === 'ysf'
      ? 0x00
      : 0x16;
  record[0x29] = 0x00;
  record[0x33] = 0;
  record[0x37] = 0;

  const profile = entity.modeProfiles.find((item) => item.mode === mode);
  if (profile?.mode === 'fm') {
    writeAnalogChannel(record, profile, label, warnings);
  } else if (profile?.mode === 'dmr') {
    writeDmrChannel(
      record,
      profile,
      label,
      entity,
      assembled,
      radio,
      contacts,
      cloneIndex,
      warnings,
      options,
    );
  }
  writeSharedChannelFields(record, channel, options);
  if (mode === 'm17' && profile?.mode === 'm17') {
    writeM17StandIn(record);
    modeTags.set(
      channel.number,
      writeRadioFoundryChannelTag({
        kind: RADIOFOUNDRY_KIND_M17,
        system: null,
        storedName: record.subarray(0, 16),
        txAllowed:
          resolveEffectiveForbidTransmit(entity, options?.channelBehaviourContext) !== 'forbid',
        block: m17ParameterBlock(profile, label, assembled, warnings),
      }),
    );
  }
  if (mode === 'nxdn' && profile?.mode === 'nxdn') {
    writeM17StandIn(record);
    writeNxdnTalkTarget(record, profile, label, assembled, contacts, warnings);
    writeNxdnUnitId(record, profile, assembled.ownDigitalIds ?? [], label, warnings);
    modeTags.set(
      channel.number,
      writeRadioFoundryChannelTag({
        kind: RADIOFOUNDRY_KIND_NXDN,
        system: null,
        storedName: record.subarray(0, 16),
        txAllowed:
          resolveEffectiveForbidTransmit(entity, options?.channelBehaviourContext) !== 'forbid',
        block: nxdnParameterBlock(profile, label, warnings),
      }),
    );
  }
  if (mode === 'p25' && profile?.mode === 'p25') {
    writeM17StandIn(record);
    writeP25TalkTarget(record, profile, label, assembled, contacts, warnings);
    writeP25UnitId(record, profile, assembled.ownDigitalIds ?? [], label, warnings);
    if (profile.operatingMode === 'direct') record[0x26] |= 0x04;
    else if (
      profile.operatingMode === 'repeater' &&
      (entity.txFrequency ?? entity.rxFrequency) === entity.rxFrequency
    )
      pushGeneralWarning(
        warnings,
        `Channel "${label}": talkaround Repeater can't be stored on a simplex frequency, so the radio uses Automatic (direct).`,
        'Frequency and band limits',
      );
    modeTags.set(
      channel.number,
      writeRadioFoundryChannelTag({
        kind: RADIOFOUNDRY_KIND_P25,
        system: null,
        storedName: record.subarray(0, 16),
        txAllowed:
          resolveEffectiveForbidTransmit(entity, options?.channelBehaviourContext) !== 'forbid',
        block: p25ParameterBlock(profile, label, warnings),
      }),
    );
  }
  if (mode === 'dpmr' && profile?.mode === 'dpmr') {
    writeM17StandIn(record);
    modeTags.set(
      channel.number,
      writeRadioFoundryChannelTag({
        kind: RADIOFOUNDRY_KIND_DPMR,
        system: null,
        storedName: record.subarray(0, 16),
        txAllowed:
          resolveEffectiveForbidTransmit(entity, options?.channelBehaviourContext) !== 'forbid',
        block: dpmrParameterBlock(profile, label, warnings),
      }),
    );
  }
  if (mode === 'ysf' && profile?.mode === 'ysf') {
    writeM17StandIn(record);
    modeTags.set(
      channel.number,
      writeRadioFoundryChannelTag({
        kind: RADIOFOUNDRY_KIND_YSF,
        system: null,
        storedName: record.subarray(0, 16),
        txAllowed:
          resolveEffectiveForbidTransmit(entity, options?.channelBehaviourContext) !== 'forbid',
        block: ysfParameterBlock(profile, label, warnings),
      }),
    );
  }
}

/** The YSF block (ysf-codeplug.md 1). An unset RX DG-ID hears every DG-ID. */
function ysfParameterBlock(
  profile: ChannelModeProfileYsf,
  label: string,
  warnings: ExportWarning[],
): Uint8Array {
  const dgId = (value: number | null | undefined, which: 'TX' | 'RX'): number => {
    if (value == null) return 0;
    if (isYsfDgId(value)) return value;
    pushGeneralWarning(
      warnings,
      `Channel "${label}" ${which} DG-ID ${value} is outside 0-99 and was written as 0.`,
      'Channel modes',
    );
    return 0;
  };
  if (profile.wiresDtmfId?.trim()) {
    pushGeneralInfoWarning(
      warnings,
      `Channel "${label}": this codeplug does not store a WIRES-X DTMF ID, so it was left out.`,
      'Channel entries',
    );
  }
  return encodeYsfChannelBlock({
    txDgId: dgId(profile.dgId, 'TX'),
    rxDgId: dgId(profile.rxDgId, 'RX'),
    txVw: profile.voiceMode === 'vw',
  });
}

/** The dPMR block (dpmr-codeplug.md 2). A value the codeplug cannot hold is written as not set. */
function dpmrParameterBlock(
  profile: ChannelModeProfileDpmr,
  label: string,
  warnings: ExportWarning[],
): Uint8Array {
  const configured = profile.addressing === 'configured';
  let channelCode = profile.channelCode;
  if (channelCode != null && !isDpmrChannelCode(channelCode)) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" channel code ${channelCode} is outside 0-63, so the code follows the frequency.`,
      'Channel modes',
    );
    channelCode = null;
  }
  let commonId = profile.commonId ?? 1;
  if (!isDpmrCommonId(commonId)) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" Common ID ${commonId} is outside 1-254 and 255, so it was written as 1.`,
      'Digital IDs and callsigns',
    );
    commonId = 1;
  }
  let calledAddress =
    profile.calledId == null || isDpmrDialedNumber(profile.calledId)
      ? dpmrBlockAddress(profile.calledId)
      : null;
  if (calledAddress == null) {
    // An Initial channel doesn't use the two IDs, so a bad one is nothing to warn about.
    if (configured) {
      pushGeneralWarning(
        warnings,
        `Channel "${label}" called ID "${profile.calledId}" is not a dPMR number, so the channel calls every station.`,
        'Channel modes',
      );
    }
    calledAddress = 0;
  }
  let ownAddress = 0;
  if (profile.ownId != null) {
    const address = isDpmrOwnNumber(profile.ownId) ? dpmrBlockAddress(profile.ownId) : null;
    if (address != null) ownAddress = address;
    else if (configured) {
      pushGeneralWarning(
        warnings,
        `Channel "${label}" own ID "${profile.ownId}" is not a dPMR own ID, so it uses the radio-wide one.`,
        'Digital IDs and callsigns',
      );
    }
  }
  return encodeDpmrChannelBlock({
    addressing: configured ? 'configured' : 'initial',
    channelCode,
    commonId,
    calledAddress,
    ownAddress,
    squelch: profile.squelchMode === 'all' ? 'all' : 'address',
  });
}

/**
 * The talk target of an NXDN channel is its base record's contact: a group record is the group,
 * a private record a unit call, none is group 1 (nxdn-codeplug.md 2).
 */
function writeNxdnTalkTarget(
  record: Uint8Array,
  profile: ChannelModeProfileNxdn,
  label: string,
  assembled: AssembledBuild,
  contacts: ContactSlots,
  warnings: ExportWarning[],
): void {
  if (profile.contactRef == null) return;
  const key = contactKey(profile.contactRef);
  const slot = contacts.nxdnIndexByKey.get(key) ?? 0;
  if (slot === 0) {
    const called = calledContactLabel(assembled, profile.contactRef);
    const why = contacts.droppedKeys.has(contactPoolRowKey('nxdn', key))
      ? `did not fit in the ${LIMITS.CONTACTS_MAX}-slot contact table`
      : 'is not an NXDN talk group or contact in the contact table';
    pushGeneralWarning(
      warnings,
      `Channel "${label}" calls ${called}, which ${why}. The channel was written with no contact, so the radio calls NXDN group 1 on it.`,
      'Contacts and directories',
    );
    return;
  }
  record[0x2e] = slot & 0xff;
  record[0x2f] = (slot >> 8) & 0xff;
}

/** A channel that names an NXDN ID other than the default carries it in the per-channel ID field. */
function writeNxdnUnitId(
  record: Uint8Array,
  profile: ChannelModeProfileNxdn,
  ids: readonly OwnDigitalId[],
  label: string,
  warnings: ExportWarning[],
): void {
  if (!profile.ownDigitalIdId) return;
  const chosen = ids.find((row) => row.id === profile.ownDigitalIdId);
  if (chosen && chosen.id === defaultOwnDigitalId(ids, 'nxdn')?.id) return;
  if (!chosen || chosen.protocol !== 'nxdn' || !isNxdnUnitId(chosen.number)) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" points at an own ID that cannot be stored as its NXDN unit ID, so it uses the radio-wide one.`,
      'Digital IDs and callsigns',
    );
    return;
  }
  record[0x26] |= 0x80;
  record[0x27] = (chosen.number >> 16) & 0xff;
  record[0x28] = (chosen.number >> 8) & 0xff;
  record[0x29] = chosen.number & 0xff;
}

function writeP25TalkTarget(
  record: Uint8Array,
  profile: ChannelModeProfileP25,
  label: string,
  assembled: AssembledBuild,
  contacts: ContactSlots,
  warnings: ExportWarning[],
): void {
  if (profile.contactRef == null) return;
  const key = contactKey(profile.contactRef);
  const slot = contacts.p25IndexByKey.get(key) ?? 0;
  if (slot === 0) {
    const called = calledContactLabel(assembled, profile.contactRef);
    const why = contacts.droppedKeys.has(contactPoolRowKey('p25', key))
      ? `did not fit in the ${LIMITS.CONTACTS_MAX}-slot contact table`
      : 'is not a P25 talk group or contact in the contact table';
    pushGeneralWarning(
      warnings,
      `Channel "${label}" calls ${called}, which ${why}. The channel was written with no contact, so the radio calls P25 talk group 1 on it.`,
      'Talk groups and slots',
    );
    return;
  }
  record[0x2e] = slot & 0xff;
  record[0x2f] = (slot >> 8) & 0xff;
}

/** A channel that names a P25 ID other than the default carries it in the per-channel ID field. */
function writeP25UnitId(
  record: Uint8Array,
  profile: ChannelModeProfileP25,
  ids: readonly OwnDigitalId[],
  label: string,
  warnings: ExportWarning[],
): void {
  if (!profile.ownDigitalIdId) return;
  const chosen = ids.find((row) => row.id === profile.ownDigitalIdId);
  if (chosen && chosen.id === defaultOwnDigitalId(ids, 'p25')?.id) return;
  if (!chosen || chosen.protocol !== 'p25' || !isP25UnitId(chosen.number)) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" points at an own ID that cannot be stored as its P25 unit ID, so it uses the radio-wide one.`,
      'Digital IDs and callsigns',
    );
    return;
  }
  record[0x26] |= 0x80;
  record[0x27] = (chosen.number >> 16) & 0xff;
  record[0x28] = (chosen.number >> 8) & 0xff;
  record[0x29] = chosen.number & 0xff;
}

function p25ParameterBlock(
  profile: ChannelModeProfileP25,
  label: string,
  warnings: ExportWarning[],
): Uint8Array {
  let rx = profile.rxNac ?? 0x293;
  if (!isP25RxNac(rx)) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" RX NAC ${rx.toString(16).toUpperCase()} can't be stored and was written as 293.`,
      'Channel modes',
    );
    rx = 0x293;
  }
  let tx = profile.txNac ?? p25TxNacDefault(rx);
  if (!isP25TxNac(tx)) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" TX NAC ${tx.toString(16).toUpperCase()} can't be stored and was written as ${p25TxNacDefault(rx).toString(16).toUpperCase()}.`,
      'Channel modes',
    );
    tx = p25TxNacDefault(rx);
  }
  return encodeP25ChannelBlock({
    rxNac: rx,
    txNac: tx,
    squelch: profile.squelchMode === 'selective' ? 'selective' : 'normal',
  });
}

function nxdnParameterBlock(
  profile: ChannelModeProfileNxdn,
  label: string,
  warnings: ExportWarning[],
): Uint8Array {
  const ran = (value: number | null, which: 'RX' | 'TX'): number | null => {
    if (value == null) return null;
    if (isNxdnRan(value)) return value;
    pushGeneralWarning(
      warnings,
      `Channel "${label}" ${which} RAN ${value} is outside 0-63 and was written as not set.`,
      'Channel modes',
    );
    return null;
  };
  const rxRan = ran(profile.rxRan, 'RX') ?? 0;
  const txRan = ran(profile.txRan, 'TX');
  return encodeNxdnChannelBlock({
    rxRan,
    // The radio sends the RX RAN when no TX RAN is stored, so store one only when it differs.
    txRan: txRan != null && txRan !== rxRan ? txRan : null,
    // Not set in the library: 6.25 kHz, as a new NXDN channel is on other radios.
    rate: profile.nxdnRate === 'nxdn96' ? 'nxdn96' : 'nxdn48',
  });
}

/** DMR, receive-only, 12.5 kHz, and no DMR contact, list, colour code, timeslot or per-channel ID. */
function writeM17StandIn(record: Uint8Array): void {
  record[0x18] = 1;
  record[0x27] = 0;
  record[0x28] = 0;
  record[0x29] = 0;
  record[0x2b] = 0;
  record[0x2c] = 0;
  record[0x2e] = 0;
  record[0x2f] = 0;
  record[0x30] = 0;
  record[0x31] = 0;
  record[0x33] = (record[0x33]! | 0x04) & ~0x02;
}

function m17ParameterBlock(
  profile: ChannelModeProfileM17,
  label: string,
  assembled: AssembledBuild,
  warnings: ExportWarning[],
): Uint8Array {
  const can = profile.can == null ? 0 : profile.can;
  const storedCan = isM17Can(can) ? can : 0;
  if (storedCan !== can) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" CAN ${can} is outside 0-15 and was written as ${storedCan}.`,
      'Channel modes',
    );
  }
  // The radio stores the callsign itself, never a contact slot (m17-codeplug.md 2), so a picked
  // contact is resolved to its callsign here.
  const resolved = resolveM17Destination(
    profile,
    assembled.digitalContacts.map((row) => row.entity),
  );
  const destination = resolved.destination;
  if (resolved.dangling) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" calls an M17 contact that is no longer in the library, so it was written with the callsign stored on the channel: ${destination || 'ALL'}.`,
      'Digital IDs and callsigns',
    );
  }
  const block = encodeM17ChannelBlock(storedCan, profile.playEveryCan !== true, destination);
  if (block) return block;
  pushGeneralWarning(
    warnings,
    `Channel "${label}" destination "${destination}" is not an M17 address and was written as ALL.`,
    'Channel modes',
  );
  return encodeM17ChannelBlock(storedCan, profile.playEveryCan !== true, '')!;
}

function storedRadioName(image: Uint8Array): string {
  const field = image.subarray(GENERAL_SETTINGS, GENERAL_SETTINGS + LIMITS.RADIO_NAME_MAX);
  let end = field.length;
  for (let i = 0; i < field.length; i += 1) {
    if (field[i] === 0x00 || field[i] === 0xff) {
      end = i;
      break;
    }
  }
  return new TextDecoder().decode(field.subarray(0, end));
}

const M17_CALLSIGN_OVERRIDE = "The radio's own settings can override it.";

function modeSettingsIntent(
  image: Uint8Array,
  ids: readonly OwnDigitalId[],
  tags: ReadonlyMap<number, Uint8Array>,
  warnings: ExportWarning[],
): RadioFoundryModeSettingsIntent | undefined {
  if (tags.size === 0) return undefined;
  const kinds = new Set([...tags.values()].map((tag) => tag[0]));
  const intent: RadioFoundryModeSettingsIntent = {
    channelTags: tags,
    hasM17: kinds.has(RADIOFOUNDRY_KIND_M17),
    hasNxdn: kinds.has(RADIOFOUNDRY_KIND_NXDN),
    hasP25: kinds.has(RADIOFOUNDRY_KIND_P25),
    hasDpmr: kinds.has(RADIOFOUNDRY_KIND_DPMR),
    hasYsf: kinds.has(RADIOFOUNDRY_KIND_YSF),
  };
  if (intent.hasM17) m17RadioWide(image, ids, intent, warnings);
  if (intent.hasNxdn) nxdnRadioWide(ids, intent, warnings);
  if (intent.hasP25) p25RadioWide(ids, intent, warnings);
  if (intent.hasYsf) ysfRadioWide(ids, intent, warnings);
  return intent;
}

export const RADIOFOUNDRY_YSF_NO_CALLSIGN_NOTE =
  'No default YSF callsign is set, so the radio keeps the YSF callsign it has. A radio with none refuses to transmit YSF: add your callsign under Digital IDs (YSF).';

export const RADIOFOUNDRY_YSF_NO_CALLSIGN_FILE_NOTE =
  'No default YSF callsign is set, so a radio written with this file refuses to transmit YSF: add your callsign under Digital IDs (YSF).';

/** The firmware takes the YSF callsign from nowhere else, so nothing is guessed from another ID. */
function ysfRadioWide(
  ids: readonly OwnDigitalId[],
  intent: RadioFoundryModeSettingsIntent,
  warnings: ExportWarning[],
): void {
  const own = defaultOwnDigitalId(ids, 'ysf');
  if (!own) {
    pushGeneralWarning(warnings, RADIOFOUNDRY_YSF_NO_CALLSIGN_NOTE, 'Digital IDs and callsigns');
    return;
  }
  const record = encodeYsfCallsignRecord(own.callsign);
  if (record) intent.ysfCallsignRecord = record;
  else
    pushGeneralWarning(
      warnings,
      `The default YSF callsign "${own.callsign}" cannot be stored, so the radio keeps its own. A radio with none refuses to transmit YSF.`,
      'Digital IDs and callsigns',
    );
}

function p25RadioWide(
  ids: readonly OwnDigitalId[],
  intent: RadioFoundryModeSettingsIntent,
  warnings: ExportWarning[],
): void {
  const unit = defaultOwnDigitalId(ids, 'p25');
  if (!unit) {
    pushGeneralInfoWarning(
      warnings,
      'No default P25 ID is set, so the radio keeps the P25 unit ID it has (its DMR ID when it has none).',
      'Digital IDs and callsigns',
    );
    return;
  }
  const record = encodeP25UnitIdRecord(unit.number);
  if (record) intent.p25UnitIdRecord = record;
  else
    pushGeneralWarning(
      warnings,
      `The default P25 ID ${unit.number} is outside 1-16777214 and cannot be stored, so the radio keeps its own.`,
      'Digital IDs and callsigns',
    );
}

/** The default NXDN ID is the radio-wide unit ID. Without one the radio uses its DMR ID where that is 1-65519, else 1. */
function nxdnRadioWide(
  ids: readonly OwnDigitalId[],
  intent: RadioFoundryModeSettingsIntent,
  warnings: ExportWarning[],
): void {
  const unit = defaultOwnDigitalId(ids, 'nxdn');
  if (!unit) {
    pushGeneralInfoWarning(
      warnings,
      'No default NXDN ID is set, so the radio keeps the NXDN unit ID it has (its DMR ID when that is 1-65519, else 1).',
      'Digital IDs and callsigns',
    );
    return;
  }
  const record = encodeNxdnUnitIdRecord(unit.number);
  if (record) intent.nxdnUnitIdRecord = record;
  else {
    pushGeneralWarning(
      warnings,
      `The default NXDN ID ${unit.number} is outside 1-65519 and cannot be stored, so the radio keeps its own.`,
      'Digital IDs and callsigns',
    );
  }
}

function m17RadioWide(
  image: Uint8Array,
  ids: readonly OwnDigitalId[],
  intent: RadioFoundryModeSettingsIntent,
  warnings: ExportWarning[],
): void {
  if (!RADIOFOUNDRY_M17_CAN_ON_AIR)
    pushGeneralInfoWarning(warnings, RADIOFOUNDRY_M17_CAN_NOTE, 'Channel modes');
  const callsign = defaultOwnDigitalId(ids, 'm17');
  if (callsign) {
    const record = encodeM17CallsignRecord(callsign.callsign);
    if (record) intent.callsignRecord = record;
    else {
      pushGeneralWarning(
        warnings,
        `The default M17 callsign "${callsign.callsign}" cannot be stored, so the radio keeps its own. ${M17_CALLSIGN_OVERRIDE}`,
        'Digital IDs and callsigns',
      );
    }
    return;
  }
  const fallback = m17CallsignFromRadioName(storedRadioName(image));
  if (fallback) {
    pushGeneralInfoWarning(
      warnings,
      `No default M17 callsign is set. This radio's name gives ${fallback}. ${M17_CALLSIGN_OVERRIDE}`,
      'Digital IDs and callsigns',
    );
  } else {
    pushGeneralWarning(
      warnings,
      `No default M17 callsign is set, and this radio's name is not a valid M17 callsign, so the radio refuses M17 voice and packet. ${M17_CALLSIGN_OVERRIDE}`,
      'Digital IDs and callsigns',
    );
  }
}

export const RADIOFOUNDRY_FILE_SETTINGS_REPLACED =
  'Writing this file to a radio replaces its settings area: other channel modes, tones, systems and keys set on the radio are lost. Use Write to radio to keep them.';

export const RADIOFOUNDRY_M17_CONTACTS_FILE_NOTE =
  'This file holds M17 contacts. They need a RadioFoundry firmware that stores M17 contacts; an older one shows those slots as empty and may reuse them.';

export const RADIOFOUNDRY_NXDN_FIRMWARE_NOTE =
  'NXDN runs only on a firmware build that includes NXDN. On any other, an NXDN channel tunes and stays silent.';

export const RADIOFOUNDRY_P25_FIRMWARE_NOTE =
  'P25 runs only on a firmware build that includes P25. On any other, a P25 channel tunes and stays silent.';
export const RADIOFOUNDRY_DPMR_FIRMWARE_NOTE =
  'dPMR runs only on a firmware build that includes dPMR. On any other, a dPMR channel tunes and stays silent.';
export const RADIOFOUNDRY_YSF_FIRMWARE_NOTE =
  'YSF runs only on a firmware build that includes YSF. On any other, a YSF channel tunes and stays silent.';

function modeRecordsLabel(intent: RadioFoundryModeSettingsIntent): string {
  const names = [
    intent.hasM17 && 'M17',
    intent.hasNxdn && 'NXDN',
    intent.hasP25 && 'P25',
    intent.hasDpmr && 'dPMR',
    intent.hasYsf && 'YSF',
  ].filter(Boolean);
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

export const RADIOFOUNDRY_M17_FIRMWARE_NOTE =
  'M17 runs only on a firmware build that includes M17. Voice is not part of this firmware yet.';

/**
 * File export only. Copies the base image and, when it has M17 rows, writes a
 * fresh settings sector. The ownership mask stays clear, so a cable write of
 * the base image never sends that sector or these file-only warnings.
 */
export function materialiseRadioFoundryFileExport(source: RadioFoundryImage): RadioFoundryImage {
  // A file has no radio to ask, so M17 contacts are always in it. The cable write asks first.
  const image = source.m17ContactCount > 0 ? { ...source, warnings: [...source.warnings] } : source;
  if (source.m17ContactCount > 0) {
    pushGeneralInfoWarning(
      image.warnings,
      RADIOFOUNDRY_M17_CONTACTS_FILE_NOTE,
      'Contacts and directories',
    );
  }
  if (!image.modeSettings) return image;
  const entries: SettingsAreaValue[] = [...image.modeSettings.channelTags.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([channelNumber, value]) => ({
      key: 0x0400 + channelNumber - 1,
      value,
    }));
  if (image.modeSettings.nxdnUnitIdRecord) {
    entries.push({ key: NXDN_RADIO_WIDE_KEY, value: image.modeSettings.nxdnUnitIdRecord });
  }
  if (image.modeSettings.p25UnitIdRecord)
    entries.push({ key: P25_RADIO_WIDE_KEY, value: image.modeSettings.p25UnitIdRecord });
  if (image.modeSettings.callsignRecord) {
    entries.push({ key: M17_RADIO_WIDE_KEY, value: image.modeSettings.callsignRecord });
  }
  if (image.modeSettings.ysfCallsignRecord) {
    entries.push({ key: YSF_RADIO_WIDE_KEY, value: image.modeSettings.ysfCallsignRecord });
  }
  const firmwareNotes = [
    ...(image.modeSettings.hasM17 ? [RADIOFOUNDRY_M17_FIRMWARE_NOTE] : []),
    ...(image.modeSettings.hasNxdn ? [RADIOFOUNDRY_NXDN_FIRMWARE_NOTE] : []),
    ...(image.modeSettings.hasP25 ? [RADIOFOUNDRY_P25_FIRMWARE_NOTE] : []),
    ...(image.modeSettings.hasDpmr ? [RADIOFOUNDRY_DPMR_FIRMWARE_NOTE] : []),
    ...(image.modeSettings.hasYsf ? [RADIOFOUNDRY_YSF_FIRMWARE_NOTE] : []),
  ];
  const encoded = encodeRadioFoundrySettingsSector(entries);
  if (!encoded.ok) {
    const warnings = [...image.warnings];
    for (const note of firmwareNotes) pushGeneralInfoWarning(warnings, note, 'Radio settings');
    pushGeneralWarning(
      warnings,
      `The RadioFoundry settings area cannot hold these ${modeRecordsLabel(image.modeSettings)} records (short by ${encoded.overflowBytes} bytes). The file leaves that area blank.`,
      'Radio settings',
    );
    return { ...image, warnings };
  }
  const warnings = image.warnings
    .filter(
      (warning) => !(warning.kind === 'general' && warning.message === SETTINGS_AREA_KEPT_NOTE),
    )
    .map((warning) =>
      warning.kind === 'general' && warning.message === RADIOFOUNDRY_YSF_NO_CALLSIGN_NOTE
        ? { ...warning, message: RADIOFOUNDRY_YSF_NO_CALLSIGN_FILE_NOTE }
        : warning,
    );
  for (const note of firmwareNotes) pushGeneralInfoWarning(warnings, note, 'Radio settings');
  const bytes = image.bytes.slice();
  bytes.set(encoded.sector, SETTINGS_AREA_ADDRESS);
  pushGeneralWarning(warnings, RADIOFOUNDRY_FILE_SETTINGS_REPLACED, 'Radio settings');
  return { ...image, bytes, warnings };
}

function writeAnalogChannel(
  record: Uint8Array,
  profile: ChannelModeProfileAnalog,
  label: string,
  warnings: ExportWarning[],
): void {
  record[0x37] = squelchByte(profile.squelch);
  writeBandwidth(record, profile.bandwidthKHz, label, warnings);
  writeTone(record, 0x20, profile.rxTone, 'RX', label, warnings);
  writeTone(record, 0x22, profile.txTone, 'TX', label, warnings);
}

function writeSharedChannelFields(
  record: Uint8Array,
  channel: KeptChannel,
  options: CpsExportOptions | undefined,
): void {
  const entity = channel.row.entity;
  if (resolveEffectiveForbidTransmit(entity, options?.channelBehaviourContext) === 'forbid') {
    record[0x33] |= 0x04;
  }
  const scan = resolveChannelScanInclusionForExport(entity, channel.row.scanInclusionOverride, {
    buildDefault: options?.defaultScanInclusion,
    formatDefault: 'scan',
  });
  if (scan === 'skip') record[0x33] |= 0x30;
  if (!entity.useLocation || entity.location == null) return;
  const lat = encodeCoordinate(entity.location.lat);
  const lon = encodeCoordinate(entity.location.lon);
  record[0x1a] = lat & 0xff;
  record[0x1c] = (lat >> 8) & 0xff;
  record[0x1d] = (lat >> 16) & 0xff;
  record[0x1e] = lon & 0xff;
  record[0x1f] = (lon >> 8) & 0xff;
  record[0x24] = (lon >> 16) & 0xff;
  record[0x26] |= 0x08;
}

/** 24-bit fixed coordinate: sign, whole degrees, then 1/10000 degree. */
function encodeCoordinate(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? 0x800000 : 0;
  const abs = Math.abs(value);
  const degrees = Math.min(255, Math.floor(abs));
  const fraction = Math.min(9999, Math.round((abs - degrees) * 10000));
  return sign | (degrees << 15) | fraction;
}

function writeDmrChannel(
  record: Uint8Array,
  profile: ChannelModeProfileDMR,
  label: string,
  entity: KeptChannel['row']['entity'],
  assembled: AssembledBuild,
  radio: NumericOwnDigitalId,
  contacts: ContactSlots,
  cloneIndex: TalkGroupTimeslotCloneIndex | null,
  warnings: ExportWarning[],
  options: CpsExportOptions | undefined,
): void {
  const color = profile.colourCode ?? 0;
  const storedColor = color >= 0 && color <= 15 ? color : 0;
  record[0x2c] = storedColor;
  if (color < 0 || color > 15) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" color code ${color} is outside 0-15 and was written as ${storedColor}.`,
      'Channel modes',
    );
  }
  if (profile.timeslot === 2) record[0x31] = 0x40;
  if (resolveDmrOperatingMode(entity) === 'dmo-simplex') record[0x26] |= 0x04;
  if (resolveEffectiveSendTalkerAlias(profile, options?.channelBehaviourContext) === 'on') {
    record[0x30] |= profile.timeslot === 2 ? 0x08 : 0x02;
  }
  const txSlot =
    profile.contactRef?.kind === 'talkGroup' && cloneIndex
      ? cloneIndex.resolveTxSlot(profile.timeslot)
      : undefined;
  const contactKeyUsed =
    profile.contactRef == null
      ? null
      : resolveContactIndexKey(profile.contactRef, cloneIndex, txSlot);
  const contact = contactKeyUsed == null ? 0 : (contacts.indexByKey.get(contactKeyUsed) ?? 0);
  if (profile.contactRef != null && contactKeyUsed != null && contact === 0) {
    // Contact 0 is "none": the radio then calls talk group 9. Never write it without saying so.
    const called = calledContactLabel(assembled, profile.contactRef);
    const why = contacts.droppedKeys.has(contactPoolRowKey('dmr', contactKeyUsed))
      ? `did not fit in the ${LIMITS.CONTACTS_MAX}-slot contact table`
      : 'is not in the contact table';
    pushGeneralWarning(
      warnings,
      `Channel "${label}" calls ${called}, which ${why}. The channel was written with no contact, so the radio calls talk group 9 on it.`,
      'Talk groups and slots',
    );
  }
  record[0x2e] = contact & 0xff;
  record[0x2f] = (contact >> 8) & 0xff;
  const rxList = rxListIndex(assembled, profile.rxGroupListId);
  record[0x2b] = rxList;
  writeOwnIdOverride(record, profile, assembled.ownDigitalIds ?? [], radio, label, warnings);
}

function calledContactLabel(assembled: AssembledBuild, ref: EntityRef): string {
  if (ref.kind === 'talkGroup') {
    const row = assembled.talkGroups.find((item) => item.entity.id === ref.id);
    return row ? `talk group "${row.wireName}"` : 'a talk group that is not in this build';
  }
  const row = assembled.digitalContacts.find((item) => item.entity.id === ref.id);
  return row ? `contact "${row.wireName}"` : 'a contact that is not in this build';
}

function writeOwnIdOverride(
  record: Uint8Array,
  profile: ChannelModeProfileDMR,
  ids: readonly OwnDigitalId[],
  radio: NumericOwnDigitalId,
  label: string,
  warnings: ExportWarning[],
): void {
  if (!profile.ownDigitalIdId || profile.ownDigitalIdId === radio.id) return;
  const other = ids.find((row) => row.id === profile.ownDigitalIdId);
  if (
    !other ||
    other.protocol !== 'dmr' ||
    !Number.isInteger(other.number) ||
    other.number < 0 ||
    other.number > PER_CHANNEL_DMR_ID_MAX
  ) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" points at an own ID that cannot be stored as a per-channel override.`,
      'Digital IDs and callsigns',
    );
    return;
  }
  record[0x26] |= 0x80;
  record[0x27] = (other.number >> 16) & 0xff;
  record[0x28] = (other.number >> 8) & 0xff;
  record[0x29] = other.number & 0xff;
}

function writeBandwidth(
  record: Uint8Array,
  bandwidthKHz: number | null,
  label: string,
  warnings: ExportWarning[],
): void {
  if (bandwidthKHz === 25) {
    record[0x33] |= 0x02;
    return;
  }
  if (bandwidthKHz != null && bandwidthKHz !== 12.5) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" bandwidth ${bandwidthKHz} kHz was written as 12.5 kHz.`,
      'Frequency and band limits',
    );
  }
}

function writeFrequency(
  record: Uint8Array,
  offset: number,
  hz: number | null,
  label: string,
  which: 'RX' | 'TX',
  warnings: ExportWarning[],
  bands: readonly RadioFoundryBand[],
): void {
  if (hz == null || !Number.isFinite(hz)) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" has no ${which} frequency; wrote 0 Hz.`,
      'Frequency and band limits',
    );
    return;
  }
  if (!isInRadioFoundryBand(hz, bands)) {
    const mhz = (hz / 1_000_000).toFixed(5);
    pushGeneralWarning(
      warnings,
      `Channel "${label}" ${which} frequency ${mhz} MHz is outside ${formatRadioFoundryBands(bands)}.`,
      'Frequency and band limits',
    );
  }
  const units = Math.round(hz / 10);
  if (units < 0 || units > 99_999_999) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" ${which} frequency does not fit in 8 BCD digits; wrote 0 Hz.`,
      'Frequency and band limits',
    );
    return;
  }
  const digits = units.toString(10).padStart(8, '0');
  const word = Number.parseInt(digits, 16);
  record[offset] = word & 0xff;
  record[offset + 1] = (word >> 8) & 0xff;
  record[offset + 2] = (word >> 16) & 0xff;
  record[offset + 3] = (word >>> 24) & 0xff;
}

/**
 * Open-firmware tone word. 0xFFFF is none. CTCSS is BCD tenths of Hz
 * (88.5 Hz is 0x0885). DCS sets bit 15, bit 14 when inverted, and stores the
 * octal digits as hex digits (D023N is 0x8023, D023I is 0xC023).
 */
function writeTone(
  record: Uint8Array,
  offset: number,
  tone: string,
  which: 'RX' | 'TX',
  label: string,
  warnings: ExportWarning[],
): void {
  const word = toneWord(tone);
  if (word == null) {
    pushGeneralWarning(
      warnings,
      `Channel "${label}" ${which} tone ${tone} cannot be stored and was written as none.`,
      'Tones and squelch',
    );
    record[offset] = 0xff;
    record[offset + 1] = 0xff;
    return;
  }
  record[offset] = word & 0xff;
  record[offset + 1] = (word >> 8) & 0xff;
}

function toneWord(tone: string): number | null {
  const text = tone.trim();
  if (!text || text === '—' || text.toLowerCase() === 'none') return 0xffff;
  const dcs = /^D(\d{1,3})([NPI]?)$/i.exec(text);
  if (dcs) {
    const digits = dcs[1]!.padStart(3, '0');
    if ([...digits].some((digit) => digit > '7')) return null;
    const inverted = dcs[2]?.toUpperCase() === 'I' || dcs[2]?.toUpperCase() === 'P';
    return Number.parseInt(digits, 16) | 0x8000 | (inverted ? 0x4000 : 0);
  }
  const hz = Number.parseFloat(text);
  if (!Number.isFinite(hz) || hz <= 0) return null;
  const tenths = Math.round(hz * 10);
  if (tenths < 300 || tenths > 3000) return null;
  const bcd = tenths.toString(10).padStart(4, '0');
  if (bcd.length > 4) return null;
  return Number.parseInt(bcd, 16);
}

function squelchByte(percent: number | null): number {
  if (percent == null || !Number.isFinite(percent)) return 0;
  const clamped = Math.min(100, Math.max(0, percent));
  return Math.round((clamped * SQUELCH_LEVEL_MAX) / 100);
}

/** Slots of the DMR contacts (group, private, all call): what a DMR channel or an RX list may point at. */
interface ContactSlots {
  indexByKey: Map<string, number>;
  /** Slots of the NXDN talk groups and contacts: what an NXDN channel may call. */
  nxdnIndexByKey: Map<string, number>;
  p25IndexByKey: Map<string, number>;
  /** Rows cut past the contact limit. */
  droppedKeys: ReadonlySet<string>;
}

interface CollectedContacts {
  slots: ContactSlots;
  cloneIndex: TalkGroupTimeslotCloneIndex | null;
  m17ContactCount: number;
}

function formatRadioFoundryContactTsByte(slot?: DMRTimeSlot): number {
  if (slot == null) return 0x01;
  return (slot - 1) << 1;
}

/** Group, private or all-call record (open-firmware-cps.md 7.3.5). */
function numericContactRecord(
  name: string,
  digitalId: number,
  callType: number,
  tsByte: number,
  warnings: ExportWarning[],
  entityId?: string,
): Uint8Array {
  const record = new Uint8Array(CONTACT_RECORD_SIZE).fill(0xff);
  writeAsciiField(record, 0, name, LIMITS.NAME_MAX, 'Contact', warnings, entityId);
  writeBcdBigEndian(record, 0x10, digitalId, 4);
  record[0x14] = callType;
  record[0x15] = 0;
  record[0x16] = 0;
  record[0x17] = tsByte;
  return record;
}

function writeContacts(
  image: Uint8Array,
  owned: Uint8Array,
  assembled: AssembledBuild,
  warnings: ExportWarning[],
  profileId: string,
): CollectedContacts {
  // A scan of this table still sees a slot whose first byte is not 0xFF.
  // Own every slot. Unused ones are the empty record the firmware writes
  // when it deletes a contact: 0xFF throughout.
  const tableBytes = LIMITS.CONTACTS_MAX * CONTACT_RECORD_SIZE;
  image.fill(0xff, CONTACT_BASE, CONTACT_BASE + tableBytes);
  markOwned(owned, CONTACT_BASE, tableBytes);
  const { rows, cloneIndex } = collectContacts(assembled, warnings, profileId);
  const pool = buildContactPool(rows, LIMITS.CONTACTS_MAX);
  const droppedSlots = pool.dropped.referenced + pool.dropped.unreferenced;
  if (droppedSlots > 0) {
    const inUse =
      pool.dropped.referenced > 0
        ? ` ${pool.dropped.referenced} of them are used by a channel or an RX list.`
        : ' None of them is used by a channel or an RX list.';
    pushGeneralWarning(
      warnings,
      `Dropped ${droppedSlots} contact(s) past the ${LIMITS.CONTACTS_MAX} contact limit.${inUse} ` +
        'Talk groups, their timeslot copies and contacts of every mode share this table.',
      'Talk groups and slots',
    );
  }
  pool.records.forEach((record, index) => {
    image.set(record, CONTACT_BASE + index * CONTACT_RECORD_SIZE);
  });
  if (pool.records.length > 0) {
    pushGeneralInfoWarning(warnings, describeContactPool(pool, LIMITS.CONTACTS_MAX), {
      type: 'contacts',
      used: pool.records.length,
      capacity: LIMITS.CONTACTS_MAX,
      byMode: pool.slotsByMode,
    });
  }
  // A channel or RX list must never point at an M17 slot: the radio reads that as "none".
  const indexByKey = new Map<string, number>();
  const nxdnIndexByKey = new Map<string, number>();
  const p25IndexByKey = new Map<string, number>();
  for (const row of rows) {
    const slot = pool.slotByKey.get(row.key);
    // Each mode has its own index: a contact with DMR and NXDN has a row in both, and a DMR
    // channel or RX list must not take the P25, NXDN or M17 record of the contact it names.
    if (slot != null && row.mode === 'dmr') indexByKey.set(contactPoolRowRefKey(row), slot);
    if (slot != null && row.mode === 'nxdn') nxdnIndexByKey.set(contactPoolRowRefKey(row), slot);
    if (slot != null && row.mode === 'p25') p25IndexByKey.set(contactPoolRowRefKey(row), slot);
  }
  return {
    slots: { indexByKey, nxdnIndexByKey, p25IndexByKey, droppedKeys: pool.droppedKeys },
    cloneIndex,
    m17ContactCount: pool.slotsByMode.m17,
  };
}

/** Type 0x86: the name, then the callsign's six address octets around the type byte. */
function m17ContactRecord(
  name: string,
  address: Uint8Array,
  warnings: ExportWarning[],
  entityId?: string,
): Uint8Array {
  const record = new Uint8Array(CONTACT_RECORD_SIZE).fill(0xff);
  writeAsciiField(record, 0, name, LIMITS.NAME_MAX, 'Contact', warnings, entityId);
  record.set(address, 0x10);
  return record;
}

/** Ids of the M17 contacts a channel picks as its destination. */
function referencedM17ContactIds(assembled: AssembledBuild): Set<string> {
  const ids = new Set<string>();
  for (const row of assembled.channels) {
    for (const profile of row.entity.modeProfiles) {
      if (profile.mode === 'm17' && profile.destinationRef?.kind === 'digitalContact') {
        ids.add(profile.destinationRef.id);
      }
    }
  }
  return ids;
}

/** One record per callsign: the radio lists contacts in slot order and shows the first. */
function collectM17Contacts(
  assembled: AssembledBuild,
  warnings: ExportWarning[],
): ContactPoolRow[] {
  const rows: ContactPoolRow[] = [];
  const referenced = referencedM17ContactIds(assembled);
  const byCallsign = new Map<string, string>();
  for (const row of assembled.digitalContacts) {
    if (!isM17Contact(row.entity)) continue;
    const callsign = normalizeM17ContactCallsign(row.entity.callsign);
    const address = callsign == null ? null : encodeM17ContactAddress(callsign);
    if (callsign == null || address == null) {
      pushGeneralWarning(
        warnings,
        `M17 contact "${row.wireName}" was dropped: "${row.entity.callsign}" is not an M17 callsign.`,
        'Contacts and directories',
      );
      continue;
    }
    const first = byCallsign.get(callsign);
    if (first != null) {
      pushGeneralWarning(
        warnings,
        `M17 contact "${row.wireName}" was dropped: "${first}" already has the callsign ${callsign}.`,
        'Contacts and directories',
      );
      continue;
    }
    byCallsign.set(callsign, row.wireName);
    rows.push({
      key: contactPoolRowKey('m17', contactKey({ kind: 'digitalContact', id: row.entity.id })),
      mode: 'm17',
      referenced: referenced.has(row.entity.id),
      record: m17ContactRecord(row.wireName, address, warnings, row.entity.id),
    });
  }
  return rows;
}

/** Keys of the DMR private contacts a channel calls or an RX list holds. */
function referencedDmrContactIds(assembled: AssembledBuild): Set<string> {
  const ids = new Set<string>();
  for (const row of assembled.channels) {
    for (const profile of row.entity.modeProfiles) {
      if (profile.mode === 'dmr' && profile.contactRef?.kind === 'digitalContact') {
        ids.add(profile.contactRef.id);
      }
    }
  }
  for (const list of assembled.rxGroupLists) {
    for (const member of list.entity.members) {
      if (member.ref.kind === 'digitalContact') ids.add(member.ref.id);
    }
  }
  return ids;
}

/**
 * Every row for the radio's one contact table. The pool orders them: rows a channel or RX list
 * uses first, DMR before the other modes.
 */
function collectContacts(
  assembled: AssembledBuild,
  warnings: ExportWarning[],
  profileId: string,
): { rows: ContactPoolRow[]; cloneIndex: TalkGroupTimeslotCloneIndex | null } {
  const useClones = profileHasTalkGroupTimeslotClones(profileId);
  let cloneIndex: TalkGroupTimeslotCloneIndex | null = null;
  const rows: ContactPoolRow[] = [];
  const talkGroupDemand = collectTalkGroupSlotDemand(assembled);

  for (const row of assembled.talkGroups) {
    if (isDmrDigitalEntity(row.entity) || numericPoolMode(row.entity.mode) != null) continue;
    pushGeneralWarning(
      warnings,
      `Talk group "${row.wireName}" was dropped: this codeplug has no ${modeDisplayName(row.entity.mode)} talk groups.`,
      'Talk groups and slots',
    );
  }

  if (useClones) {
    const baseNames = new Map(assembled.talkGroups.map((row) => [row.entity.id, row.wireName]));
    const reserved = new Set<string>();
    for (const row of assembled.talkGroups) reserved.add(row.wireName);
    for (const row of assembled.digitalContacts) reserved.add(row.wireName);
    cloneIndex = buildTalkGroupTimeslotCloneIndex(assembled, baseNames, {
      maxNameLength: LIMITS.NAME_MAX,
      reserved,
    });
    for (const clone of cloneIndex.clones) {
      const callType = clone.digitalId === ALL_CALL_DMR_ID ? 2 : 0;
      if (!fitsContactId(clone.digitalId)) {
        pushGeneralWarning(
          warnings,
          `Talk group "${clone.wireName}" ID ${clone.digitalId} was dropped.`,
          'Talk groups and slots',
        );
        continue;
      }
      rows.push({
        key: contactPoolRowKey('dmr', talkGroupCloneContactKey(clone.talkGroupId, clone.slot)),
        mode: 'dmr',
        referenced: talkGroupDemand.get(clone.talkGroupId)?.has(clone.slot) === true,
        record: numericContactRecord(
          clone.wireName,
          clone.digitalId,
          callType,
          formatRadioFoundryContactTsByte(clone.slot),
          warnings,
        ),
      });
    }
  } else {
    for (const row of assembled.talkGroups) {
      if (!isDmrDigitalEntity(row.entity)) continue;
      const callType = row.entity.digitalId === ALL_CALL_DMR_ID ? 2 : 0;
      if (!fitsContactId(row.entity.digitalId)) {
        pushGeneralWarning(
          warnings,
          `Talk group "${row.wireName}" ID ${row.entity.digitalId} was dropped.`,
          'Talk groups and slots',
        );
        continue;
      }
      rows.push({
        key: contactPoolRowKey('dmr', contactKey({ kind: 'talkGroup', id: row.entity.id })),
        mode: 'dmr',
        referenced: talkGroupDemand.has(row.entity.id),
        record: numericContactRecord(
          row.wireName,
          row.entity.digitalId,
          callType,
          0x01,
          warnings,
          row.entity.id,
        ),
      });
    }
  }

  const referencedContacts = referencedDmrContactIds(assembled);
  for (const row of assembled.digitalContacts) {
    // One row per mode the contact has: the DMR row here, the others in the collectors below.
    const modes = contactModes(row.entity);
    if (!modes.some((mode) => (CONTACT_POOL_MODES as readonly string[]).includes(mode))) {
      const names = modes.map(modeDisplayName).join(', ');
      pushGeneralWarning(
        warnings,
        `Contact "${row.wireName}" was dropped: this codeplug has no ${names} contacts.`,
        'Contacts and directories',
      );
      continue;
    }
    if (!contactHasMode(row.entity, 'dmr')) continue;
    const dmrId = contactIdForMode(row.entity, 'dmr');
    const callType = dmrId === ALL_CALL_DMR_ID ? 2 : 1;
    if (!fitsContactId(dmrId)) {
      pushGeneralWarning(
        warnings,
        `Contact "${row.wireName}" ID ${dmrId} was dropped.`,
        'Contacts and directories',
      );
      continue;
    }
    rows.push({
      key: contactPoolRowKey('dmr', contactKey({ kind: 'digitalContact', id: row.entity.id })),
      mode: 'dmr',
      referenced: referencedContacts.has(row.entity.id),
      record: numericContactRecord(row.wireName, dmrId, callType, 0x01, warnings, row.entity.id),
    });
  }
  rows.push(...collectP25AndNxdnContacts(assembled, warnings));
  rows.push(...collectM17Contacts(assembled, warnings));
  return { rows, cloneIndex };
}

/**
 * The build's contacts as contact records, in library order with DMR before the other modes, for a
 * Write that adds them to the radio's own list. No limit: the radio's free slots decide what fits.
 */
export function radioFoundryLibraryContactRecords(
  assembled: AssembledBuild,
  profileId: string,
  warnings: ExportWarning[],
): Uint8Array[] {
  const contactsOnly = { ...assembled, channels: [], talkGroups: [], rxGroupLists: [] };
  return collectContacts(contactsOnly, warnings, profileId).rows.map((row) => row.record);
}

/** The modes whose channels read a numeric contact as their talk target, besides DMR. */
function numericPoolMode(mode: string | null | undefined): 'nxdn' | 'p25' | null {
  return mode === 'nxdn' || mode === 'p25' ? mode : null;
}

/** ID ranges the radio accepts as a talk target (nxdn-codeplug.md 2, p25-codeplug.md 2). */
export const RADIOFOUNDRY_TALK_TARGET_RANGE = {
  nxdn: { label: 'NXDN', group: NXDN_ALL_CALL_ID, unit: NXDN_ID_MAX },
  p25: { label: 'P25', group: 0xffff, unit: 0xfffffe },
} as const;

function inRange(id: number, max: number): boolean {
  return Number.isInteger(id) && id >= 1 && id <= max;
}

/**
 * P25 and NXDN talk groups and contacts as ordinary group and private records: the radio's pool
 * has no mode, and a P25 or NXDN channel reads the record's number as its talk group or unit.
 * A talk group with ID 65535 is the group that calls everyone, still a group record. There are
 * no timeslot copies. A number outside the mode's range would read as group 1 on the radio, so
 * such a row is left out.
 */
function collectP25AndNxdnContacts(
  assembled: AssembledBuild,
  warnings: ExportWarning[],
): ContactPoolRow[] {
  const rows: ContactPoolRow[] = [];
  // What a written NXDN or P25 channel calls goes first, with the rows DMR channels use.
  const called = new Set<string>();
  for (const row of assembled.channels) {
    for (const profile of row.entity.modeProfiles) {
      if ((profile.mode === 'nxdn' || profile.mode === 'p25') && profile.contactRef)
        called.add(`${profile.mode}:${contactKey(profile.contactRef)}`);
    }
  }
  const isCalled = (mode: 'nxdn' | 'p25', key: string) => called.has(`${mode}:${key}`);
  for (const row of assembled.talkGroups) {
    const mode = numericPoolMode(row.entity.mode);
    if (mode == null) continue;
    const range = RADIOFOUNDRY_TALK_TARGET_RANGE[mode];
    if (!inRange(row.entity.digitalId, range.group)) {
      pushGeneralWarning(
        warnings,
        `${range.label} talk group "${row.wireName}" was dropped: ID ${row.entity.digitalId} is outside 1-${range.group}.`,
        'Talk groups and slots',
      );
      continue;
    }
    const key = contactKey({ kind: 'talkGroup', id: row.entity.id });
    rows.push({
      key: contactPoolRowKey(mode, key),
      mode,
      referenced: isCalled(mode, key),
      record: numericContactRecord(
        row.wireName,
        row.entity.digitalId,
        0,
        0x01,
        warnings,
        row.entity.id,
      ),
    });
  }
  for (const row of assembled.digitalContacts) {
    // A contact with both modes gives a row for each, with that mode's own unit ID.
    for (const mode of ['nxdn', 'p25'] as const) {
      if (!contactHasMode(row.entity, mode)) continue;
      const unitId = contactIdForMode(row.entity, mode);
      const range = RADIOFOUNDRY_TALK_TARGET_RANGE[mode];
      if (!inRange(unitId, range.unit)) {
        pushGeneralWarning(
          warnings,
          `${range.label} contact "${row.wireName}" was dropped: ID ${unitId} is outside 1-${range.unit}.`,
          'Contacts and directories',
        );
        continue;
      }
      const key = contactKey({ kind: 'digitalContact', id: row.entity.id });
      rows.push({
        key: contactPoolRowKey(mode, key),
        mode,
        referenced: isCalled(mode, key),
        record: numericContactRecord(row.wireName, unitId, 1, 0x01, warnings, row.entity.id),
      });
    }
  }
  return rows;
}

function fitsContactId(id: number): boolean {
  return Number.isInteger(id) && id >= 0 && id <= ALL_CALL_DMR_ID;
}

function writeRxLists(
  image: Uint8Array,
  owned: Uint8Array,
  assembled: AssembledBuild,
  contactIndexByKey: Map<string, number>,
  cloneIndex: TalkGroupTimeslotCloneIndex | null,
  warnings: ExportWarning[],
): void {
  image.fill(0, RX_LIST_LENGTH, RX_LIST_LENGTH + RX_LIST_LENGTH_SIZE);
  markOwned(owned, RX_LIST_LENGTH, RX_LIST_LENGTH_SIZE);
  // Length 0 (or 0xFF) is unused. The firmware returns before it reads the
  // list record in that case, and deleting a list writes only this byte.
  // The record itself stays unowned.
  const lists = assembled.rxGroupLists.slice(0, LIMITS.RX_GROUPS_MAX);
  if (assembled.rxGroupLists.length > LIMITS.RX_GROUPS_MAX) {
    const dropped = assembled.rxGroupLists.length - LIMITS.RX_GROUPS_MAX;
    pushGeneralWarning(
      warnings,
      `Dropped ${dropped} RX list(s) past the ${LIMITS.RX_GROUPS_MAX} RX list limit.`,
      'RX groups',
    );
  }
  lists.forEach((row, index) => {
    const members: number[] = [];
    let skipped = 0;
    let sawTimeslot = false;
    for (const member of row.entity.members) {
      if (!cloneIndex && member.timeSlotOverride != null) sawTimeslot = true;
      const rxSlot =
        member.ref.kind === 'talkGroup' && cloneIndex
          ? cloneIndex.resolveRxMemberSlot(member.timeSlotOverride)
          : undefined;
      const key = resolveContactIndexKey(member.ref, cloneIndex, rxSlot);
      const contact = contactIndexByKey.get(key);
      if (contact == null) {
        skipped += 1;
        continue;
      }
      members.push(contact);
    }
    if (skipped > 0) {
      pushGeneralWarning(
        warnings,
        `RX list "${row.wireName}" skipped ${skipped} member(s) that are not in the contact table.`,
        'RX groups',
      );
    }
    if (sawTimeslot) {
      pushGeneralWarning(
        warnings,
        `RX list "${row.wireName}" member timeslot overrides were not written.`,
        'RX groups',
      );
    }
    if (members.length > LIMITS.RX_GROUP_MEMBERS_MAX) {
      pushGeneralWarning(
        warnings,
        `RX list "${row.wireName}" was shortened from ${members.length} to ${LIMITS.RX_GROUP_MEMBERS_MAX} members.`,
        'RX groups',
      );
      members.length = LIMITS.RX_GROUP_MEMBERS_MAX;
    }
    image[RX_LIST_LENGTH + index] = members.length === 0 ? 0 : members.length + 1;
    if (members.length === 0) return;
    const offset = RX_LIST_BASE + index * RX_LIST_RECORD_SIZE;
    markOwned(owned, offset, RX_LIST_RECORD_SIZE);
    const record = image.subarray(offset, offset + RX_LIST_RECORD_SIZE);
    record.fill(0);
    writeAsciiField(record, 0, row.wireName, LIMITS.NAME_MAX, 'RX list', warnings);
    members.forEach((contact, memberIndex) => {
      const at = 16 + memberIndex * 2;
      record[at] = contact & 0xff;
      record[at + 1] = (contact >> 8) & 0xff;
    });
  });
}

function writeZones(
  image: Uint8Array,
  owned: Uint8Array,
  assembled: AssembledBuild,
  channelNumbers: Map<string, number[]>,
  warnings: ExportWarning[],
): void {
  // Bitmap and every record, including unused slots. An unused slot is the
  // zeroed empty record. The firmware counts zones from the bitmap.
  const zoneBytes = ZONE_BITMAP_SIZE + LIMITS.ZONE_MAX * ZONE_RECORD_SIZE;
  image.fill(0, ZONE_BITMAP, ZONE_BITMAP + zoneBytes);
  markOwned(owned, ZONE_BITMAP, zoneBytes);

  const zones = assembled.zones.slice(0, LIMITS.ZONE_MAX);
  if (assembled.zones.length > LIMITS.ZONE_MAX) {
    const dropped = assembled.zones.length - LIMITS.ZONE_MAX;
    pushGeneralWarning(
      warnings,
      `Dropped ${dropped} zone(s) past the ${LIMITS.ZONE_MAX} zone limit.`,
      'Zone membership',
    );
  }
  zones.forEach((zone, index) => {
    writeZone(image, zone, index, channelNumbers, warnings);
  });
}

function writeZone(
  image: Uint8Array,
  zone: AssembledZone,
  index: number,
  channelNumbers: Map<string, number[]>,
  warnings: ExportWarning[],
): void {
  image[ZONE_BITMAP + (index >> 3)]! |= 1 << (index & 7);
  const offset = ZONE_BITMAP + ZONE_BITMAP_SIZE + index * ZONE_RECORD_SIZE;
  const record = image.subarray(offset, offset + ZONE_RECORD_SIZE);
  writeAsciiField(record, 0, zone.wireName, LIMITS.NAME_MAX, 'Zone', warnings);
  const members: number[] = [];
  let skipped = 0;
  for (const channelId of zone.memberChannelIds) {
    const copies = channelNumbers.get(channelId);
    if (copies == null || copies.length === 0) {
      skipped += 1;
      continue;
    }
    for (const number of copies) members.push(number);
  }
  if (skipped > 0) {
    pushGeneralWarning(
      warnings,
      `Zone "${zone.wireName}" skipped ${skipped} channel(s) that were not written.`,
      'Zone membership',
    );
  }
  if (members.length > LIMITS.ZONE_MEMBERS_MAX) {
    pushGeneralWarning(
      warnings,
      `Zone "${zone.wireName}" was shortened from ${members.length} to ${LIMITS.ZONE_MEMBERS_MAX} channels.`,
      'Zone membership',
    );
    members.length = LIMITS.ZONE_MEMBERS_MAX;
  }
  members.forEach((number, memberIndex) => {
    const at = 16 + memberIndex * 2;
    record[at] = number & 0xff;
    record[at + 1] = (number >> 8) & 0xff;
  });
}

function warnScanLists(assembled: AssembledBuild, warnings: ExportWarning[]): void {
  for (const list of assembled.scanLists) {
    pushGeneralWarning(
      warnings,
      `Scan list "${list.wireName}" was dropped. This codeplug has no scan-list slot.`,
      'Scan lists',
    );
  }
}

function rxListIndex(assembled: AssembledBuild, id: string | null): number {
  if (!id) return 0;
  const index = assembled.rxGroupLists.findIndex((row) => row.entity.id === id);
  if (index < 0 || index >= LIMITS.RX_GROUPS_MAX) return 0;
  return index + 1;
}

function contactKey(ref: EntityRef): string {
  return `${ref.kind}:${ref.id}`;
}

function talkGroupCloneContactKey(talkGroupId: string, slot: DMRTimeSlot): string {
  return `talkGroup:${talkGroupId}:${slot}`;
}

function resolveContactIndexKey(
  ref: EntityRef,
  cloneIndex: TalkGroupTimeslotCloneIndex | null,
  slot: DMRTimeSlot | undefined,
): string {
  if (ref.kind === 'talkGroup' && cloneIndex && slot != null) {
    return talkGroupCloneContactKey(ref.id, slot);
  }
  return contactKey(ref);
}

function zeroChannelBitmaps(image: Uint8Array, owned: Uint8Array): void {
  // A channel record is empty when its in-use bit is clear. Own the bitmaps
  // and leave unused record bodies alone.
  const banks = LIMITS.CHANNEL_MAX / CHANNELS_PER_BANK;
  for (let bank = 0; bank < banks; bank++) {
    const slot = channelSlotAddress(bank * CHANNELS_PER_BANK + 1);
    image.fill(0, slot.bitmap, slot.bitmap + 16);
    markOwned(owned, slot.bitmap, 16);
  }
}

function markInUse(image: Uint8Array, number: number): void {
  const slot = channelSlotAddress(number);
  const at = slot.bitmap + (slot.bitIndex >> 3);
  image[at] = (image[at] ?? 0) | (1 << (slot.bitIndex & 7));
}

function writeBcdBigEndian(
  target: Uint8Array,
  offset: number,
  value: number,
  byteLength: number,
): void {
  const digits = value.toString(10).padStart(byteLength * 2, '0');
  for (let i = 0; i < byteLength; i++) {
    const hi = digits.charCodeAt(i * 2) - 48;
    const lo = digits.charCodeAt(i * 2 + 1) - 48;
    target[offset + i] = (hi << 4) | lo;
  }
}

/** Magic 0x4153, little endian, at the end of a record the firmware will accept. */
const APRS_MAGIC_LO = 0x53;
const APRS_MAGIC_HI = 0x41;
const APRS_PATH_CALL_LEN = 6;
/** Used when the library name is empty. A first byte of 0x00 or 0xFF is an empty record. */
const APRS_EMPTY_NAME = 'APRS';

function writeAprs(
  image: Uint8Array,
  owned: Uint8Array,
  assembled: AssembledBuild,
  warnings: ExportWarning[],
): void {
  const span = APRS_RECORD_COUNT * APRS_RECORD_SIZE;
  image.fill(0xff, APRS_BASE, APRS_BASE + span);
  markOwned(owned, APRS_BASE, span);
  const config = assembled.aprsConfiguration;
  if (config == null) return;

  const record = image.subarray(APRS_BASE, APRS_BASE + APRS_RECORD_SIZE);
  record.fill(0);
  writeAsciiField(
    record,
    0,
    aprsRecordName(config.name, warnings),
    APRS_NAME_LEN,
    'APRS configuration',
    warnings,
  );
  // File defaults: zero sender, symbol, coordinates and frequency. Zero frequency
  // leaves tuning alone. Cable Write merges the sender from the connected radio
  // and projects the DMR destination separately into its settings area.
  writeAprsPath(record);
  writeAsciiField(
    record,
    APRS_COMMENT_OFFSET,
    config.comment,
    APRS_COMMENT_LEN,
    'APRS comment',
    warnings,
  );
  record[APRS_MAGIC_OFFSET] = APRS_MAGIC_LO;
  record[APRS_MAGIC_OFFSET + 1] = APRS_MAGIC_HI;
}

function aprsRecordName(name: string, warnings: ExportWarning[]): string {
  const sanitised = sanitiseAsciiWireString(name);
  if (sanitised.length > 0) return name;
  if (name.length > 0) {
    pushGeneralWarning(
      warnings,
      `APRS configuration "${name}" had characters this codeplug cannot store and was written as "${APRS_EMPTY_NAME}".`,
      'APRS settings',
    );
  }
  return APRS_EMPTY_NAME;
}

function writeAprsPath(record: Uint8Array): void {
  // The library has no digipeater path. A blank path would be read as None
  // and would replace the path the radio is already using. Path 1 is the
  // callsign X, which is not one of the five paths this firmware applies, so
  // the radio keeps its current path. Path 2 is empty.
  const path1 = APRS_PATH1_OFFSET;
  record.fill(0x20, path1, path1 + APRS_PATH_CALL_LEN);
  record[path1] = 'X'.charCodeAt(0);
  record[path1 + APRS_PATH_CALL_LEN] = 0;
  const path2 = path1 + APRS_PATH_CALL_LEN + 1;
  record.fill(0x20, path2, path2 + APRS_PATH_CALL_LEN);
  record[path2 + APRS_PATH_CALL_LEN] = 0;
}

function writeAsciiField(
  target: Uint8Array,
  offset: number,
  source: string,
  maxLen: number,
  entityKind: string,
  warnings: ExportWarning[],
  entityId?: string,
): void {
  const field = target.subarray(offset, offset + maxLen);
  field.fill(0xff);
  const sanitised = sanitiseAsciiWireString(source);
  if (sanitised !== source) {
    pushGeneralWarning(
      warnings,
      `${entityKind} "${source}" had characters this codeplug cannot store and was written as "${sanitised}".`,
      'Names and descriptions',
    );
  }
  let text = sanitised;
  if (text.length > maxLen) {
    const exported = text.slice(0, maxLen);
    warnings.push({
      kind: 'wire_name',
      // A plain cut to fit the radio is a note, not a problem: it must not stop Review.
      severity: 'info',
      remediation: 'shortened',
      entityKind,
      original: text,
      exported,
      limit: maxLen,
      ...(entityId != null ? { entityId } : {}),
    });
    text = exported;
  }
  for (let i = 0; i < text.length; i++) field[i] = text.charCodeAt(i);
}
