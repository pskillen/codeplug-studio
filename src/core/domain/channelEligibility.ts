import { channelDisplayLabel } from './channelNaming.ts';
import type { Channel } from '@core/models/library.ts';
import type { ChannelMode } from '@core/models/libraryTypes.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import { reconcilePrimaryMode } from '@core/domain/modeProfiles.ts';
import {
  getRadioRfCapabilities,
  type RadioFrequencyRange,
  type RadioRfCapabilities,
} from '@core/radio-targets/rfCapabilities.ts';
import { pushGeneralInfoWarning, type ExportWarning } from '@core/import-export/exportWarning.ts';

export type ChannelIneligibilityReason = 'unsupported-mode' | 'out-of-range';

export interface ChannelEligibilityOptions {
  /** When true (default), channels outside supported frequency ranges are ineligible. */
  hideOutsideFrequencyRange?: boolean;
}

const DEFAULT_OPTIONS: Required<ChannelEligibilityOptions> = {
  hideOutsideFrequencyRange: true,
};

function resolveOptions(options?: ChannelEligibilityOptions): Required<ChannelEligibilityOptions> {
  return {
    hideOutsideFrequencyRange:
      options?.hideOutsideFrequencyRange ?? DEFAULT_OPTIONS.hideOutsideFrequencyRange,
  };
}

/** Modes on the channel that the radio target supports. */
export function supportedChannelModes(channel: Channel, caps: RadioRfCapabilities): ChannelMode[] {
  const supported = new Set(caps.supportedModes);
  return channel.modeProfiles.map((profile) => profile.mode).filter((mode) => supported.has(mode));
}

function rxFrequencyMhz(channel: Channel): number | null {
  if (channel.rxFrequency == null) return null;
  return channel.rxFrequency / 1_000_000;
}

/**
 * Exported for reuse by other eligibility checks that need the same plain numeric
 * band-membership test without the channel-specific wrapping semantics below (e.g.
 * satellite uplink/downlink frequency gating — `satelliteCapability.ts`).
 */
export function frequencyInRange(mhz: number, band: RadioFrequencyRange): boolean {
  return mhz >= band.minMhz && mhz <= band.maxMhz;
}

function channelMatchesFrequencyRange(
  channel: Channel,
  band: RadioFrequencyRange,
  eligibleModes: readonly ChannelMode[],
): boolean {
  const bandModes = new Set(band.modes);
  const overlappingModes = eligibleModes.filter((mode) => bandModes.has(mode));
  if (overlappingModes.length === 0) return false;

  const rxMhz = rxFrequencyMhz(channel);
  if (rxMhz == null) return false;
  return frequencyInRange(rxMhz, band);
}

export function getChannelIneligibilityReason(
  channel: Channel,
  radioTargetId: string,
  options?: ChannelEligibilityOptions,
): ChannelIneligibilityReason | null {
  const caps = getRadioRfCapabilities(radioTargetId);
  if (!caps) return null;

  const resolved = resolveOptions(options);
  const eligibleModes = supportedChannelModes(channel, caps);
  if (eligibleModes.length === 0) return 'unsupported-mode';

  if (!resolved.hideOutsideFrequencyRange) return null;

  const matchesBand = caps.frequencyRanges.some((band) =>
    channelMatchesFrequencyRange(channel, band, eligibleModes),
  );
  if (!matchesBand) return 'out-of-range';

  return null;
}

export function channelEligibleForRadio(
  channel: Channel,
  radioTargetId: string,
  options?: ChannelEligibilityOptions,
): boolean {
  return getChannelIneligibilityReason(channel, radioTargetId, options) == null;
}

export function resolveChannelEligibilityOptions(build: RadioBuild): ChannelEligibilityOptions {
  return {
    hideOutsideFrequencyRange: build.exportSettings?.hideChannelsOutsideFrequencyRange !== false,
  };
}

export function isChannelEligibleForBuild(channel: Channel, build: RadioBuild): boolean {
  return channelEligibleForRadio(
    channel,
    build.radioTargetId,
    resolveChannelEligibilityOptions(build),
  );
}

/** Build-scoped channel list for Radio Build pages (modes + optional frequency gate). */
export function filterChannelsEligibleForBuild(
  build: RadioBuild,
  channels: readonly Channel[],
): Channel[] {
  return channels.filter((channel) => isChannelEligibleForBuild(channel, build));
}

export function filterChannelIdsEligibleForBuild(
  build: RadioBuild,
  channelIds: readonly string[],
  channelById: ReadonlyMap<string, Channel>,
): string[] {
  return channelIds.filter((id) => {
    const channel = channelById.get(id);
    return channel != null && isChannelEligibleForBuild(channel, build);
  });
}

