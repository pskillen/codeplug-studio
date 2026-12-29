import type { Channel } from '@core/models/library.ts';
import type { CpsExportOptions } from '@core/import-export/types.ts';
import { buildScanContext, effectiveScanSkips } from '@core/import-export/scanInclusion/index.ts';
import type { AssembledBuild, LibrarySlice } from '@core/services/assemble.ts';
import {
  layoutEntry,
  scanMasterEnabled,
  scanMemberIds,
} from '@core/import-export/zoneDerivedScanLists/members.ts';
import {
  DEFAULT_SCAN_CARRIER_HZ,
  zoneScanCarrierWireName,
  type SyntheticScanCarrier,
} from '@core/import-export/zoneDerivedScanLists/carrier.ts';
import type { ExpandedMxNChannelRow } from '@core/import-export/channelExpansion/mxnExpandAll.ts';
import { SCAN_COL } from '../columns.ts';
import { DEFAULT_DM32_PROFILE_ID, getDm32Profile } from '../profiles.ts';
import { applyListWireNameLimits } from '@core/import-export/channelExpansion/listWireNames.ts';
import { DM32UV_LIMITS } from '@core/radios/baofeng/dm-32uv/limits.ts';

import { DM32_EMPTY_SCAN_LIST_NAME } from '@core/import-export/zoneDerivedScanLists/dm32EmptyScanFloor.ts';
import {
  pushGeneralWarning,
  pushMemberCapWarning,
  type ExportWarning,
} from '@core/import-export/exportWarning.ts';

export { DM32_EMPTY_SCAN_LIST_NAME };
export type { SyntheticScanCarrier } from '@core/import-export/zoneDerivedScanLists/carrier.ts';
export { DEFAULT_SCAN_CARRIER_HZ } from '@core/import-export/zoneDerivedScanLists/carrier.ts';

export interface ScanCsvRow {
  values: Record<string, string>;
}

export interface ZoneDerivedScanExport {
  scanRows: ScanCsvRow[];
  carriers: SyntheticScanCarrier[];
  /** Channel wire name → scan list name for Channels.csv `Scan List` column. */
  scanListByChannelWireName: Map<string, string>;
  /** Zone id → carrier wire name to prepend in Zones.csv member list. */
  carrierPrependByZoneId: Map<string, string>;
}

/** Floor Scan.csv row when zone-derived projection is empty (#564). No carrier; channels keep `Scan List` = None. */
export function dm32EmptyScanCsvFloorRow(firstChannelWireName?: string): ScanCsvRow {
  const members =
    firstChannelWireName != null && firstChannelWireName.length > 0
      ? `${firstChannelWireName}|`
      : '';
  return {
    values: {
      [SCAN_COL.number]: '1',
      [SCAN_COL.name]: DM32_EMPTY_SCAN_LIST_NAME,
      [SCAN_COL.ctcScanMode]: 'Detection CTC',
      [SCAN_COL.scanTxMode]: 'Last Actived Channel',
      [SCAN_COL.hangTime]: '5.0',
      [SCAN_COL.priorityChannel1]: 'None',
      [SCAN_COL.priorityChannel2]: 'None',
      [SCAN_COL.designedChannel]: 'None',
      [SCAN_COL.prioritySweepTime]: '500',
      [SCAN_COL.talkback]: '0',
      [SCAN_COL.channelMembers]: members,
    },
  };
}

/**
 * Baofeng DM-32 expects ≥1 scan list. Floor empty Scan.csv projections;
 * leave non-empty derivation unchanged. Pass first expanded wire name when available.
 */
export function ensureDm32ScanCsvFloor(
  scanExport: ZoneDerivedScanExport,
  firstChannelWireName?: string,
): ZoneDerivedScanExport {
  if (scanExport.scanRows.length > 0) return scanExport;
  return {
    ...scanExport,
    scanRows: [dm32EmptyScanCsvFloorRow(firstChannelWireName)],
  };
}

function expandedWireNamesForMembers(
  memberIds: string[],
  channelById: Map<string, Channel>,
  expansionByChannelId: Map<string, ExpandedMxNChannelRow[]>,
  options?: CpsExportOptions,
  projection?: Record<string, 'include' | 'skip'> | null,
): string[] {
  const scanContext = buildScanContext(
    options?.defaultScanInclusion != null
      ? { defaultScanInclusion: options.defaultScanInclusion }
      : undefined,
    { defaultScanInclusion: 'scan' },
  );
  const names: string[] = [];
  for (const channelId of memberIds) {
    const channel = channelById.get(channelId);
    if (!channel || effectiveScanSkips(channel, scanContext)) continue;
    for (const row of expansionByChannelId.get(channelId) ?? []) {
      // Parent-id skip already removed the channel from memberIds; projection-key skip
      // drops individual expanded wires (#570).
      if (projection?.[row.key] === 'skip') continue;
      names.push(row.wireName);
    }
  }
  return names;
}

