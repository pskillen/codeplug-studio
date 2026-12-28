import { buildChannelBehaviourContext } from '@core/import-export/channelBehaviourDefaults/index.ts';
import { buildZoneBehaviourContext } from '@core/import-export/zoneBehaviourDefaults/index.ts';
import { DEFAULT_CHANNEL_EXPORT_NAME_MODE } from '@core/domain/channelNaming.ts';
import {
  DEFAULT_DIGITAL_CONTACT_EXPORT_NAME_MODE,
  DEFAULT_MULTI_TG_EXPORT_NAME_MODE,
} from '@core/import-export/types.ts';
import type { BuildExportSettings, RadioBuild } from '@core/models/radioBuild.ts';
import type { CpsExportOptions, FormatExportDefaults } from '@core/import-export/types.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import { getFormatExportDefaults } from '@core/import-export/registry.ts';

export const DEFAULT_BUILD_EXPORT_SETTINGS: Required<
  Pick<
    BuildExportSettings,
    | 'shortenNames'
    | 'nameModeOverride'
    | 'useChannelAbbreviation'
    | 'useTalkGroupAbbreviation'
    | 'exportZoneDerivedScanLists'
    | 'multiTalkGroupExportNameMode'
    | 'digitalContactExportNameMode'
    | 'expandRxGroupListMembers'
  >
> = {
  shortenNames: true,
  nameModeOverride: DEFAULT_CHANNEL_EXPORT_NAME_MODE,
  useChannelAbbreviation: true,
  useTalkGroupAbbreviation: true,
  exportZoneDerivedScanLists: true,
  multiTalkGroupExportNameMode: DEFAULT_MULTI_TG_EXPORT_NAME_MODE,
  digitalContactExportNameMode: DEFAULT_DIGITAL_CONTACT_EXPORT_NAME_MODE,
  expandRxGroupListMembers: 'all',
};

function storedToCpsOptions(stored: BuildExportSettings): CpsExportOptions {
  const options: CpsExportOptions = {};
  if (stored.shortenNames !== undefined) options.shortenNames = stored.shortenNames;
  if (stored.maxNameLength !== undefined && stored.maxNameLength !== null) {
    options.maxNameLength = stored.maxNameLength;
  }
  if (stored.nameModeOverride !== undefined) options.nameModeOverride = stored.nameModeOverride;
  if (stored.useChannelAbbreviation !== undefined) {
    options.useChannelAbbreviation = stored.useChannelAbbreviation;
  }
  if (stored.useTalkGroupAbbreviation !== undefined) {
    options.useTalkGroupAbbreviation = stored.useTalkGroupAbbreviation;
  }
  if (stored.exportZoneDerivedScanLists !== undefined) {
    options.exportZoneDerivedScanLists = stored.exportZoneDerivedScanLists;
  }
  if (stored.multiTalkGroupExportNameMode !== undefined) {
    options.multiTalkGroupExportNameMode = stored.multiTalkGroupExportNameMode;
  }
  if (stored.digitalContactExportNameMode !== undefined) {
    options.digitalContactExportNameMode = stored.digitalContactExportNameMode;
  }
  if (stored.expandModes !== undefined) options.expandModes = stored.expandModes;
  if (stored.expandRxGroupLists !== undefined) {
    options.expandRxGroupLists = stored.expandRxGroupLists;
  }
  if (stored.expandRxGroupListMembers !== undefined) {
    options.expandRxGroupListMembers = stored.expandRxGroupListMembers;
  }
  if (stored.exportScratchChannels !== undefined) {
    options.exportScratchChannels = stored.exportScratchChannels;
  }
  if (stored.defaultScanInclusion !== undefined) {
    options.defaultScanInclusion = stored.defaultScanInclusion;
  }
  if (stored.scanListLookBackASeconds !== undefined) {
    options.scanListLookBackASeconds = stored.scanListLookBackASeconds;
  }
  if (stored.scanListLookBackBSeconds !== undefined) {
    options.scanListLookBackBSeconds = stored.scanListLookBackBSeconds;
  }
  if (stored.scanListDropoutDelaySeconds !== undefined) {
    options.scanListDropoutDelaySeconds = stored.scanListDropoutDelaySeconds;
  }
  if (stored.scanListDwellTimeSeconds !== undefined) {
    options.scanListDwellTimeSeconds = stored.scanListDwellTimeSeconds;
  }
  if (stored.cpsDualBankDirectory !== undefined) {
    options.cpsDualBankDirectory = stored.cpsDualBankDirectory;
  }
  return options;
}

