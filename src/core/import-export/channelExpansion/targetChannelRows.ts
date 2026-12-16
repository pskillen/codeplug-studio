/**
 * What a radio target gets for each library channel, in one place.
 *
 * The Channels preview, every file export, every cable write and the Write dialog's counts all
 * ask this module, so they cannot disagree. A library channel becomes one record per group of
 * modes the radio can hold together, plus the talk-group fan-out where the target has it.
 *
 * | Rule                        | Targets                                  | A record holds              |
 * | --------------------------- | ---------------------------------------- | --------------------------- |
 * | `mixedOnePerChannel`        | FM-only radios, DM-32UV MM9PDY           | FM, or FM+DMR; main mode TX |
 * | `mixedWithTalkGroupFanOut`  | DM-32UV stock, AT-D890UV stock           | FM+DMR; RX-list copies      |
 * | `onePerMode`                | OpenGD77, RadioFoundry                   | one mode                    |
 * | `dmrNxdnSplit`              | AT-D890UV MM9PDY                         | FM+DMR, or NXDN alone       |
 *
 * Modes a radio cannot hold never reach here: `assemble` drops them first, and the export notes
 * (`exportChannelEligibilityWarnings`) say so on every path.
 */

import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import type { CpsExportOptions } from '@core/import-export/types.ts';
import type { AssembledBuild, AssembledChannel } from '@core/services/assemble.ts';
import type { Channel, ChannelModeProfile } from '@core/models/library.ts';
import type { ChannelMode } from '@core/models/libraryTypes.ts';
import { BuildCapabilityTrait } from '@core/models/traits.ts';
import {
  hasMxNChannelExpansion,
  radioTargetFor,
  radioTargetHasTrait,
} from '@core/radio-targets/index.ts';
import { resolveChannelPrimaryMode } from '@core/domain/modeProfiles.ts';
import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';
import {
  expandAllMxNChannels,
  type ExpandAllMxNChannelsArgs,
  type ExpandedMxNChannelRow,
  type MultiTalkGroupLibrarySlice,
} from './mxnExpandAll.ts';
import { expandChannelWireRows } from './multiMode.ts';
import { expandOpenGd77ChannelWireRows } from '@core/import-export/opengd77ExportModes.ts';
import { expandRadioFoundryChannelWireRows } from '@core/import-export/formats/radiofoundry/radiofoundryExportModes.ts';
import { applyWireNameLimits } from './exportWireNames.ts';
import { expansionWireKey, modeExportNameSuffix } from './modeExportSuffix.ts';

export type ChannelRecordRule =
  'mixedOnePerChannel' | 'mixedWithTalkGroupFanOut' | 'onePerMode' | 'dmrNxdnSplit';

/** The rule a radio target follows, read from its capability traits. */
export function channelRecordRuleForTarget(radioTargetId: string): ChannelRecordRule {
  if (hasMxNChannelExpansion(radioTargetId)) return 'mixedWithTalkGroupFanOut';
  if (radioTargetHasTrait(radioTargetId, BuildCapabilityTrait.TalkGroupTimeslotClones)) {
    return 'onePerMode';
  }
  if (radioTargetHasTrait(radioTargetId, BuildCapabilityTrait.IdDatabaseFieldChoice)) {
    return 'dmrNxdnSplit';
  }
  return 'mixedOnePerChannel';
}

/** One radio record, with every mode it holds and the mode it transmits in. */
export type TargetChannelRow = ExpandedMxNChannelRow &
  Required<Pick<ExpandedMxNChannelRow, 'recordProfiles' | 'txMode'>>;

export interface ExpandChannelsForTargetArgs {
  assembled: AssembledBuild;
  /** Talk groups and contacts for the RX-list fan-out; unused by rules that do not fan out. */
  library?: MultiTalkGroupLibrarySlice;
  radioTargetId: string;
  options?: CpsExportOptions;
  warnings?: ExportWarning[];
  /** Site-name composer for the talk-group fan-out (Anytone abbreviations). */
  resolveSiteWireName?: ExpandAllMxNChannelsArgs['resolveSiteWireName'];
  /**
   * Wire name of a channel that is not fanned out: the Write projection passes its
   * `resolveWireNames` result. Default: the build override, else the assembled name.
   */
  resolveWireName?: (row: AssembledChannel) => string;
  /**
   * AT-D890UV MM9PDY: the radio has NXDN switched on, so a DMR+NXDN channel is two records.
   * Default true (what the target can do); the Write passes the radio's own state.
   */
  nxdn?: boolean;
}

function defaultWireName(row: AssembledChannel): string {
  return row.wireNameOverride?.trim() || row.wireName;
}

function primaryOf(channel: Channel, profiles: readonly ChannelModeProfile[]): ChannelMode {
  const modes = profiles.map((profile) => profile.mode);
  const primary = resolveChannelPrimaryMode(channel);
  if (primary != null && modes.includes(primary)) return primary;
  return modes[0] ?? 'fm';
}

/** What a channel with no mode profile at all is written as. */
const FALLBACK_PROFILE: ChannelModeProfile = {
  mode: 'fm',
  squelch: null,
  rxTone: 'none',
  txTone: 'none',
  bandwidthKHz: null,
};

function contactFields(profile: ChannelModeProfile): {
  txContactRef: ExpandedMxNChannelRow['txContactRef'];
  rxGroupListId: string | null;
} {
  if (profile.mode === 'dmr') {
    return { txContactRef: profile.contactRef, rxGroupListId: profile.rxGroupListId };
  }
  return { txContactRef: null, rxGroupListId: null };
}

