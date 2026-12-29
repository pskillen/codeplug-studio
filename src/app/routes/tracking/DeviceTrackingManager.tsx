import { useState } from 'react';
import { Group, Stack } from '@mantine/core';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  isSatelliteTracked,
  withSatelliteDefaults,
} from '@core/domain/satellite/satelliteSelection.ts';
import { useProjects } from '@app/state/useProjects.ts';
import { useLibrary } from '@app/state/useLibrary.ts';
import LibraryInventoryHeader from '@app/components/library/LibraryInventoryHeader.tsx';
import classes from '@app/components/library/LibraryInventoryPage.module.css';
import { Button, Checkbox, DesignSystemV2Provider } from '@app/components/v2/index.ts';
import { SatelliteCatalogue } from '../library/lists/SatelliteCatalogue.tsx';

export default function DeviceTrackingManager() {
  const { activeProjectId, trackingStore } = useProjects();
  const { library, loading } = useLibrary();
  const [params] = useSearchParams();
  const { state } = useLocation();
  const back =
    typeof state?.returnTo === 'string' && /^\/tracking(?:\?|\/satellites\/|$)/.test(state.returnTo)
      ? state.returnTo
      : '/tracking';
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await task();
      setRemoving('');
    } catch {
      setError('Could not save this change. Review the list and try again.');
    } finally {
      setBusy(false);
    }
  }
  if (!trackingStore || !activeProjectId) return <p role="alert">Device list unavailable.</p>;
  const focus = params.get('focus');
  const rows = library.satellites;
  return (
    <DesignSystemV2Provider>
      <div className={classes.page}>
        <LibraryInventoryHeader
          title="My tracking list"
          subtitle="Saved on this device only. Track controls which spacecraft appear in predictions."
          actions={<Link to={back}>Back to tracking</Link>}
        />
        {loading ? (
          <p role="status">Loading spacecraft…</p>
        ) : (
          <Stack>
            <SatelliteCatalogue
              projectId={activeProjectId}
              rows={rows}
              deviceStore={trackingStore}
            />
            {error && <p role="alert">{error}</p>}
            {!rows.length && <p>Browse the catalogue to add your first spacecraft.</p>}
            {[...rows]
              .sort(
                (a, b) =>
                  Number(b.id === focus) - Number(a.id === focus) || a.name.localeCompare(b.name),
              )
              .map((row) => (
                <Group key={row.id} justify="space-between" gap="xs">
                  <label>
                    <Checkbox
                      checked={isSatelliteTracked(row)}
                      disabled={busy}
                      onCheckedChange={(tracked) =>
                        void save(async () => {
                          const result = await trackingStore.putSatellite(
                            withSatelliteDefaults(row, { tracked }),
                            row.revision,
                          );
                          if (!result.ok) throw new Error('Changed spacecraft');
                        })
                      }
                    />{' '}
                    Track {row.name} · {row.noradId}
                  </label>
                  {removing === row.id ? (
                    <Group gap="xs">
                      <span>Remove {row.name} from this device?</span>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void save(() =>
                            trackingStore.deleteEntity(activeProjectId, 'satellite', row.id),
                          )
                        }
                      >
                        Confirm removal
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy}
                        variant="secondary"
                        onClick={() => setRemoving('')}
                      >
                        Cancel
                      </Button>
                    </Group>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => setRemoving(row.id)}
                    >
                      Remove
                    </Button>
                  )}
                </Group>
              ))}
          </Stack>
        )}
      </div>
    </DesignSystemV2Provider>
  );
}
