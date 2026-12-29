import { mergeSatnogsTransmittersIntoSatellite } from '@core/domain/satnogs/mergeSatnogsTransmitters.ts';
import type { Satellite } from '@core/models/satellite.ts';
import { fetchSatelliteSet } from '@integrations/satellites/fetchSatelliteSet.ts';
import { satelliteCandidates } from '@integrations/satellites/mergeSatelliteSet.ts';
import { fetchSatnogsEnrichmentForNoradIds } from '@integrations/satellites/satnogsClient.ts';

/** Browse without loading transmitter data for the entire upstream catalogue. */
export async function browseSatelliteCatalogue(projectId: string, saved: readonly Satellite[]) {
  const { entries, source } = await fetchSatelliteSet();
  return satelliteCandidates(saved, entries, source, projectId);
}

/** Propose changes for one spacecraft. The caller owns confirmation and revision-checked save. */
export async function reviewSatelliteTransmitters(satellite: Satellite) {
  const { entries, failures } = await fetchSatnogsEnrichmentForNoradIds([satellite.noradId], {
    refresh: true,
  });
  if (failures.length) throw new Error(failures[0]!.message);
  const match = entries.find((entry) => entry.noradId === satellite.noradId);
  return mergeSatnogsTransmittersIntoSatellite(satellite, match?.transmitters ?? []);
}