/** One record holding every profile of the channel; the main mode transmits. */
function mixedRow(channel: Channel, wireName: string): TargetChannelRow {
  const profiles = channel.modeProfiles;
  const txMode = primaryOf(channel, profiles);
  const shown =
    profiles.find((profile) => profile.mode === txMode) ?? profiles[0] ?? FALLBACK_PROFILE;
  return {
    sourceChannelId: channel.id,
    key: channel.id,
    wireName,
    mode: txMode,
    modeProfile: shown,
    ...contactFields(shown),
    rowKind: 'lean',
    recordProfiles: [...profiles],
    txMode,
  };
}

function onePerModeRows(
  row: AssembledChannel,
  options: CpsExportOptions | undefined,
  profileId: string | undefined,
  reserved: Set<string>,
  warnings: ExportWarning[],
  radioTargetId: string,
): TargetChannelRow[] {
  const expandModes = options?.expandModes ?? true;
  const firmware = radioTargetFor(radioTargetId)?.firmwareId;
  const radioFoundry = firmware === 'radiofoundry';
  const wireOptions: CpsExportOptions | undefined = radioFoundry
    ? { ...options, maxNameLength: options?.maxNameLength ?? RADIOFOUNDRY_LIMITS.NAME_MAX }
    : options;
  // Each firmware's own filter says (as a note) which modes it leaves out of the channel.
  const expand = radioFoundry
    ? expandRadioFoundryChannelWireRows
    : firmware === 'opengd77'
      ? expandOpenGd77ChannelWireRows
      : expandChannelWireRows;
  return expand(
    row.entity,
    defaultWireName(row),
    expandModes,
    wireOptions,
    profileId,
    reserved,
    warnings,
    Boolean(row.wireNameOverride?.trim()),
  ).map((expanded) => ({
    ...expanded,
    ...contactFields(expanded.modeProfile),
    rowKind: 'lean' as const,
    recordProfiles: [expanded.modeProfile],
    txMode: expanded.mode,
  }));
}

function dmrNxdnSplitRows(
  row: AssembledChannel,
  baseWireName: string,
  options: CpsExportOptions | undefined,
  profileId: string | undefined,
  reserved: Set<string>,
  warnings: ExportWarning[],
  nxdn: boolean,
): TargetChannelRow[] {
  const channel = row.entity;
  // An NXDN profile is ignored while the radio's NXDN switch is off.
  const profiles = nxdn
    ? channel.modeProfiles
    : channel.modeProfiles.filter((profile) => profile.mode !== 'nxdn');
  const dmr = profiles.find((profile) => profile.mode === 'dmr');
  const nx = profiles.find((profile) => profile.mode === 'nxdn');
  const rest = profiles.filter((profile) => profile.mode !== 'dmr' && profile.mode !== 'nxdn');
  // One record unless the channel has NXDN alongside another mode. The dual-mode firmware reads
  // an A+D / D+A record as DMR, so an NXDN record is D-Digital alone (#2092): FM stays with the
  // DMR record, or gets a record of its own when there is no DMR.
  if (!nx || (!dmr && rest.length === 0)) {
    return [mixedRow({ ...channel, modeProfiles: profiles }, baseWireName)].map((single) => ({
      ...single,
      sourceChannelId: channel.id,
    }));
  }
  const groups: ChannelModeProfile[][] = dmr ? [[...rest, dmr], [nx]] : [rest, [nx]];
  const isOverride = Boolean(row.wireNameOverride?.trim());
  return groups.map((recordProfiles) => {
    const copy = { ...channel, modeProfiles: recordProfiles };
    const txMode = primaryOf(copy, recordProfiles);
    // The record is named and keyed by its digital mode, or by its main mode when analogue only.
    const named =
      recordProfiles.find((profile) => profile.mode === 'dmr' || profile.mode === 'nxdn') ??
      recordProfiles.find((profile) => profile.mode === txMode) ??
      recordProfiles[0]!;
    return {
      sourceChannelId: channel.id,
      key: expansionWireKey(channel.id, named.mode),
      wireName: applyWireNameLimits(
        `${baseWireName}${modeExportNameSuffix(named.mode)}`,
        channel,
        reserved,
        options,
        profileId,
        warnings,
        true,
        isOverride,
      ),
      mode: named.mode,
      modeProfile: named,
      ...contactFields(named),
      rowKind: 'lean' as const,
      recordProfiles,
      txMode,
    };
  });
}

/**
 * Expand every assembled channel into the radio records the target holds.
 * Rows come back in write order; the caller applies the build's per-row exclusions.
 */
export function expandChannelsForTarget(args: ExpandChannelsForTargetArgs): TargetChannelRow[] {
  const { assembled, radioTargetId, options } = args;
  const library = args.library ?? { talkGroups: [], digitalContacts: [] };
  const warnings = args.warnings ?? [];
  const rule = channelRecordRuleForTarget(radioTargetId);

  if (rule === 'mixedWithTalkGroupFanOut') {
    return expandAllMxNChannels({
      assembled,
      library,
      radioTargetId,
      options,
      warnings,
      resolveSiteWireName: args.resolveSiteWireName,
    });
  }

  const profileId = options?.profileId ?? assembled.profileId;
  const reserved = new Set<string>();
  const nameOf = args.resolveWireName ?? defaultWireName;
  const rows: TargetChannelRow[] = [];
  for (const row of assembled.channels) {
    if (rule === 'onePerMode') {
      rows.push(...onePerModeRows(row, options, profileId, reserved, warnings, radioTargetId));
    } else if (rule === 'dmrNxdnSplit') {
      rows.push(
        ...dmrNxdnSplitRows(
          row,
          nameOf(row),
          options,
          profileId,
          reserved,
          warnings,
          args.nxdn ?? true,
        ),
      );
    } else {
      rows.push(mixedRow(row.entity, nameOf(row)));
    }
  }
  return rows;
}
