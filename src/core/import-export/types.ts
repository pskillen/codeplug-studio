import type {
  Channel,
  DigitalContact,
  OwnDigitalId,
  RxGroupList,
  TalkGroup,
  Zone,
} from '@core/models/library.ts';
import type { ChannelBehaviourContext } from './channelBehaviourDefaults/resolve.ts';
import type { ZoneBehaviourContext } from './zoneBehaviourDefaults/resolve.ts';
import type { DefaultScanInclusion } from '@core/models/formatBuild.ts';
import type { CpsDirectoryProjectionPayload } from '@core/domain/cpsDigitalDirectoryProjection.ts';
import type { DualBankRadioWriteOptions } from '@core/domain/digitalIdDirectoryProjection.ts';
import type { MultiTalkGroupExportNameMode } from './channelExpansion/multiTalkGroupWireName.ts';
import type { DigitalContactExportNameMode } from './digitalContactExportName.ts';
import type { ExportWarning } from './exportWarning.ts';

/** Canonical format ids — shared by registry and future UI. */
export type FormatId =
  | 'native-yaml'
  | 'opengd77'
  | 'chirp'
  | 'dm32'
  | 'radiofoundry'
  | 'anytone'
  | 'qdmr'
  | 'neonplug'
  /** Web Serial direct-write builds — no CPS file adapter. */
  | 'radio-io';

export type { MultiTalkGroupExportNameMode } from './channelExpansion/multiTalkGroupWireName.ts';
export { DEFAULT_MULTI_TG_EXPORT_NAME_MODE } from './channelExpansion/multiTalkGroupWireName.ts';
export type { DigitalContactExportNameMode } from './digitalContactExportName.ts';
export {
  DEFAULT_DIGITAL_CONTACT_EXPORT_NAME_MODE,
  DIGITAL_CONTACT_EXPORT_NAME_MODES,
  digitalContactExportNameModeLabel,
  isDigitalContactExportNameMode,
} from './digitalContactExportName.ts';

export type { DefaultScanInclusion } from '@core/models/formatBuild.ts';

export type ExpandRxGroupListMembers = 'all' | 'talkGroupsOnly';

/** Format-level export defaults — registered per CPS adapter. */
export interface FormatExportDefaults {
  defaultScanInclusion: DefaultScanInclusion;
  expandModes?: boolean;
  expandRxGroupLists?: boolean;
  /** When false, skip zone-derived scan list synthesis. Format-specific default. */
  exportZoneDerivedScanLists?: boolean;
  /** When true with expandRxGroupLists, emit scratch companion rows. Format-specific default. */
  exportScratchChannels?: boolean;
  /**
   * How a channel's base wire name is chosen. `callsign-first`: the channel's Callsign when set,
   * else the usual composed name. Profile default only (RT95 MM9PDY); not a build setting.
   */
  channelWireNameBase?: 'callsign-first';
}

export type FormatStatus = 'shipped' | 'planned';

export type ImportDelivery = 'single-file' | 'multi-file' | 'binary-cps';

export type ExportDelivery = 'single-file' | 'multi-file';

export type ImportEntityKind =
  | 'channels'
  | 'zones'
  | 'contacts'
  | 'talkGroups'
  | 'dtmfContacts'
  | 'rxGroupLists'
  | 'scanLists'
  | 'radioIds';

export type ImportFileKind = ImportEntityKind | 'unknown';

export interface ImportAdapterCapabilities {
  delivery: ImportDelivery;
  /** Entity kinds this adapter can parse (CPS multi-file adapters). */
  entityKinds: readonly ImportEntityKind[];
}

/** Library rows parsed from one binary codeplug image. */
export interface BinaryCpsImportResult {
  channels: Channel[];
  talkGroups: TalkGroup[];
  digitalContacts: DigitalContact[];
  rxGroupLists: RxGroupList[];
  zones: Zone[];
  ownDigitalIds: OwnDigitalId[];
  /** Plain-text notes for the operator: what the file holds that the library row does not show. Never values of secrets. */
  warnings: string[];
}

export interface FormatCatalogEntry {
  id: FormatId;
  label: string;
  importStatus: FormatStatus;
  exportStatus: FormatStatus;
  issue?: string;
}

export interface ExportResult {
  warnings: ExportWarning[];
}