/** Derive zone-based Scan.csv rows and carrier channels for DM32 export. */
export function deriveZoneDerivedScanLists(
  assembled: AssembledBuild,
  library: LibrarySlice,
  expansionByChannelId: Map<string, ExpandedMxNChannelRow[]>,
  options?: CpsExportOptions,
  warnings: ExportWarning[] = [],
): ZoneDerivedScanExport {
  const result: ZoneDerivedScanExport = {
    scanRows: [],
    carriers: [],
    scanListByChannelWireName: new Map(),
    carrierPrependByZoneId: new Map(),
  };

  if (!scanMasterEnabled(options)) return result;

  const layout = assembled.zoneGrouping;
  if (!layout) return result;

  const profileId = options?.profileId ?? assembled.profileId ?? DEFAULT_DM32_PROFILE_ID;
  const profile = getDm32Profile(profileId);
  const channelById = new Map(library.channels.map((channel) => [channel.id, channel]));
  const zoneById = new Map(library.zones.map((zone) => [zone.id, zone]));
  const reservedNames = new Set<string>();
  let rowNumber = 0;
  const maxLists = Math.min(profile.maxScanLists, DM32UV_LIMITS.CHANNEL_SCAN_LIST_ID_MAX);

  for (const assembledZone of assembled.zones) {
    const entry = layoutEntry(layout, assembledZone.zoneId);
    if (!entry?.exportScanList) continue;

    if (result.scanRows.length >= maxLists) {
      pushGeneralWarning(
        warnings,
        `Additional zone-derived scan list(s) skipped; channel scanListId supports at most ${maxLists} lists`,
        'Scan lists',
      );
      break;
    }

    const libraryZone = zoneById.get(assembledZone.zoneId);
    if (!libraryZone) continue;

    const memberIds = scanMemberIds(libraryZone, library.zones, {
      context: options?.zoneBehaviourContext,
      layoutEntry: entry,
    });
    const memberWireNames = expandedWireNamesForMembers(
      memberIds,
      channelById,
      expansionByChannelId,
      options,
      entry.scanMemberInclusion,
    );

    if (memberWireNames.length === 0) {
      pushGeneralWarning(
        warnings,
        `Zone "${assembledZone.wireName}" has no scan-eligible members; scan list skipped`,
        'Scan lists',
      );
      continue;
    }

    const scanListName = applyListWireNameLimits(
      assembledZone.wireName,
      reservedNames,
      options,
      profileId,
      warnings,
      'Scan list',
      profile.scanListNameLimit,
      Boolean(assembledZone.wireNameOverride?.trim()),
    );
    const truncated =
      memberWireNames.length > profile.scanListMembers
        ? memberWireNames.slice(0, profile.scanListMembers)
        : memberWireNames;

    if (truncated.length < memberWireNames.length) {
      pushMemberCapWarning(warnings, {
        capKind: 'zone-scan-list-truncated',
        label: assembledZone.wireName,
        count: profile.scanListMembers,
        cap: profile.scanListMembers,
        truncatedFrom: memberWireNames.length,
      });
    }

    const carrierWireName = zoneScanCarrierWireName(
      assembledZone.wireName,
      profileId,
      reservedNames,
      warnings,
    );
    reservedNames.add(carrierWireName);

    const carrierHz = entry.scanCarrierFrequencyHz ?? DEFAULT_SCAN_CARRIER_HZ;

    result.carriers.push({
      zoneId: assembledZone.zoneId,
      zoneName: assembledZone.wireName,
      wireName: carrierWireName,
      frequencyHz: carrierHz,
      scanListName,
    });
    result.carrierPrependByZoneId.set(assembledZone.zoneId, carrierWireName);

    result.scanListByChannelWireName.set(carrierWireName, scanListName);

    rowNumber += 1;
    result.scanRows.push({
      values: {
        [SCAN_COL.number]: String(rowNumber),
        [SCAN_COL.name]: scanListName,
        [SCAN_COL.ctcScanMode]: 'Detection CTC',
        [SCAN_COL.scanTxMode]: 'Last Actived Channel',
        [SCAN_COL.hangTime]: '5.0',
        [SCAN_COL.priorityChannel1]: 'None',
        [SCAN_COL.priorityChannel2]: 'None',
        [SCAN_COL.designedChannel]: carrierWireName,
        [SCAN_COL.prioritySweepTime]: '500',
        [SCAN_COL.talkback]: '0',
        [SCAN_COL.channelMembers]: truncated.join('|') + '|',
      },
    });
  }

  return result;
}
