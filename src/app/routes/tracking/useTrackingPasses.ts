import { isSatelliteTracked } from '@core/domain/satellite/satelliteSelection.ts';
import { useEffect, useMemo, useState } from 'react';
import type { PassResult } from '@core/domain/satelliteTracking/types.ts';
import type { SatelliteTransmitter } from '@core/models/satelliteTransmitter.ts';
import { useLibrary } from '../../state/useLibrary.ts';
import { useTrackingSettings } from '../../state/useTrackingSettings.ts';
import { PASS_PREDICTION_DEBOUNCE_MS, requestSatellitePasses } from './usePassesForSatellite.ts';

/** Pass prediction row before frequency display fields are resolved for grid display/filtering. */
export interface SatellitePassBaseRow extends PassResult {
  satelliteId: string;
  satelliteName: string;
  epoch?: string;
  noradId: number;
  tleLine1: string;
  tleLine2: string;
  satelliteTransmitters: SatelliteTransmitter[];
}

export interface SatellitePassRow extends SatellitePassBaseRow {
  hasFrequencies: boolean;
  txDisplay: string;
  rxDisplay: string;
  txSortHz: number | null;
  rxSortHz: number | null;
}

export interface UseTrackingPassesResult {
  passes: SatellitePassBaseRow[];
  loading: boolean;
  error: string | null;
}

export const DEFAULT_WINDOW_HOURS = 12;

/**
 * Upcoming passes for every tracked satellite in the project library, over a
 * caller-supplied look-ahead window (hours from now). Defaults to
 * `DEFAULT_WINDOW_HOURS` (12h) when omitted.
 */
export function useTrackingPasses(
  windowHours: number = DEFAULT_WINDOW_HOURS,
): UseTrackingPassesResult {
  const { library } = useLibrary();
  const { settings } = useTrackingSettings();
  const [passes, setPasses] = useState<SatellitePassBaseRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [sweep, setSweep] = useState(0);
  // Keep an open dashboard useful beyond its original prediction window.
  useEffect(() => {
    const timer = setInterval(() => setSweep((previous) => previous + 1), 15 * 60_000);
    return () => clearInterval(timer);
  }, []);
  const [error, setError] = useState<string | null>(null);

  const trackedSatellites = useMemo(
    () => library.satellites.filter(isSatelliteTracked),
    [library.satellites],
  );
  const observerLocation = settings?.location ?? null;

  useEffect(() => {
    let cancelled = false;

    const timer = setTimeout(() => {
      const run = async () => {
        if (!observerLocation || trackedSatellites.length === 0) {
          if (!cancelled) {
            setPasses([]);
            setLoading(false);
            setError(null);
          }
          return;
        }

        setLoading(true);
        setError(null);
        // The worker clips rise/set at the sweep endpoints. Pad both so an active
        // LEO pass and one rising just before the end still have useful durations.
        const now = Date.now();
        const end = now + windowHours * 3600_000;
        const margin = 30 * 60_000;
        const fromAt = new Date(now - margin).toISOString();
        const toAt = new Date(end + margin).toISOString();
        const observer = { latDeg: observerLocation.lat, lonDeg: observerLocation.lon };

        try {
          const perSatellite = await Promise.all(
            trackedSatellites.map(async (satellite) => {
              const results = await requestSatellitePasses(
                satellite.tleLine1,
                satellite.tleLine2,
                observer,
                { fromAt, toAt },
              );
              return results
                .filter(
                  (result) => Date.parse(result.losAt) > now && Date.parse(result.aosAt) < end,
                )
                .map((result) => ({
                  ...result,
                  satelliteId: satellite.id,
                  satelliteName: satellite.name,
                  epoch: satellite.epoch,
                  noradId: satellite.noradId,
                  tleLine1: satellite.tleLine1,
                  tleLine2: satellite.tleLine2,
                  satelliteTransmitters: satellite.transmitters,
                }));
            }),
          );
          if (cancelled) return;
          setPasses(perSatellite.flat().sort((a, b) => a.aosAt.localeCompare(b.aosAt)));
        } catch (err) {
          if (cancelled) return;
          setPasses([]);
          setError(err instanceof Error ? err.message : 'Failed to compute satellite passes.');
        } finally {
          if (!cancelled) setLoading(false);
        }
      };
      void run();
    }, PASS_PREDICTION_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trackedSatellites, observerLocation, windowHours, sweep]);

  return {
    passes,
    loading,
    error,
  };
}
