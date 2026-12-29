import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { isSatelliteTracked } from '@core/domain/satellite/satelliteSelection.ts';
import type { Satellite } from '@core/models/satellite.ts';
import { buildTrackingRows, type TrackingBuild } from '@app/services/trackingSource.ts';

interface TrackingSourceValue {
  device: boolean;
  target?: TrackingBuild;
  manageTo: string;
  picker?: ReactNode;
}

export const TrackingSourceContext = createContext<TrackingSourceValue>({
  device: false,
  manageTo: '/library/satellite-keps?scope=track',
});

export function useTrackingSource() {
  return useContext(TrackingSourceContext);
}

export function useSourceRows(rows: Satellite[], includeUntracked = false) {
  const { target } = useTrackingSource();
  return useMemo(
    () =>
      target
        ? buildTrackingRows(rows, target)
        : includeUntracked
          ? rows
          : rows.filter(isSatelliteTracked),
    [rows, target, includeUntracked],
  );
}
