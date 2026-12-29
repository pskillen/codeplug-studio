import type { BuildEntityOverride } from '@core/models/radioBuild.ts';
import type { Satellite } from '@core/models/satellite.ts';
import { overrideByEntityId, upsertOverride } from '../formatBuildOverrides.ts';

export function isSatelliteTracked(satellite: Satellite): boolean {
  return satellite.tracked ?? satellite.enabled;
}

/** Capture the old tracking choice before changing a legacy row's radio default. */
export function withSatelliteDefaults(
  satellite: Satellite,
  changes: Partial<Pick<Satellite, 'tracked' | 'enabled'>>,
): Satellite {
  return {
    ...satellite,
    enabled: changes.enabled ?? satellite.enabled,
    tracked: changes.tracked ?? isSatelliteTracked(satellite),
  };
}

export function withSatelliteSelection(
  overrides: readonly BuildEntityOverride[],
  id: string,
  choice: 'inherit' | 'include' | 'exclude',
): BuildEntityOverride[] {
  return upsertOverride([...overrides], id, {
    excluded: choice === 'exclude',
    forceInclude: choice === 'include',
  });
}

/** Keep pair order and leave mode, band, slot and orbit checks to the radio. */
export function effectiveWriteSatellites(
  satellites: readonly Satellite[],
  overrides?: readonly BuildEntityOverride[],
  options?: { deferPairExclusions?: boolean },
): Satellite[] {
  const byId = overrideByEntityId(overrides);
  function selected(id: string, fallback: boolean) {
    const override = byId.get(id);
    return !override?.excluded && (override?.forceInclude || fallback);
  }
  return satellites
    .filter((s) => selected(s.id, s.enabled))
    .map((s) => ({
      ...s,
      enabled: true,
      transmitters: s.transmitters.map((t) => {
        // Receive-only beacons and uplink-only data can be valid on some radios.
        const frequencies = [t.uplinkHz, t.downlinkHz].filter((hz) => hz !== null);
        const valid =
          frequencies.length > 0 && frequencies.every((hz) => Number.isFinite(hz) && hz > 0);
        // Some adapters decide orbit eligibility before excluding pairs from individual slots.
        const included =
          options?.deferPairExclusions && byId.get(t.id)?.excluded
            ? t.includeInWrite
            : selected(t.id, t.includeInWrite);
        return { ...t, includeInWrite: valid && !t.dismissed && included };
      }),
    }));
}
