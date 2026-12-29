import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import { useSatelliteKepsRefresh } from '../../../hooks/useSatelliteKepsRefresh.ts';
import { Button } from '../../v2/index.ts';

export function SatelliteWriteFixes({
  build,
  onChanged,
  onBusyChange,
}: {
  build: RadioBuild;
  egress: EgressPath;
  onChanged: (build: RadioBuild) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { refresh, refreshing, message, error } = useSatelliteKepsRefresh();
  async function update() {
    onBusyChange(true);
    try {
      await refresh();
      onChanged(build);
    } finally {
      onBusyChange(false);
    }
  }
  return (
    <>
      <Button variant="secondary" size="sm" disabled={refreshing} onClick={() => void update()}>
        {refreshing ? 'Updating…' : 'Update Keps'}
      </Button>
      {message ? <p role="status">{message}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </>
  );
}
