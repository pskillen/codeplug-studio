import type { PersistableRow } from './revision.ts';
import type {
  AnalogChannelMode,
  ChannelMode,
  ChannelTone,
  DigitalChannelMode,
  DMRTimeSlot,
  DmrOperatingMode,
  EntityRef,
  GeoPoint,
  SsbSideband,
} from './libraryTypes.ts';
import type {
  AnalogSquelchModeOverride,
  ChannelBehaviourDefaults,
  ForbidTransmitOverride,
  SendTalkerAliasOverride,
  TxPermitOverride,
} from './channelBehaviourDefaults.ts';
import type {
  IncludeInZoneDerivedScanListOverride,
  ZoneBehaviourDefaults,
} from './zoneBehaviourDefaults.ts';
import type { ChannelAprsBinding } from './aprs.ts';
import type { Satellite } from './satellite.ts';

export type {
  ChannelMode,
  ChannelTone,
  EntityRef,
  GeoPoint,
  DMRTimeSlot,
  DmrOperatingMode,
  EntityRefKind,
  AnalogChannelMode,
  DigitalChannelMode,
  SsbSideband,
} from './libraryTypes.ts';

export type { ChannelExportNameMode } from '@core/domain/channelNaming.ts';

/** Per-channel scan participation at export — resolved against build + format defaults when `default`. */
export type ScanInclusion = 'default' | 'skip' | 'alwaysScan';

export interface ChannelModeProfileAnalog {
  mode: AnalogChannelMode;
  squelch: number | null;
  rxTone: ChannelTone;
  txTone: ChannelTone;
  bandwidthKHz: number | null;
  /** USB vs LSB when `mode === 'ssb'`; defaults to `usb` when omitted. */
  ssbSideband?: SsbSideband;
  /** Carrier vs tone squelch — `default` defers to library + build cascade. */
  analogSquelchMode?: AnalogSquelchModeOverride;
}

export interface ChannelModeProfileDMR {
  mode: 'dmr';
  /** When unset/null, export infers from RX/TX geometry (simplex vs repeater). */
  dmrMode?: DmrOperatingMode | null;
  colourCode: number | null;
  timeslot: DMRTimeSlot | null;
  /** `OwnDigitalId` row id this channel sends; `null` = the DMR default. */
  ownDigitalIdId: string | null;
  contactRef: EntityRef | null;
  rxGroupListId: string | null;
  /** Send talker alias — `default` defers to library + build cascade. */
  sendTalkerAlias?: SendTalkerAliasOverride;
}

export interface ChannelModeProfileDstar {
  mode: 'dstar';
  urCall: string;
  rpt1Call: string;
  rpt2Call: string;
}

/** YSF PTT voice: DN sends voice with data, VW sends wide-band voice only. */
export type YsfVoiceMode = 'dn' | 'vw';

export interface ChannelModeProfileYsf {
  mode: 'ysf';
  /** The DG-ID this channel sends, 0–99. `null` = not set (0). */
  dgId: number | null;
  /** The DG-ID it hears, 0–99. 0, `null` or absent = every DG-ID. */
  rxDgId?: number | null;
  /** PTT voice. `null` or absent = DN. */
  voiceMode?: YsfVoiceMode | null;
  wiresDtmfId: string;
}

/** NXDN data rate. `null` / absent leaves the rate to the radio. */
export type NxdnRate = 'nxdn48' | 'nxdn96';

export interface ChannelModeProfileNxdn {
  mode: 'nxdn';
  rxRan: number | null;
  txRan: number | null;
  /** `OwnDigitalId` row id this channel sends; `null` = the NXDN default. */
  ownDigitalIdId: string | null;
  /** What the channel calls: an NXDN talk group (group call) or NXDN contact (private call). */
  contactRef: EntityRef | null;
  /** RX group list to listen to; may mix modes, each radio writes only the NXDN members. */
  rxGroupListId?: string | null;
  /** 6.25 kHz (NXDN48) or 12.5 kHz (NXDN96); `null` / absent = not set: a new radio slot gets NXDN48, an existing slot keeps its rate. */
  nxdnRate?: NxdnRate | null;
}

export interface ChannelModeProfileTetra {
  mode: 'tetra';
  mcc: number | null;
  mnc: number | null;
  gssi: number | null;
  colorCode: number | null;
  talkGroupRef: EntityRef | null;
}