function applyFormatExportDefaults(defaults: FormatExportDefaults): CpsExportOptions {
  return {
    defaultScanInclusion: defaults.defaultScanInclusion,
    ...(defaults.expandModes !== undefined ? { expandModes: defaults.expandModes } : {}),
    ...(defaults.expandRxGroupLists !== undefined
      ? { expandRxGroupLists: defaults.expandRxGroupLists }
      : {}),
    ...(defaults.exportZoneDerivedScanLists !== undefined
      ? { exportZoneDerivedScanLists: defaults.exportZoneDerivedScanLists }
      : {}),
    ...(defaults.exportScratchChannels !== undefined
      ? { exportScratchChannels: defaults.exportScratchChannels }
      : {}),
    ...(defaults.channelWireNameBase !== undefined
      ? { channelWireNameBase: defaults.channelWireNameBase }
      : {}),
  };
}

/**
 * Merge format defaults, build-stored settings, and runtime overrides for export.
 * `formatId` comes from the egress path (build no longer carries `formatId`/`profileId`, #654).
 * Pass `options.profileId` (usually the active egress profile) so wire-name shortening
 * can resolve profile limits — without it, CHIRP/etc. skip shortening.
 *
 * `library` carries the library-wide channel and zone defaults. It is required so that a caller
 * cannot drop that layer by accident; pass `null` only where no library default can matter.
 */
export function mergeExportOptions(
  build: RadioBuild,
  formatId: string,
  options: CpsExportOptions | undefined,
  library: Pick<LibrarySlice, 'channelDefaults' | 'zoneDefaults'> | null,
): CpsExportOptions {
  const formatDefaults = getFormatExportDefaults(formatId, options?.profileId);
  const stored = build.exportSettings ?? {};
  return {
    shortenNames: DEFAULT_BUILD_EXPORT_SETTINGS.shortenNames,
    nameModeOverride: DEFAULT_BUILD_EXPORT_SETTINGS.nameModeOverride,
    useChannelAbbreviation: DEFAULT_BUILD_EXPORT_SETTINGS.useChannelAbbreviation,
    useTalkGroupAbbreviation: DEFAULT_BUILD_EXPORT_SETTINGS.useTalkGroupAbbreviation,
    exportZoneDerivedScanLists: DEFAULT_BUILD_EXPORT_SETTINGS.exportZoneDerivedScanLists,
    multiTalkGroupExportNameMode: DEFAULT_BUILD_EXPORT_SETTINGS.multiTalkGroupExportNameMode,
    digitalContactExportNameMode: DEFAULT_BUILD_EXPORT_SETTINGS.digitalContactExportNameMode,
    expandRxGroupListMembers: DEFAULT_BUILD_EXPORT_SETTINGS.expandRxGroupListMembers,
    ...applyFormatExportDefaults(formatDefaults),
    ...storedToCpsOptions(stored),
    ...options,
    profileId: options?.profileId,
    contactOverrides: options?.contactOverrides ?? build.contactOverrides,
    channelOverrides: options?.channelOverrides ?? build.channelOverrides,
    channelBehaviourContext: buildChannelBehaviourContext(library?.channelDefaults, stored),
    zoneBehaviourContext: buildZoneBehaviourContext(library?.zoneDefaults, stored),
  };
}
