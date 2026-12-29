import type { WireNameRemediation } from '@core/services/resolveWireNames.ts';

/**
 * Whether an export warning is a **problem** or an **info** note.
 *
 * **problem**: something the user built will not arrive as built (dropped, truncated, collided, over a cap,
 * unresolvable). **info**: lossless or expected (a clean shortening, a documented snap, a tip). Problems make the
 * export/write dialog stop on Review; info never does.
 */
export type ExportWarningSeverity = 'problem' | 'info';

export interface ExportWarningSummary {
  problems: number;
  info: number;
}

export function summariseExportWarnings(warnings: readonly ExportWarning[]): ExportWarningSummary {
  let problems = 0;
  let info = 0;
  for (const warning of warnings) {
    if (warning.severity === 'problem') problems += 1;
    else info += 1;
  }
  return { problems, info };
}

export function hasProblemWarnings(warnings: readonly ExportWarning[]): boolean {
  return warnings.some((w) => w.severity === 'problem');
}

/**
 * Grouping keys mirrored from the UI's member-cap presentation
 * (`src/app/components/builds/formatExportWarnings.ts`). Kept here — not in `src/app/` —
 * because `ExportWarning` itself lives in core; the UI module re-exports this type.
 */
export type MemberCapWarningKind =
  | 'zone-expanded-scan-cap'
  | 'zone-expanded-cap'
  | 'zone-members-export'
  | 'zone-scan-list-truncated'
  | 'scan-list-expanded-cap'
  | 'rx-group-list-members';

export interface WireNameExportWarning {
  kind: 'wire_name';
  severity: ExportWarningSeverity;
  remediation: WireNameRemediation;
  entityKind: string;
  original: string;
  exported: string;
  limit: number;
  profileLabel?: string;
  /** The library entity's id when the emitter had it, so the UI can show a channel as callsign then name. */
  entityId?: string;
  peerId?: string;
  peerLabel?: string;
  sharedName?: string;
  outputKey?: string;
}

/** A satellite or one transmitter the radio can't carry (mode, band); the write skips it. Always a note. */
export interface KepsExcludedExportWarning {
  kind: 'keps_excluded';
  severity: 'info';
  satelliteId: string;
  /** null: the whole satellite is skipped. */
  transmitterId: string | null;
  reason: string;
  /** Human label (satellite name, or "satellite / transmitter"), when the caller has it. */
  label?: string;
}

export function pushKepsExcludedWarning(
  warnings: ExportWarning[],
  w: Omit<KepsExcludedExportWarning, 'kind' | 'severity'>,
): void {
  warnings.push({ kind: 'keps_excluded', severity: 'info', ...w });
}

export interface MemberCapExportWarning {
  kind: 'member_cap';
  severity: 'problem';
  capKind: MemberCapWarningKind;
  label: string;
  count: number;
  cap: number;
  truncatedFrom?: number;
  profileLabel?: string;
}

export interface UnlinkedExportWarning {
  items?: { id: string; label: string }[];
  kind: 'unlinked';
  severity: 'problem';
  message: string;
}

export type OutputFact =
  | { type: 'excluded'; reason: 'unsupported-mode' | 'out-of-range'; channels: BehaviourChannel[] }
  | { type: 'modes'; channel: BehaviourChannel; kept: string[]; dropped: string[] }
  | { type: 'contacts'; used: number; capacity: number; byMode: Record<string, number> }
  | { type: 'settings-merge' | 'settings-kept'; replaces?: Record<string, boolean> };

export interface GeneralExportWarning {
  fact?: OutputFact;
  topic?: string;
  kind: 'general';
  /** `info` for benign notes (e.g. MM9PDY channel position counts); shown apart from problems. */
  severity: ExportWarningSeverity;
  message: string;
}

/**
 * Zone scan sets ("Scan in this zone") on radios with the zone scan set trait. Each warns and
 * never refuses. The radio supplies `reason` (how it knows its firmware is too old) and the room
 * figures; see `@core/import-export/zoneScanSets`.
 */
export type ZoneScanSetWarningDetail =
  | {
      /** A zone's scan set has fewer than two channels on the radio: the zone won't scan. */
      issue: 'too-few';
      zoneName: string;
      count: number;
    }
  | {
      /** Firmware compatibility warning, with radio-specific wording when sets are still written. */
      issue: 'firmware-too-old';
      reason: string;
      /** Radio-specific wording when the sets are still written or the version is unknown. */
      message?: string;
    }
  | {
      /** The radio's room for scan sets is exceeded. */
      issue: 'room-exceeded';
      limit: number;
      needed: number;
      unit: string;
      consequence: string;
    };