export interface ChannelModeProfileM17 {
  mode: 'm17';
  /** Null uses CAN 0 on export. */
  can: number | null;
  /** Null and false play only the channel's CAN. */
  playEveryCan?: boolean | null;
  /**
   * Empty for broadcast. With `destinationRef` set this is the contact's callsign when it was
   * picked: what is written if the contact is later deleted.
   */
  destination: string;
  /**
   * An M17 contact (a `digitalContact` with mode M17) picked as the destination. Its callsign is
   * what a radio is given, so renaming or re-addressing the contact follows through. Absent (or
   * null): `destination` is a fixed entry or typed text.
   */
  destinationRef?: EntityRef | null;
}

export type DpmrAddressing = 'initial' | 'configured';
export type DpmrSquelch = 'address' | 'all';

/**
 * dPMR (ETSI TS 102 490 peer to peer voice, 6.25 kHz). RadioFoundry radios only
 * (RadioFoundry docs/spec/dpmr-codeplug.md). Every field's null is the codeplug's zero value.
 * Addresses are dialed numbers: seven characters, the first three digits, the last four a digit
 * or `*`.
 */
export interface ChannelModeProfileDpmr {
  mode: 'dpmr';
  /** Null is initial addressing (a Common ID). Configured addressing uses 24-bit addresses. */
  addressing: DpmrAddressing | null;
  /** TS 102 658 table 6.1 code number 0-63. Null follows the transmit frequency. */
  channelCode: number | null;
  /** Initial addressing: Common ID 1-254, or 255 for all call. Null is 1. */
  commonId: number | null;
  /** Configured addressing: the dialed number PTT calls. Null calls every station (`*******`). */
  calledId: string | null;
  /** Configured addressing: this channel's own dialed number. Null uses the radio's own ID. */
  ownId: string | null;
  /** Null plays calls by address. */
  squelchMode: DpmrSquelch | null;
}

export type DigitalSquelchMode = 'all' | 'selective';
export type P25OperatingMode = 'direct' | 'repeater';
export interface ChannelModeProfileP25 {
  mode: 'p25';
  /** 0–FFF; F7E receives any NAC, F7F is refused. Null uses the radio default (usually 293). */
  rxNac: number | null;
  /** Null uses RX (293 when RX is any); F7E and F7F are refused. */
  txNac: number | null;
  /** Null listens to all calls on the NAC. */
  squelchMode?: DigitalSquelchMode | null;
  /** Null derives direct or repeater from the RX and TX frequencies. */
  operatingMode?: P25OperatingMode | null;
  /** Null uses the default P25 Digital ID. */
  ownDigitalIdId: string | null;
  /** A P25 talk group or digital contact. */
  contactRef: EntityRef | null;
  rxGroupListId?: string | null;
}

export type ChannelModeProfile =
  | ChannelModeProfileAnalog
  | ChannelModeProfileDMR
  | ChannelModeProfileDstar
  | ChannelModeProfileYsf
  | ChannelModeProfileNxdn
  | ChannelModeProfileTetra
  | ChannelModeProfileM17
  | ChannelModeProfileP25
  | ChannelModeProfileDpmr;

export const CHANNEL_POWER_ABOVE_HIGH = 101;

export interface Channel extends PersistableRow {
  name: string;
  callsign: string;
  rxFrequency: number | null;
  txFrequency: number | null;
  location: GeoPoint | null;
  useLocation: boolean;
  /** Maidenhead locator when known — not mutually exclusive with `location`. */
  maidenheadLocator: string | null;
  /** Radio default (`null`), a finite percentage from 0 to 100, or 101 for the discrete Above High setting. */
  power: number | null;
  scanInclusion: ScanInclusion;
  /** Optional FK to library `ScanList` for dedicated-scan-list CPS export. */
  scanListId?: string | null;
  /** TX deny override — `default` defers to library + build cascade. */
  forbidTransmit: ForbidTransmitOverride;
  /** Busy lock / TX permit override. */
  txPermit: TxPermitOverride;
  comment: string;
  /** The mode a radio transmits in when it listens to several, or keeps when it can hold only one. Formats map it at export. */
  primaryMode?: ChannelMode | null;
  modeProfiles: ChannelModeProfile[];
  /** Optional short qualifier tried first when export wire names exceed profile limits. */
  abbreviation?: string;
  /** Optional per-channel digital APRS binding — omit = APRS off for that channel. */
  aprs?: ChannelAprsBinding;
  /** When true, omit from internal Codeplug Studio maps only (not CPS export). */
  hideFromInternalMap?: boolean;
}

