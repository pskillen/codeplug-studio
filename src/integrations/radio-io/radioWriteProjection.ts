import type { RadioSettings as KtWp12Mm9pdySettings } from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
/**
 * Radio-boundary Write projection — modelled regions for clone-image encode.
 * App builds this from assemble + m×n expand; radio modules encode only.
 * No library UUIDs on organisation rows (channel numbers / radio indices only).
 */

import type { RadioChannelDto } from './radioChannelDto.ts';
import type { ChannelDistanceUnit, IdDatabaseFields } from '@core/models/radioBuild.ts';
import type { ChannelLocationWriteCounts } from '@core/radio-targets/channelLocationNotes.ts';
import type { AtD890ResolvedScanListTiming } from '@core/radios/anytone/at-d890uv/scanListWireDefaults.ts';
import type {
  AtD890SettingsOverride,
  AtD890SettingsTarget,
} from './radios/at-d890uv/settingsFields.ts';
import type { Rt95SettingsOverride } from './radios/rt95/settingsFields.ts';

/** Zone membership as radio channel numbers (1-based). */
export interface RadioZoneDto {
  wireName: string;
  /** Ordered 1-based channel numbers (max 64 on DM-32UV). */
  channelNumbers: readonly number[];
  /**
   * Zone scan set targets only (`BuildCapabilityTrait.ZoneScanSet`): the zone's channel numbers
   * that are set to Scan in this zone, a subset of {@link channelNumbers} in the same order.
   * Absent on every other target. Resolved in core (`resolveZoneScanSets`); writers encode it as is.
   */
  scanChannelNumbers?: readonly number[];
}

/** AT-D890UV AM airband channel (parallel bank — freq + name only). */
export interface RadioAmAirChannelDto {
  /** 1-based AmAir slot (CSV `No.`); wire occupancy is 0-based. */
  slotIndex: number;
  wireName: string;
  rxHz: number;
}

/** AT-D890UV AM airband zone (max 32 members; A-channel = member-list index). */
export interface RadioAmZoneDto {
  wireName: string;
  /** Ordered 1-based AmAir channel numbers. */
  channelNumbers: readonly number[];
  /** Index into `channelNumbers` for the zone A-channel (default 0). */
  aChannelMemberIndex?: number;
  /** Member-list positions included in scan; omit to scan all members. */
  scanMemberIndices?: readonly number[];
}

/** Scan list membership as radio channel numbers (1-based). */
export interface RadioScanListDto {
  wireName: string;
  /** Named members only (max 15 on DM-32UV); implicit current-channel is radio-side. */
  channelNumbers: readonly number[];
  /**
   * 1-based number of the list's own "… Scan" channel, or omit when it has none. It marks that channel; no
   * radio is told to transmit on it. On the DM-32UV, PTT in a scan goes out on the channel last heard.
   */
  designatedTxChannel?: number;
  /** 1-based scan list id for channel-record FK (1..32). */
  listIndex: number;
}

/** Talk group / quick-contact entry for metadata 0x44. */
export interface RadioTalkGroupDto {
  /** 1-based radio index. */
  index: number;
  wireName: string;
  digitalId: number;
  /**
   * NeonPlug byte 0x03 private / 0x04 group / 0x05 all. DM-32 writes group.
   * AT-D890 writes group for talk groups and private for library contacts.
   */
  callType: number;
  /** OpenGD77 contact-bank clone: Force TS1 / TS2 (`0x17` on wire). */
  timeSlotOverride?: 1 | 2;
  /** AT-D890 private entries: optional contact fields (same names as `RadioDigitalContactDto`). */
  callsign?: string;
  city?: string;
  province?: string;
  country?: string;
  remark?: string;
}