export type ZoneScanSetExportWarning = {
  kind: 'zone_scan_set';
  severity: 'problem';
} & ZoneScanSetWarningDetail;

export type BuildDefaultField = 'transmit' | 'txPermit' | 'talkerAlias' | 'analogSquelch';

export interface BehaviourChannel {
  channelId: string;
  label: string;
  callsign?: string;
  name?: string;
}

/** An effective default affecting this output. The source can be inherited. */
export interface BuildDefaultExportWarning {
  kind: 'build_default';
  /** `problem` only for a receive-only build with channels that still transmit. */
  severity: ExportWarningSeverity;
  field: BuildDefaultField;
  source: 'library' | 'build';
  changed: BehaviourChannel[];
  /** Effective default and library default labels. */
  buildValue: string;
  libraryValue: string;
  /** Channels on Default that get a different value from the library's because of this build. */
  changedCount: number;
  /** Channels whose own setting differs from the build's, so beats it. */
  kept: (BehaviourChannel & { value: string })[];
}

/** Structured export/write warning — replaces the old free-text `warnings: string[]` channel. */
export type ExportWarning =
  | WireNameExportWarning
  | MemberCapExportWarning
  | UnlinkedExportWarning
  | GeneralExportWarning
  | ZoneScanSetExportWarning
  | KepsExcludedExportWarning
  | BuildDefaultExportWarning
  | { kind: 'zone_order'; severity: 'problem'; zoneName: string };

/** Push a plain informational/problem note with no further structure. */
export function pushGeneralWarning(
  warnings: ExportWarning[],
  message: string,
  topic?: string,
): void {
  warnings.push({ kind: 'general', severity: 'problem', message, ...(topic && { topic }) });
}

/** Push a benign informational note — rendered apart from the problem list. */
export function pushGeneralInfoWarning(
  warnings: ExportWarning[],
  message: string,
  fact?: OutputFact | string,
): void {
  warnings.push({
    kind: 'general',
    severity: 'info',
    message,
    ...(typeof fact === 'string' ? { topic: fact } : fact && { fact }),
  });
}

/** Push a member/element cardinality-cap warning (zone/scan-list/RX-group-list caps and truncation). */
export function pushMemberCapWarning(
  warnings: ExportWarning[],
  params: {
    capKind: MemberCapWarningKind;
    label: string;
    count: number;
    cap: number;
    truncatedFrom?: number;
    profileLabel?: string;
  },
): void {
  warnings.push({ kind: 'member_cap', severity: 'problem', ...params });
}

/** Push a zone scan set warning (too few channels, firmware too old, room exceeded). */
export function pushZoneScanSetWarning(
  warnings: ExportWarning[],
  detail: ZoneScanSetWarningDetail,
): void {
  warnings.push({ kind: 'zone_scan_set', severity: 'problem', ...detail });
}

/** Push an "orphan entities included at export" note (assemble-time). */
export function pushUnlinkedWarning(
  warnings: ExportWarning[],
  message: string,
  items?: UnlinkedExportWarning['items'],
): void {
  warnings.push({ kind: 'unlinked', severity: 'problem', message, ...(items && { items }) });
}

const BUILD_DEFAULT_TITLES: Record<BuildDefaultField, string> = {
  transmit: 'Transmit permission',
  txPermit: 'TX permit',
  talkerAlias: 'Talker alias',
  analogSquelch: 'Analog squelch',
};

export function buildDefaultTitle(warning: BuildDefaultExportWarning): string {
  return `${BUILD_DEFAULT_TITLES[warning.field]}: ${warning.buildValue} from the ${warning.source}`;
}

/** The channels that follow the build default, or null when it changes none. */
export function buildDefaultChangedText(warning: BuildDefaultExportWarning): string | null {
  const { changedCount: count } = warning;
  if (count === 0) return null;
  return `${count} ${count === 1 ? 'channel' : 'channels'} set to Default ${count === 1 ? 'uses' : 'use'} ${warning.buildValue} here, not the library's ${warning.libraryValue}.`;
}