export interface TalkGroup extends PersistableRow {
  mode: DigitalChannelMode;
  name: string;
  digitalId: number;
  comment: string;
  abbreviation?: string;
}

/** The protocols that have an operator-owned ID: what the radio sends. */
export type NumericOwnDigitalIdProtocol = 'dmr' | 'nxdn' | 'p25';
/** Protocols where the operator is a callsign, not a number. */
export type CallsignOwnDigitalIdProtocol = 'm17' | 'ysf';
export type OwnDigitalIdProtocol = NumericOwnDigitalIdProtocol | CallsignOwnDigitalIdProtocol;

/**
 * One of the operator's own IDs (what the radio sends), as opposed to a contact or talk group
 * (who you call) or an ID-directory row (the downloaded lookup list).
 */
interface OwnDigitalIdBase extends PersistableRow {
  /** Empty for IDs migrated from channels until the user names them. */
  name: string;
  /** At most one per protocol; see `defaultOwnDigitalId`. */
  isDefault: boolean;
}

export interface NumericOwnDigitalId extends OwnDigitalIdBase {
  protocol: NumericOwnDigitalIdProtocol;
  /** DMR 1-16776415, NXDN 1-65519. */
  number: number;
}

export interface CallsignOwnDigitalId extends OwnDigitalIdBase {
  protocol: CallsignOwnDigitalIdProtocol;
  callsign: string;
}

export type OwnDigitalId = NumericOwnDigitalId | CallsignOwnDigitalId;

export interface DigitalContact extends PersistableRow {
  /**
   * The modes this station can be called in: at least one, no repeats, in `DIGITAL_CONTACT_MODES`
   * order. Read through `@core/domain/digitalContactModes.ts`, never directly.
   */
  modes: DigitalChannelMode[];
  name: string;
  /** DMR ID (also the number of a TETRA contact). 0 when the contact has neither mode. */
  digitalId: number;
  /** P25 unit ID, 1-16777214. Set when `modes` has `p25`. */
  p25Id?: number | null;
  /** NXDN unit ID, 1-65519. Set when `modes` has `nxdn`. */
  nxdnId?: number | null;
  /** Amateur callsign label — distinct from display `name`. */
  callsign: string;
  city: string;
  state: string;
  country: string;
  /** Wire-oriented notes (e.g. CPS Remarks); internal notes use `comment`. */
  remarks: string;
  comment: string;
}

export interface AnalogContact extends PersistableRow {
  name: string;
  code: string;
  comment: string;
}

export interface RxGroupListMember {
  ref: EntityRef;
  /** Optional DMR slot hint for this member — maps to CPS TS Override at export boundary. */
  timeSlotOverride?: DMRTimeSlot | null;
}

export interface RxGroupList extends PersistableRow {
  name: string;
  members: RxGroupListMember[];
}

export interface ScanList extends PersistableRow {
  name: string;
  memberChannelIds: string[];
}

export type ZoneMemberEntry =
  | {
      kind: 'channel';
      channelId: string;
      /** Tri-state: omit/`default` defers to zone behavioural cascade. */
      includeInScanList?: IncludeInZoneDerivedScanListOverride;
    }
  | { kind: 'zone'; zoneId: string };

export interface Zone extends PersistableRow {
  name: string;
  members: ZoneMemberEntry[];
  comment: string;
  /** When true, zone is omitted from Zones.csv but still flattens into parent zones. */
  omitFromExport?: boolean;
  /**
   * 1-based library export order among top-level zones (Zones.csv row order baseline).
   * Unset → stable name fallback at assemble. Build `zoneOverrides.orderOrSlot` wins when set.
   */
  order?: number;
}

import type { AprsConfiguration } from './aprs.ts';

export interface Library {
  channels: Channel[];
  analogContacts: AnalogContact[];
  talkGroups: TalkGroup[];
  digitalContacts: DigitalContact[];
  /** The operator's own DMR and NXDN IDs (Library "Digital IDs"). */
  ownDigitalIds: OwnDigitalId[];
  rxGroupLists: RxGroupList[];
  scanLists: ScanList[];
  zones: Zone[];
  satellites: Satellite[];
  aprsConfiguration: AprsConfiguration | null;
  /** Library-wide channel behavioural defaults (also persisted on project meta). */
  channelDefaults: ChannelBehaviourDefaults;
  /** Library-wide zone behavioural defaults (also persisted on project meta). */
  zoneDefaults: ZoneBehaviourDefaults;
}
