import type { ParsedTleEntry } from '@core/domain/tle/tleTypes.ts';
import { newSatellite } from '@core/domain/factories.ts';
import type { Satellite, SatelliteSource } from '@core/models/satellite.ts';

// Structural typing permits a full Satellite here. Only feed fields may cross the merge
// boundary, even when the caller supplies local IDs, preferences or transmitters.
function orbitalData(entry: ParsedTleEntry): ParsedTleEntry {
  return {
    name: entry.name,
    noradId: entry.noradId,
    tleLine1: entry.tleLine1,
    tleLine2: entry.tleLine2,
    epoch: entry.epoch,
    classification: entry.classification,
    inclinationDeg: entry.inclinationDeg,
    raanDeg: entry.raanDeg,
    eccentricity: entry.eccentricity,
    argPerigeeDeg: entry.argPerigeeDeg,
    meanAnomalyDeg: entry.meanAnomalyDeg,
    meanMotionRevPerDay: entry.meanMotionRevPerDay,
    bstar: entry.bstar,
    elementSetNumber: entry.elementSetNumber,
    revolutionNumber: entry.revolutionNumber,
  };
}

function latestByNorad(entries: readonly ParsedTleEntry[]) {
  const latest = new Map<number, ParsedTleEntry>();
  for (const entry of entries) {
    const current = latest.get(entry.noradId);
    const epoch = Date.parse(entry.epoch);
    if (Number.isFinite(epoch) && (!current || epoch > Date.parse(current.epoch))) {
      latest.set(entry.noradId, orbitalData(entry));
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
  const outcomes = new Map<string, 'missing' | 'older' | 'unchanged' | 'updated'>();
  const missing: string[] = [];
  const older: string[] = [];
  let updated = 0;
  let unchanged = 0;
  const rows = existing.map((row) => {
    if (projectId !== undefined && row.projectId !== projectId)
      throw new Error('Satellite belongs to a different project.');
    const entry = latest.get(row.noradId);
    if (!entry) {
      outcomes.set(row.id, 'missing');
      missing.push(row.name);
      return row;
    }
    const delta = Date.parse(entry.epoch) - Date.parse(row.epoch);
    if (delta < 0) {
      outcomes.set(row.id, 'older');
      older.push(row.name);
      return row;
    }
    if (delta === 0) {
      outcomes.set(row.id, 'unchanged');
      unchanged++;
      return row;
    }
    outcomes.set(row.id, 'updated');
    updated++;
    return { ...row, ...entry, name: row.name, source };
  });
  return { rows, outcomes, updated, unchanged, missing, older };
}
