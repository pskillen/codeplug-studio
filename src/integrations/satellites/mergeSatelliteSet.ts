import type { ParsedTleEntry } from '@core/domain/tle/tleTypes.ts';
import { newSatellite } from '@core/domain/factories.ts';
import type { Satellite, SatelliteSource } from '@core/models/satellite.ts';

function latestByNorad(entries: readonly ParsedTleEntry[]) {
  const latest = new Map<number, ParsedTleEntry>();
  for (const entry of entries) {
    const current = latest.get(entry.noradId);
    const epoch = Date.parse(entry.epoch);
    if (Number.isFinite(epoch) && (!current || epoch > Date.parse(current.epoch))) {
      latest.set(entry.noradId, entry);
    }
  }
  return latest;
}

/** New catalogue rows exist only in memory until the operator chooses and confirms them. */
export function satelliteCandidates(
  saved: readonly Satellite[],
  incoming: readonly ParsedTleEntry[],
  source: SatelliteSource,
  projectId: string,
): Satellite[] {
  const latest = latestByNorad(incoming);
  for (const row of saved) latest.delete(row.noradId);
  return Array.from(latest.values(), (entry) =>
    newSatellite(projectId, entry.name, entry.noradId, {
      ...entry,
      source,
      enabled: false,
      tracked: false,
    }),
  );
}

/** Only saved rows, in library order. Unmodified rows keep their identity and revision. */
export function mergeSatelliteSet(
  existing: readonly Satellite[],
  incoming: readonly ParsedTleEntry[],
  source: SatelliteSource,
  projectId?: string,
) {
  const latest = latestByNorad(incoming);
  const missing: string[] = [];
  const older: string[] = [];
  let updated = 0;
  let unchanged = 0;
  const rows = existing.map((row) => {
    if (projectId !== undefined && row.projectId !== projectId)
      throw new Error('Satellite belongs to a different project.');
    const entry = latest.get(row.noradId);
    if (!entry) {
      missing.push(row.name);
      return row;
    }
    const delta = Date.parse(entry.epoch) - Date.parse(row.epoch);
    if (delta < 0) {
      older.push(row.name);
      return row;
    }
    if (delta === 0) {
      unchanged++;
      return row;
    }
    updated++;
    return { ...row, ...entry, name: row.name, source };
  });
  return { rows, updated, unchanged, missing, older };
}
