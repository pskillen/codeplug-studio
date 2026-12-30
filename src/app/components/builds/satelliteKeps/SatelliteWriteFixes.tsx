import { useEffect, useState } from 'react';
import type { Satellite } from '@core/models/satellite.ts';
import { persistence } from '@app/state/persistence.ts';
import { BuildSatelliteChoices, type SatelliteTarget } from './SatelliteChoices.tsx';

export function SatelliteWriteFixes(target: SatelliteTarget) {
  const [rows, setRows] = useState<Satellite[]>([]);
  const [error, setError] = useState(false);
  const projectId = target.build.projectId;
  useEffect(() => {
    let disposed = false;
    async function load() {
      try {
        const saved = await persistence.listSatellites(projectId);
        if (!disposed) {
          setRows(saved);
          setError(false);
        }
      } catch {
        if (!disposed) setError(true);
      }
    }
    void load();
    const unsubscribe = persistence.subscribe((change) => {
      if (change.projectId === projectId) void load();
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [projectId]);
  if (error)
    return <p role="alert">Could not load satellites. Reopen the write dialog to retry.</p>;
  return <BuildSatelliteChoices inline key={target.egress.id} rows={rows} target={target} />;
}
