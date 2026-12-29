import { parseTleBlock } from '@core/domain/tle/parseTle.ts';
import type { ParsedTleEntry, TleParseWarning } from '@core/domain/tle/tleTypes.ts';
import type { SatelliteSource } from '@core/models/satellite.ts';
import { fetchAmsatNasabareTle } from './amsatClient.ts';
import { fetchCelestrakAmateurTle } from './celestrakClient.ts';

export interface FetchSatelliteSetResult {
  source: SatelliteSource;
  entries: ParsedTleEntry[];
  warnings: TleParseWarning[];
}

/**
 * Fetch the amateur satellite TLE feed, trying CelesTrak first and falling
 * back to AMSAT if CelesTrak is unreachable or has no usable records.
 */
export async function fetchSatelliteSet(options?: {
  refresh?: boolean;
}): Promise<FetchSatelliteSetResult> {
  const warnings: TleParseWarning[] = [];
  try {
    const primary = parseTleBlock(await fetchCelestrakAmateurTle(options));
    if (primary.entries.length) return { source: 'celestrak', ...primary };
    warnings.push(...primary.warnings);
  } catch {
    // Try AMSAT on a transport error as well as an empty feed.
  }
  try {
    const fallback = parseTleBlock(await fetchAmsatNasabareTle(options));
    if (!fallback.entries.length) {
      throw new Error(
        'No usable satellite data from CelesTrak or AMSAT. The library is unchanged.',
      );
    }
    return {
      source: 'amsat',
      entries: fallback.entries,
      warnings: [...warnings, ...fallback.warnings],
    };
  } catch (error) {
    if (!warnings.length || !(error instanceof Error)) throw error;
    throw new Error(`CelesTrak reported a problem. ${warnings[0]!.message}. ${error.message}`, {
      cause: error,
    });
  }
}
