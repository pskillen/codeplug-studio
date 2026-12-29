import { withSatelliteSelection } from '@core/domain/satellite/satelliteSelection.ts';
import type { BuildEntityOverride } from '@core/models/radioBuild.ts';
import type { Satellite } from '@core/models/satellite.ts';
import {
  kepsWriteChecks,
  type KepsWriteChecksResult,
} from '@app/services/satelliteKepsWriteAdapters.ts';

/** Only offer inherited secondary pairs. Repack to prove the saving and preserve every spacecraft. */
export function satelliteFit(
  profile: string,
  rows: readonly Satellite[],
  overrides: BuildEntityOverride[],
  result: KepsWriteChecksResult,
  now: Date,
) {
  const max = result.capacity?.max;
  if (max === undefined || result.eligible <= max || result.capacity?.nameScope !== 'transmitter')
    return null;
  const pinned = new Set(overrides.map((o) => o.libraryEntityId));
  const first = new Set<string>();
  const changes: string[] = [];
  let next = overrides;
  for (const entry of result.entries) {
    if (!first.has(entry.satelliteId)) {
      first.add(entry.satelliteId);
      continue;
    }
    if (!entry.transmitterId || pinned.has(entry.transmitterId)) continue;
    next = withSatelliteSelection(next, entry.transmitterId, 'exclude');
    changes.push(
      `${entry.satelliteName} · ${entry.transmitterLabel} (${entry.downlinkHz ?? '—'} Hz down)`,
    );
    if (changes.length === result.eligible - max) break;
  }
  if (!changes.length) return null;
  const after = kepsWriteChecks(profile, rows, next, now);
  if (after.eligible !== max || after.spacecraftCount !== result.spacecraftCount) return null;
  return { next, changes, count: after.eligible };
}