/** RX group list for metadata 0x0F. */
export interface RadioRxGroupDto {
  /** 1-based radio index. */
  index: number;
  wireName: string;
  /**
   * RX member payload (up to 32).
   * - `radio-io-dm32uv`: DMR IDs (24-bit LE on wire).
   * - `radio-io-at-d890uv`: 0-based talkgroup bank slot indices (u32 LE on wire).
   * - `radio-io-opengd77-*`: 1-based DMR contact bank indices with `membersAreContactSlots`.
   */
  memberDigitalIds: readonly number[];
  /** OpenGD77: `memberDigitalIds` holds contact bank indices. Otherwise they are DMR IDs to look up. */
  membersAreContactSlots?: boolean;
  /**
   * Parallel to `memberDigitalIds` on the MM9PDY targets.
   * AT-D890UV: `1` / `2` write `0x01` / `0x02` at RX-group stride `+0x120 + index`;
   * omitted entries stay `0xFF`.
   * DM-32UV: 2 bits per member position in the RX-group page tail store.
   * Stock encode ignores this field.
   */
  memberTimeSlotOverrides?: readonly (1 | 2 | undefined)[];
}

/**
 * One entry of the radio's NXDN talk-group / contact list (MM9PDY AT-D890UV). The list slot is
 * the entry's position in {@link RadioNxdnListsDto.entries}; talk groups (`group`) come first,
 * then contacts (`individual`).
 */
export interface RadioNxdnListEntryDto {
  wireName: string;
  /** 1-65519, or 65535 (all-call) on a `group` entry. */
  nxdnId: number;
  kind: 'group' | 'individual';
  callsign?: string;
  city?: string;
  state?: string;
  country?: string;
}

/** One NXDN RX group list. The list slot is its position in {@link RadioNxdnListsDto.rxGroups}. */
export interface RadioNxdnRxGroupDto {
  wireName: string;
  /** 0-based NXDN list slots (positions in {@link RadioNxdnListsDto.entries}), at most 64. */
  memberSlots: readonly number[];
}

/** The NXDN lists a Write stores (MM9PDY AT-D890UV, radio reports NXDN enabled). */
export interface RadioNxdnListsDto {
  entries: readonly RadioNxdnListEntryDto[];
  rxGroups: readonly RadioNxdnRxGroupDto[];
}

/** Digital address-book contact (V-frame 0x0F). */
export interface RadioDigitalContactDto {
  wireName: string;
  digitalId: number;
  callsign: string;
  city: string;
  province: string;
  country: string;
  remark: string;
}

/** Operator DMR radio ID in metadata 0x67 bank. */
export interface RadioRadioIdDto {
  /** 0-based bank index (channel byte 0x2B). */
  index: number;
  dmrId: number;
  /** Up to 11 characters + null on wire. */
  name: string;
  /**
   * True when `name` is only a stand-in because the Digital ID has no name (for example "ID 2351234").
   * The AT-D890UV master record keeps the name the radio already has in that case.
   */
  unnamed?: boolean;
}

/** APRS / GPS position slice on settings block (offsets 0x301–0x334). */
export interface RadioAprsDigitalSlotDto {
  /** LE u16 wire: 0-based MR memory index (CPS channel `No.` minus 1), or a sentinel (e.g. `0x0fa2` Current). */
  reportChannelWire: number;
  targetDmrId: number | null;
  callType: 0 | 1;
  timeslot: 0 | 1 | 2;
}

export interface RadioAprsFixCoordinateDto {
  degrees: number;
  minInt: number;
  minMark: number;
  hemisphere: 0 | 1;
}

/** APRS / GPS position slice on settings block (offsets 0x301–0x334). */
export interface RadioAprsDto {
  /** DM-32 report channel numbers 1–8 (0 = current). */
  reportChannelNumbers?: readonly number[];
  scheduledSendTime?: number;
  manualBeacon?: boolean;
  latitude?: string;
  latitudeHemisphere?: 'N' | 'S';
  longitude?: string;
  longitudeHemisphere?: 'E' | 'W';
  repeaterActiveDelay?: number;
  callType?: number;
  uploadDmrId?: number;
  /** AT-D890UV global APRS block — up to 8 digital report slots. */
  digitalSlots?: readonly RadioAprsDigitalSlotDto[];
  manualTxIntervalSec?: number | null;
  autoTxIntervalSec?: number | null;
  fixedLocationBeacon?: 0 | 1;
  fixedLatitude?: RadioAprsFixCoordinateDto;
  fixedLongitude?: RadioAprsFixCoordinateDto;
}

