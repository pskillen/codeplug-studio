import { pushGeneralWarning, type ExportWarning } from '@core/import-export/exportWarning.ts';
import { effectiveForbidTransmit } from '@core/import-export/channelBehaviourDefaults/index.ts';
import type { ChannelExportNameMode } from '@core/domain/channelNaming.ts';
import { channelPickForWireExport, composeChannelWireName } from '@core/domain/channelNaming.ts';
import type { AssembledChannel } from '@core/services/assemble.ts';
import { formatChirpSkipColumn } from '@core/import-export/scanInclusion/wire.ts';
import {
  buildScanContext,
  resolveChannelScanInclusionForExport,
  type ScanInclusionContext,
} from '@core/import-export/scanInclusion/resolve.ts';
import type { CpsExportOptions } from '@core/import-export/types.ts';
import { applyWireNameLimits } from '@core/import-export/channelExpansion/exportWireNames.ts';
import {
  getProfileExportLimits,
  profileNameLimit,
} from '@core/import-export/profileExportLimits.ts';
import { getChirpProfile } from './profiles.ts';
import {
  deriveChirpDuplexAndOffset,
  formatChirpFrequencyWire,
  formatChirpModeWire,
  formatChirpPowerWireForProfile,
  formatChirpToneColumns,
  formatChirpTStepWire,
  pickChirpAnalogueProfile,
} from './channelWire.ts';

/** CHIRP Memory defaults for blank / unused DTCS columns. */
const DEFAULT_DTCS_CODE = '023';
const DEFAULT_DTCS_POLARITY = 'NN';
const DEFAULT_CROSS_MODE = 'Tone->Tone';

export interface ChirpChannelWireOptions {
  reserved: Set<string>;
  maxNameLength: number;
  shortenNames: boolean;
  nameModeOverride?: ChannelExportNameMode;
  useChannelAbbreviation?: boolean;
  warnings?: ExportWarning[];
}

/**
 * Same value `resolveWireNames`/`resolveWireNamesFromOptions` use for the 'channel' kind
 * on this profile (`getProfileExportLimits('chirp', profileId).nameLengthChannel`, which is
 * `profile.nameLimit` under the hood) — sourced from the shared profile-limits lookup
 * instead of `getChirpProfile(...).nameLimit` directly, so this and the resolver can't
 * silently drift apart.
 */
export function effectiveMaxNameLength(
  options: CpsExportOptions | undefined,
  profileId: string,
): number {
  if (options?.maxNameLength != null) return options.maxNameLength;
  const limits = getProfileExportLimits('chirp', profileId);
  const limit = limits ? profileNameLimit(limits, 'channel') : null;
  return typeof limit === 'number' ? limit : getChirpProfile(profileId).nameLimit;
}

function channelWireName(
  row: AssembledChannel,
  profileId: string,
  options: ChirpChannelWireOptions,
  exportOptions?: CpsExportOptions,
): string {
  const pick = channelPickForWireExport(row.entity, {
    nameModeOverride: options.nameModeOverride,
  });
  const isOverride = Boolean(row.wireNameOverride?.trim());
  const base = isOverride ? row.wireName : composeChannelWireName(pick);

  if (!options.shortenNames) {
    if (base.length > options.maxNameLength) {
      if (options.warnings) {
        pushGeneralWarning(
          options.warnings,
          `Channel name "${base}" exceeds ${options.maxNameLength} characters`,
          'Names and descriptions',
        );
      }
    }
    if (!options.reserved.has(base)) {
      options.reserved.add(base);
    }
    return base;
  }

  return applyWireNameLimits(
    base,
    row.entity,
    options.reserved,
    exportOptions,
    exportOptions?.profileId ?? profileId,
    options.warnings ?? [],
    true,
    isOverride,
  );
}

/** Empty CHIRP memory row — preserves a blank slot at `location`. */
export function blankChirpMemoryRow(location: number): string[] {
  return [
    String(location),
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    DEFAULT_DTCS_CODE,
    DEFAULT_DTCS_POLARITY,
    DEFAULT_DTCS_CODE,
    DEFAULT_CROSS_MODE,
    '',
    formatChirpTStepWire(),
    '',
    '',
    '',
    '',
    '',
    '',
    '',
  ];
}

/** Map one assembled channel to a CHIRP CSV row (header order). */
export function channelToChirpRow(
  row: AssembledChannel,
  location: number,
  profileId: string,
  wireOptions: ChirpChannelWireOptions,
  scanContext: ScanInclusionContext,
  exportOptions?: CpsExportOptions,
): string[] {
  const channel = row.entity;
  const analogue = pickChirpAnalogueProfile(channel)!;
  const { duplex, offsetMhz } = deriveChirpDuplexAndOffset(
    channel.rxFrequency,
    channel.txFrequency,
    effectiveForbidTransmit(channel, exportOptions?.channelBehaviourContext),
  );
  const tones = formatChirpToneColumns(analogue.rxTone, analogue.txTone);
  const skip = formatChirpSkipColumn(
    resolveChannelScanInclusionForExport(channel, row.scanInclusionOverride, scanContext),
  );

  return [
    String(location),
    channelWireName(row, profileId, wireOptions, exportOptions),
    formatChirpFrequencyWire(channel.rxFrequency),
    duplex,
    offsetMhz.toFixed(6),
    tones.tone,
    tones.rToneFreq,
    tones.cToneFreq,
    tones.dtcsCode,
    tones.dtcsPolarity,
    tones.rxDtcsCode,
    tones.crossMode,
    formatChirpModeWire(analogue.mode, analogue.bandwidthKHz),
    formatChirpTStepWire(),
    skip,
    formatChirpPowerWireForProfile(channel.power, profileId),
    '',
    '',
    '',
    '',
    '',
  ];
}

export function buildChirpScanContext(exportOptions?: CpsExportOptions): ScanInclusionContext {
  return buildScanContext(
    exportOptions?.defaultScanInclusion
      ? { defaultScanInclusion: exportOptions.defaultScanInclusion }
      : undefined,
    { defaultScanInclusion: 'skip' },
  );
}
