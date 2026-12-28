import type { CpsExportOptions } from '@core/import-export/types.ts';
import type { BuildExportSettings } from '@core/models/formatBuild.ts';
import type {
  EffectiveIncludeInZoneDerivedScanList,
  IncludeInZoneDerivedScanListOverride,
  ZoneBehaviourDefaults,
  ZoneScanMemberProjection,
} from '@core/models/zoneBehaviourDefaults.ts';
import { DEFAULT_ZONE_BEHAVIOUR_DEFAULTS } from '@core/models/zoneBehaviourDefaults.ts';

export type ZoneBehaviourResolutionLayer = 'library' | 'build' | 'member' | 'projection';

export interface ResolvedZoneBehaviourField<T> {
  value: T;
  layer: ZoneBehaviourResolutionLayer;
}

export interface ZoneBehaviourContext {
  libraryDefaults?: ZoneBehaviourDefaults;
  buildOverrides?: Pick<BuildExportSettings, 'defaultIncludeInZoneDerivedScanList'>;
}

export function libraryZoneBehaviourDefaults(
  defaults?: ZoneBehaviourDefaults | null,
): ZoneBehaviourDefaults {
  return defaults ?? DEFAULT_ZONE_BEHAVIOUR_DEFAULTS;
}

/** Migrate legacy boolean `includeInScanList` on zone members. */
export function includeInScanListFromLegacyBoolean(
  value: boolean,
): IncludeInZoneDerivedScanListOverride {
  return value ? 'default' : 'skip';
}

export function normalizeIncludeInScanListOverride(
  value: unknown,
): IncludeInZoneDerivedScanListOverride {
  if (value === false) return 'skip';
  if (value === true) return 'default';
  if (value === 'include' || value === 'skip' || value === 'default') return value;
  return 'default';
}

export interface ResolveIncludeInZoneDerivedScanListArgs {
  /** Member override; omit / `default` defers to build, then library. */
  memberOverride?: IncludeInZoneDerivedScanListOverride | null;
  channelId: string;
  context?: ZoneBehaviourContext;
  /** Per-exported-zone projection map from `ZoneGroupingZoneEntry.scanMemberInclusion`. */
  projection?: Record<string, ZoneScanMemberProjection> | null;
}

/**
 * The most specific setting that is set wins: the exported zone's own choice, then the zone
 * member's, then the build default, then the library default. The layer is the one that decided.
 */
export function resolveIncludeInZoneDerivedScanListWithLayer(
  args: ResolveIncludeInZoneDerivedScanListArgs,
): ResolvedZoneBehaviourField<EffectiveIncludeInZoneDerivedScanList> {
  const projected = args.projection?.[args.channelId];
  if (projected === 'include' || projected === 'skip') {
    return { value: projected, layer: 'projection' };
  }
  const member = args.memberOverride;
  if (member === 'include' || member === 'skip') return { value: member, layer: 'member' };
  const build = args.context?.buildOverrides?.defaultIncludeInZoneDerivedScanList;
  if (build !== undefined) return { value: build ? 'include' : 'skip', layer: 'build' };
  const library = libraryZoneBehaviourDefaults(args.context?.libraryDefaults);
  return { value: library.includeInZoneDerivedScanList ? 'include' : 'skip', layer: 'library' };
}

export function resolveEffectiveIncludeInZoneDerivedScanList(
  args: ResolveIncludeInZoneDerivedScanListArgs,
): EffectiveIncludeInZoneDerivedScanList {
  return resolveIncludeInZoneDerivedScanListWithLayer(args).value;
}

export function effectiveIncludeInZoneDerivedScanList(
  args: ResolveIncludeInZoneDerivedScanListArgs,
): boolean {
  return resolveEffectiveIncludeInZoneDerivedScanList(args) === 'include';
}

export function buildZoneBehaviourContext(
  libraryDefaults?: ZoneBehaviourDefaults | null,
  exportSettings?: BuildExportSettings,
): ZoneBehaviourContext {
  return {
    libraryDefaults: libraryDefaults ?? undefined,
    buildOverrides: exportSettings
      ? {
          defaultIncludeInZoneDerivedScanList: exportSettings.defaultIncludeInZoneDerivedScanList,
        }
      : undefined,
  };
}

/** Prefer merged export options; fall back to library defaults on the assembled slice. */
export function resolveZoneBehaviourContextForExport(
  assembled: { library?: { zoneDefaults?: ZoneBehaviourDefaults } },
  options?: Pick<CpsExportOptions, 'zoneBehaviourContext'>,
): ZoneBehaviourContext | undefined {
  if (options?.zoneBehaviourContext) return options.zoneBehaviourContext;
  if (assembled.library?.zoneDefaults !== undefined) {
    return buildZoneBehaviourContext(assembled.library.zoneDefaults);
  }
  return undefined;
}
