import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import type { Channel, ChannelModeProfile } from '@core/models/library.ts';
import type { ChannelMode } from '@core/models/libraryTypes.ts';
import type { CpsExportOptions } from '@core/import-export/types.ts';
import { applyWireNameLimits, composeExportWireName } from './exportWireNames.ts';
import { expansionWireKey, modeExportNameSuffix } from './modeExportSuffix.ts';

export { modeExportNameSuffix, expansionWireKey } from './modeExportSuffix.ts';

export interface ExpandedChannelWireRow {
  sourceChannelId: string;
  /** Override storage key — channel id or `${channelId}:${modeSuffix}` for expansion rows. */
  key: string;
  wireName: string;
  mode: ChannelMode;
  modeProfile: ChannelModeProfile;
}

/**
 * Expand one assembled channel into one or more export wire rows.
 * When `expandModes` is true and multiple mode profiles exist, emits per-mode suffixes.
 */
function modeProfileForChannel(channel: Channel): ChannelModeProfile {
  const profile = channel.modeProfiles[0];
  if (profile) return profile;
  return { mode: 'fm', squelch: null, rxTone: 'none', txTone: 'none', bandwidthKHz: null };
}

export function expandChannelWireRows(
  channel: Channel,
  baseWireName: string | undefined,
  expandModes = true,
  options?: CpsExportOptions,
  profileId?: string,
  reserved = new Set<string>(),
  warnings: ExportWarning[] = [],
  isOverride = false,
): ExpandedChannelWireRow[] {
  const composedBase = baseWireName?.trim() || composeExportWireName(channel, options);
  const profiles =
    channel.modeProfiles.length > 0 ? channel.modeProfiles : [modeProfileForChannel(channel)];

  if (!expandModes || profiles.length <= 1) {
    const profile = profiles[0]!;
    const wireName = applyWireNameLimits(
      composedBase,
      channel,
      reserved,
      options,
      profileId,
      warnings,
      true,
      isOverride,
    );
    return [
      {
        sourceChannelId: channel.id,
        key: channel.id,
        wireName,
        mode: profile.mode,
        modeProfile: profile,
      },
    ];
  }

  return profiles.map((profile) => {
    const suffix = modeExportNameSuffix(profile.mode);
    const candidate = `${composedBase}${suffix}`;
    const wireName = applyWireNameLimits(
      candidate,
      channel,
      reserved,
      options,
      profileId,
      warnings,
      true,
      isOverride,
      undefined,
      expansionWireKey(channel.id, profile.mode),
    );
    return {
      sourceChannelId: channel.id,
      key: expansionWireKey(channel.id, profile.mode),
      wireName,
      mode: profile.mode,
      modeProfile: profile,
    };
  });
}

/** Expand zone member channel ids to export wire names (multi-mode fan-out). */
export function expandZoneMemberWireNames(
  memberChannelIds: string[],
  channelById: Map<string, Channel>,
  wireNameByChannelId: Map<string, string>,
  expandModes = true,
  options?: CpsExportOptions,
  profileId?: string,
): string[] {
  const names: string[] = [];
  const reserved = new Set<string>();
  for (const channelId of memberChannelIds) {
    const channel = channelById.get(channelId);
    if (!channel) continue;
    const baseWireName = wireNameByChannelId.get(channelId);
    const rows = expandChannelWireRows(
      channel,
      baseWireName,
      expandModes,
      options,
      profileId,
      reserved,
    );
    for (const row of rows) {
      names.push(row.wireName);
    }
  }
  return names;
}

export function buildExpandedChannelWireMap(
  channels: Array<{ entity: Channel; wireName: string }>,
  expandModes = true,
  options?: CpsExportOptions,
  profileId?: string,
): Map<string, string> {
  const map = new Map<string, string>();
  const reserved = new Set<string>();
  const warnings: ExportWarning[] = [];
  for (const row of channels) {
    for (const expanded of expandChannelWireRows(
      row.entity,
      row.wireName,
      expandModes,
      options,
      profileId,
      reserved,
      warnings,
    )) {
      map.set(expanded.key, expanded.wireName);
      if (expanded.key === row.entity.id) {
        map.set(row.entity.id, expanded.wireName);
      }
    }
  }
  return map;
}