export interface ExportSerialiseResult extends ExportResult {
  content: string;
}

/** CPS multi-file export options — profile limits apply at adapter boundary only. */
export interface CpsExportOptions {
  /** Observe generated records after explicit skips. Not an input to the encoder. */
  reportRows?: (
    rows: readonly { key: string; sourceChannelId: string; mode: string; wireName: string }[],
  ) => void;
  /** Radio variant profile — defaults to build `profileId`. */
  profileId?: string;
  /** Suggested download filename for ZIP export. */
  fileName?: string;
  /** When false, multi-mode channels stay on one wire row. Default true. */
  expandModes?: boolean;
  /** Target max channel wire name length; defaults to profile `nameLimit`. */
  maxNameLength?: number;
  /** Shorten names that exceed `maxNameLength`. Default true. */
  shortenNames?: boolean;
  /** Force all channels to this export name mode for this export only. */
  nameModeOverride?: string;
  /** Use talk group abbreviation in composed wire names. */
  useTalkGroupAbbreviation?: boolean;
  /** Use channel abbreviation in composed wire names. */
  useChannelAbbreviation?: boolean;
  /** Expand logical channels with RX group lists into one row per member (formats without native RGL). */
  expandRxGroupLists?: boolean;
  /** Which RX list members to expand when expandRxGroupLists is true. Default `all`. */
  expandRxGroupListMembers?: ExpandRxGroupListMembers;
  /** How multi-TG expanded rows compose wire names. Default `callsign_tg_abbrev`. */
  multiTalkGroupExportNameMode?: MultiTalkGroupExportNameMode;
  /** How digital contact CPS `Name` is composed from library fields. Default `name`. */
  digitalContactExportNameMode?: DigitalContactExportNameMode;
  /** Build contact overrides — used to honour per-contact wire name overrides at export. */
  contactOverrides?: readonly import('@core/models/formatBuild.ts').BuildEntityOverride[];
  /** Build channel overrides — projection-key skip / wire names after m×n expand. */
  channelOverrides?: readonly import('@core/models/formatBuild.ts').BuildEntityOverride[];
  /** When false, skip zone-derived Scan.csv synthesis on DM32 export. Default true. */
  exportZoneDerivedScanLists?: boolean;
  /** When true with expandRxGroupLists, emit one scratch companion row per expanded repeater channel. */
  exportScratchChannels?: boolean;
  /** Profile default: base wire name from the channel Callsign when set. See `FormatExportDefaults`. */
  channelWireNameBase?: 'callsign-first';
  /** Resolved default for channels with `scanInclusion: default`. From build or format adapter. */
  defaultScanInclusion?: DefaultScanInclusion;
  /** Library + build cascade for channel behavioural defaults at export. */
  channelBehaviourContext?: ChannelBehaviourContext;
  /** Library + build cascade for zone behavioural defaults at export. */
  zoneBehaviourContext?: ZoneBehaviourContext;
  /** Project display name — used for Anytone `.LST` manifest filename stem. */
  projectName?: string;
  /** AT-D890UV scan-list Look Back Time A[s] (0.5–5.0). From build exportSettings. */
  scanListLookBackASeconds?: number;
  /** AT-D890UV scan-list Look Back Time B[s] (0.5–5.0). From build exportSettings. */
  scanListLookBackBSeconds?: number;
  /** AT-D890UV scan-list Dropout Delay Time[s] (0.1–5.0). From build exportSettings. */
  scanListDropoutDelaySeconds?: number;
  /** AT-D890UV scan-list Dwell Time[s] (0.1–5.0). From build exportSettings. */
  scanListDwellTimeSeconds?: number;
  /** Runtime directory shadow projection — populated by app layer before serialise. */
  directoryProjection?: CpsDirectoryProjectionPayload;
  /** Persisted dual-bank CPS preferences (mirrors Web Serial Write defaults). */
  cpsDualBankDirectory?: DualBankRadioWriteOptions;
}

/**
 * Import-side validation warnings — free text, deliberately separate from `ExportWarning`.
 * Import diagnostics (unknown fields, migrated legacy shapes, …) don't carry the
 * remediation/cap semantics `ExportWarning` models for the export/write path.
 */
export interface ImportDocumentResult {
  project: import('./projectDocument.ts').ProjectAggregate;
  warnings: string[];
}