/**
 * Optional organisation / settings regions merged after (or with) channels.
 * UV-5R Mini ignores this; DM-32UV encodes replaced regions.
 */
export interface RadioWriteOrganisation {
  /**
   * Write only the radio's separate contact store: the ID / callsign lookup database, or the
   * DM-32UV address book. The channels and every other field here then only describe the build: an
   * encoder must leave all of them as the radio holds them.
   */
  contactStoreOnly?: boolean;
  /**
   * What happens to the contact list a radio keeps with its channels. Absent: the lists here
   * replace it. `fit`: the radio keeps its own contacts, the talk groups and contacts here (only
   * those a channel or RX list calls) are placed around them, and channels and RX lists follow.
   * `merge`: `digitalContacts` are added to the radio's list or update it, and nothing else of the
   * codeplug is sent; every other field then only describes the build.
   */
  contactTable?: 'fit' | 'merge';
  /**
   * `fit`: all the library's contacts, in library order, to compare with those the radio keeps.
   * They are not sent; `digitalContacts` holds the ones that are.
   */
  libraryContacts?: readonly RadioDigitalContactDto[];
  /**
   * AT-D890UV `merge`: the library's contacts for the radio's Contacts list, in library order.
   * `digitalContacts` is that radio's ID database.
   */
  contactListAdditions?: readonly RadioDigitalContactDto[];
  zones?: readonly RadioZoneDto[];
  scanLists?: readonly RadioScanListDto[];
  talkGroups?: readonly RadioTalkGroupDto[];
  rxGroups?: readonly RadioRxGroupDto[];
  digitalContacts?: readonly RadioDigitalContactDto[];
  /**
   * AT-D890UV: which fields the ID database Write includes. Unset means `essentials`. The
   * contacts above always carry every field; only the radio-io encoder drops the others.
   */
  idDatabaseFields?: IdDatabaseFields;
  /** Operator DMR radio IDs (metadata 0x67) — DM-32UV Web Serial Write. */
  radioIds?: readonly RadioRadioIdDto[];
  aprs?: RadioAprsDto | null;
  /**
   * AT-D890UV AM airband channels. Omit to leave the radio AmAir bank unchanged.
   * When present, `amZones` must also be present (zones ship with channels).
   */
  amAirChannels?: readonly RadioAmAirChannelDto[];
  /**
   * AT-D890UV AM airband zones. Omit (with `amAirChannels`) to retain radio state.
   */
  amZones?: readonly RadioAmZoneDto[];
  /**
   * AT-D890UV scan-list timing deciseconds for all lists when build exportSettings override ([#1069](https://github.com/pskillen/codeplug-studio/issues/1069)).
   */
  /**
   * AT-D890UV scan-list timing deciseconds for all lists when build exportSettings override ([#1069](https://github.com/pskillen/codeplug-studio/issues/1069)).
   */
  atD890ScanListTiming?: AtD890ResolvedScanListTiming['deciseconds'];
  /**
   * MM9PDY only (AT-D890UV, DM-32UV). When true, RX-group encode writes
   * {@link RadioRxGroupDto.memberTimeSlotOverrides}: into the stride tail on the
   * AT-D890UV, into the page-tail store (marker, slots, check bytes) on the DM-32UV.
   * Stock writes leave that tail `0xFF`.
   */
  writeRxGroupTimeSlotOverrides?: boolean;
  /**
   * DM-32UV MM9PDY only. When true, encode and upload set P1 short and P2 short to 20 (TG Prev)
   * and 21 (TG Next). The AT-D890UV ignores it since #1393: its step keys are ordinary settings
   * overrides (`mm9pdyStepKeyOverrides()`), set by the Review nudge. Stock writes leave those
   * bytes as read.
   */
  assignMm9pdyStepKeys?: boolean;
  /** RT95 MM9PDY only: set this P-key to DIR (zone selector) on the write image. */
  rt95ZoneKey?: { group: 1 | 2; key: 1 | 2 | 3 | 4 | 5 | 6 };
  /**
   * AT-D890UV radio settings overrides for this Write (session state, supplied by the app; never
   * stored in the build). Each is applied as a field patch onto the fresh settings-unit read.
   * Omit for a Write that leaves every setting as the radio holds it.
   */
  atD890SettingsOverrides?: readonly AtD890SettingsOverride[];
  /**
   * RT95 radio settings overrides for this Write (session state). Applied as field patches onto a
   * fresh read of each touched 16-byte block inside {@link Rt95Protocol.upload}.
   */
  rt95SettingsOverrides?: readonly Rt95SettingsOverride[];
  /**
   * KT-WP12 MM9PDY: the build's own radio settings (session state). All of them replace the radio's in the load. Omit
   * for a load that keeps what the radio has.
   */
  ktWp12Mm9pdySettings?: KtWp12Mm9pdySettings;
  /** AT-D890UV firmware target, selects which settings fields exist. Unset → `'stock'`. */
  atD890SettingsTarget?: AtD890SettingsTarget;
  /**
   * MM9PDY AT-D890UV only; set by the Write session when the radio reports NXDN enabled. Write
   * `+0x154` (Reset Digital Protocol) = 0 (Off), so the radio-menu protocol choice survives every
   * boot. Unset: the byte stays as read.
   */
  atD890ResetDigitalProtocolOff?: boolean;
  /**
   * MM9PDY AT-D890UV only; set when the radio reports NXDN enabled and the build has NXDN talk
   * groups, contacts or RX lists. Present replaces the radio's NXDN list and NXDN RX group lists;
   * unset leaves them as the radio holds them.
   */
  nxdnLists?: RadioNxdnListsDto;
  /**
   * MM9PDY AT-D890UV only; set when the radio reports NXDN enabled and the library has a default
   * NXDN Digital ID. Write sets the radio's one NXDN ID (`OwnId`) to it and leaves every other NXDN
   * setting as read. Unset: the radio's NXDN ID stays as it is.
   */
  nxdnOwnId?: number;
  /** What the Review shows for {@link nxdnOwnId}: "Base (1234)". Display only. */
  nxdnOwnIdLabel?: string;
  /**
   * MM9PDY only (AT-D890UV, DM-32UV). When true, Write stores the channel location table
   * from {@link RadioChannelDto.location} on channels with `useLocation`: the dedicated
   * erase-unit pair on the AT-D890UV, twelve tag pages on the DM-32UV. Stock writes never
   * touch those regions.
   */
  writeChannelLocationTable?: boolean;
  /**
   * RT95 MM9PDY only. When true, Write also stores the MMD1 table (zones from {@link zones},
   * descriptions from {@link RadioChannelDto.description}) at EEPROM 0x4000-0x5FFF. Stock RT95 never sets it.
   */
  writeRt95ModData?: boolean;
  /**
   * UV-5R Mini MM9PDY only. When true, Write also stores the MMZ1 zone table (from {@link zones}) in the
   * radio's external flash. Stock UV-5R Mini never sets it.
   */
  writeUv5rMiniZones?: boolean;
  /** Unit written into the channel location table header. Unset → `'km'`. */
  channelDistanceUnit?: ChannelDistanceUnit;
  /**
   * OpenGD77 User Database (call-sign DB) rows. Omit to leave FLASH 0x50000 / 0xd8000
   * unchanged. Present (including empty) replaces the lookup store; not the 1024 contact bank.
   */
  userDatabaseContacts?: readonly RadioDigitalContactDto[];
}

/**
 * Full Write projection from assemble → radio encode.
 * `numbersBySourceChannelId` is app-side only (UUID → numbers); not passed to codecs.
 */
export interface RadioWriteProjection {
  channels: readonly RadioChannelDto[];
  organisation: RadioWriteOrganisation;
  /** Library channel UUID → expanded 1-based radio channel numbers. */
  numbersBySourceChannelId: ReadonlyMap<string, readonly number[]>;
  warnings: ExportWarning[];
  /**
   * MM9PDY AT-D890UV / DM-32UV: per-slot channel position outcome (written / skipped).
   * Stock targets: `locatedChannels` only (build channels with a usable position).
   */
  channelLocations?: {
    counts?: ChannelLocationWriteCounts;
    locatedChannels: number;
  };
}
