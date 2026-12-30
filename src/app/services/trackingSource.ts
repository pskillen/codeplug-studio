import type { Satellite } from '@core/models/satellite.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import { kepsWriteChecks } from './satelliteKepsWriteAdapters.ts';

export interface TrackingBuild {
  build: Pick<RadioBuild, 'id' | 'name' | 'satelliteOverrides'>;
  egress: { profileId: string };
}

/** Use only actual preview slots. An empty slot still identifies an eligible orbit. */
export function buildTrackingRows(rows: Satellite[], { build, egress }: TrackingBuild) {
  const { entries } = kepsWriteChecks(egress.profileId, rows, build.satelliteOverrides);
  const pairs = new Map<string, Set<string>>();
  for (const { satelliteId, transmitterId } of entries) {
    const ids = pairs.get(satelliteId) ?? new Set<string>();
    if (transmitterId) ids.add(transmitterId);
    pairs.set(satelliteId, ids);
  }
  return rows.flatMap((row) => {
    const ids = pairs.get(row.id);
    return ids ? [{ ...row, transmitters: row.transmitters.filter((tx) => ids.has(tx.id)) }] : [];
  });
}