/** The channels that beat the build default, without naming them; null when there are none. */
export function buildDefaultKeptText(warning: BuildDefaultExportWarning): string | null {
  const count = warning.kept.length;
  if (count === 0) return null;
  const one = count === 1;
  if (warning.field === 'transmit' && warning.severity === 'problem') {
    return `${count} ${one ? 'channel in this build is' : 'channels in this build are'} set to Allow TX ${one ? 'itself, so it' : 'themselves, so they'} will still transmit. To make ${one ? 'it' : 'them'} receive only here, set ${one ? 'it' : 'them'} to Default in the library.`;
  }
  return `${count} ${one ? 'channel keeps its' : 'channels keep their'} own setting instead: ${warning.kept[0]!.value}.`;
}

/** Render a warning back to a single sentence — for logs and test assertions. UI must not parse this. */
export function formatExportWarning(warning: ExportWarning): string {
  switch (warning.kind) {
    case 'wire_name': {
      const profileSuffix = warning.profileLabel ? ` for ${warning.profileLabel}` : '';
      switch (warning.remediation) {
        case 'disambiguated':
          return `${warning.entityKind} wire name "${warning.original}" collided with another exported name; disambiguated as "${warning.exported}"`;
        case 'shortened':
          return `${warning.entityKind} wire name "${warning.original}" exceeds ${warning.limit} characters${profileSuffix}; exported as "${warning.exported}"`;
        case 'truncated':
          return `${warning.entityKind} wire name "${warning.original}" exceeds ${warning.limit} characters${profileSuffix}; shortened to "${warning.exported}" still exceeds limit`;
        case 'over_limit':
        case 'none':
        default:
          return `${warning.entityKind} wire name "${warning.original}" exceeds ${warning.limit} characters${profileSuffix}`;
      }
    }
    case 'member_cap': {
      if (warning.capKind === 'zone-scan-list-truncated' && warning.truncatedFrom != null) {
        return `Zone "${warning.label}" scan list truncated from ${warning.truncatedFrom} to ${warning.cap} members`;
      }
      return `"${warning.label}" — ${warning.count} members (cap ${warning.cap})`;
    }
    case 'unlinked':
    case 'general':
      return warning.message;
    case 'zone_scan_set':
      return formatZoneScanSetWarning(warning);
    case 'zone_order':
      return `Zone "${warning.zoneName}": its order did not fit on the radio, so its channels appear in channel-number order.`;
    case 'keps_excluded':
      return `Skipped ${warning.label ?? warning.satelliteId}: ${warning.reason}`;
    case 'build_default':
      return [
        `${buildDefaultTitle(warning)}.`,
        buildDefaultChangedText(warning),
        buildDefaultKeptText(warning),
      ]
        .filter(Boolean)
        .join(' ');
  }
}

function formatZoneScanSetWarning(warning: ZoneScanSetExportWarning): string {
  switch (warning.issue) {
    case 'too-few': {
      const channels = warning.count === 1 ? 'channel' : 'channels';
      return `Zone "${warning.zoneName}" has ${warning.count} ${channels} set to Scan in this zone, so this zone won't scan on the radio. Set at least two of its channels to Scan in this zone.`;
    }
    case 'firmware-too-old':
      return (
        warning.message ??
        `The radio's firmware is too old for zone scan sets (${warning.reason}). They were not written, and its zones scan as before.`
      );
    case 'room-exceeded':
      return `The zone scan sets need ${warning.needed} ${warning.unit}, but the radio holds ${warning.limit}. ${warning.consequence}`;
  }
}

/** Stable identity key for deduping — same shape regardless of message phrasing. */
export function exportWarningIdentity(warning: ExportWarning): string {
  switch (warning.kind) {
    case 'wire_name':
      return [
        'wire_name',
        warning.remediation,
        warning.severity,
        warning.entityId ?? '',
        warning.outputKey ?? '',
        warning.entityKind,
        warning.original,
        warning.exported,
        warning.limit,
        warning.profileLabel ?? '',
      ].join('\0');
    case 'member_cap':
      return [
        'member_cap',
        warning.capKind,
        warning.label,
        warning.count,
        warning.cap,
        warning.truncatedFrom ?? '',
        warning.profileLabel ?? '',
      ].join('\0');
    case 'unlinked':
      return `unlinked\0${warning.message}`;
    case 'general':
      return `general\0${warning.severity}\0${warning.message}\0${JSON.stringify(warning.fact)}`;
    case 'zone_scan_set':
      return `zone_scan_set\0${formatZoneScanSetWarning(warning)}`;
    case 'zone_order':
      return `zone_order\0${warning.zoneName}`;
    case 'keps_excluded':
      return [
        'keps_excluded',
        warning.satelliteId,
        warning.transmitterId ?? '',
        warning.reason,
      ].join('\0');
    case 'build_default':
      return `build_default\0${warning.field}`;
  }
}