/** Channels skipped by RF eligibility (not excluded by build override). */
export function listIneligibleChannels(
  build: RadioBuild,
  channels: readonly Channel[],
  options?: ChannelEligibilityOptions,
): { channel: Channel; reason: ChannelIneligibilityReason }[] {
  const resolved = resolveOptions(options ?? resolveChannelEligibilityOptions(build));
  const ineligible: { channel: Channel; reason: ChannelIneligibilityReason }[] = [];
  for (const channel of channels) {
    const reason = getChannelIneligibilityReason(channel, build.radioTargetId, resolved);
    if (reason) ineligible.push({ channel, reason });
  }
  return ineligible;
}

export function channelDroppedModesWarning(
  channelLabel: string,
  modes: readonly ChannelMode[],
): string {
  return `Channel "${channelLabel}": left out unsupported mode(s) for this radio: ${modes.join(', ')}`;
}

/**
 * Strip mode profiles the radio target cannot carry. Targets without an RF row are unchanged.
 * Reconciles `primaryMode` to a surviving profile when the library primary was dropped.
 */
export function projectChannelForRadioTarget(
  channel: Channel,
  radioTargetId: string,
): { entity: Channel; droppedModes: ChannelMode[] } {
  const caps = getRadioRfCapabilities(radioTargetId);
  if (!caps) {
    return { entity: channel, droppedModes: [] };
  }
  const supported = new Set(caps.supportedModes);
  const keptProfiles = channel.modeProfiles.filter((profile) => supported.has(profile.mode));
  const droppedModes = channel.modeProfiles
    .filter((profile) => !supported.has(profile.mode))
    .map((profile) => profile.mode);
  if (droppedModes.length === 0) {
    return { entity: channel, droppedModes: [] };
  }
  return {
    entity: {
      ...channel,
      modeProfiles: keptProfiles,
      primaryMode: reconcilePrimaryMode(channel.primaryMode ?? null, keptProfiles),
    },
    droppedModes,
  };
}

function identity(channel: Channel) {
  return { channelId: channel.id, label: channelDisplayLabel(channel) };
}

export function collectPartialModeDropWarnings(
  radioTargetId: string,
  channels: readonly Channel[],
  options?: ChannelEligibilityOptions,
): ExportWarning[] {
  const warnings: ExportWarning[] = [];
  for (const channel of channels) {
    if (!channelEligibleForRadio(channel, radioTargetId, options)) continue;
    const { entity, droppedModes } = projectChannelForRadioTarget(channel, radioTargetId);
    if (droppedModes.length > 0) {
      pushGeneralInfoWarning(warnings, channelDroppedModesWarning(channel.name, droppedModes), {
        type: 'modes',
        channel: identity(channel),
        kept: entity.modeProfiles.map((p) => p.mode),
        dropped: droppedModes,
      });
    }
  }
  return warnings;
}

export function formatChannelEligibilityWarning(
  skipped: readonly { channel: Channel; reason: ChannelIneligibilityReason }[],
): ExportWarning[] {
  if (skipped.length === 0) return [];
  const byReason = {
    'unsupported-mode': skipped.filter((row) => row.reason === 'unsupported-mode'),
    'out-of-range': skipped.filter((row) => row.reason === 'out-of-range'),
  };
  const warnings: ExportWarning[] = [];
  if (byReason['unsupported-mode'].length > 0) {
    const names = byReason['unsupported-mode'].map((row) => row.channel.name).join(', ');
    pushGeneralInfoWarning(
      warnings,
      `Skipping ${byReason['unsupported-mode'].length} channel(s) with unsupported mode(s): ${names}`,
      {
        type: 'excluded',
        reason: 'unsupported-mode',
        channels: byReason['unsupported-mode'].map((row) => identity(row.channel)),
      },
    );
  }
  if (byReason['out-of-range'].length > 0) {
    const names = byReason['out-of-range'].map((row) => row.channel.name).join(', ');
    pushGeneralInfoWarning(
      warnings,
      `Skipping ${byReason['out-of-range'].length} channel(s) outside supported frequency range: ${names}`,
      {
        type: 'excluded',
        reason: 'out-of-range',
        channels: byReason['out-of-range'].map((row) => identity(row.channel)),
      },
    );
  }
  return warnings;
}

export type ChannelBuildStatus =
  | { kind: 'included'; wireName: string | null }
  | { kind: 'excluded' }
  | { kind: ChannelIneligibilityReason };

/**
 * Whether one channel reaches a build: excluded by the build's own override, ruled out by the
 * radio's modes or frequency ranges, or included (with the build's wire-name override, if any).
 */
export function channelStatusInBuild(channel: Channel, build: RadioBuild): ChannelBuildStatus {
  const override = build.channelOverrides.find((o) => o.libraryEntityId === channel.id);
  if (override?.excluded) return { kind: 'excluded' };
  const reason = getChannelIneligibilityReason(
    channel,
    build.radioTargetId,
    resolveChannelEligibilityOptions(build),
  );
  if (reason) return { kind: reason };
  return { kind: 'included', wireName: override?.wireName?.trim() || null };
}
