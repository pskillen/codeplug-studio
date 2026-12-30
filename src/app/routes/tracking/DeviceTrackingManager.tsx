import { useState } from 'react';
import { Group, Stack } from '@mantine/core';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { isSatelliteTracked } from '@core/domain/satellite/satelliteSelection.ts';
import {
  reviewSpacecraft,
  type SpacecraftEdit,
  type SpacecraftSnapshot,
} from '@core/domain/satellite/spacecraftEdit.ts';
import type { Satellite } from '@core/models/satellite.ts';
import type { IndexedDbProjectPersistence } from '@integrations/persistence/index.ts';
import { useProjects } from '@app/state/useProjects.ts';
import { useLibrary } from '@app/state/useLibrary.ts';
import { orbitAge, useOrbitAge } from '@app/hooks/useOrbitAge.ts';
import LibraryInventoryHeader from '@app/components/library/LibraryInventoryHeader.tsx';
import classes from '@app/components/library/LibraryInventoryPage.module.css';
import { Button, Checkbox, DesignSystemV2Provider, Panel } from '@app/components/v2/index.ts';
import { SatelliteCatalogue } from '../library/lists/SatelliteCatalogue.tsx';
import { useNowTick } from './useNowTick.ts';

export default function DeviceTrackingManager() {
  const { activeProject, trackingStore } = useProjects();
  const { library, loading } = useLibrary();
  const { state } = useLocation();
  const back =
    typeof state?.returnTo === 'string' && /^\/tracking(?:\?|\/satellites\/|$)/.test(state.returnTo)
      ? state.returnTo
      : '/tracking';
  if (!trackingStore || !activeProject) return <p role="alert">Device list unavailable.</p>;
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
          <DeviceRows
            store={trackingStore}
            snapshot={{
              projectId: activeProject.projectId,
              projectRevision: activeProject.revision,
              rows: library.satellites,
              builds: [],
              paths: [],
            }}
          />
        )}
      </div>
    </DesignSystemV2Provider>
  );
}

function DeviceRows({
  store,
  snapshot,
}: {
  store: IndexedDbProjectPersistence;
  snapshot: SpacecraftSnapshot;
}) {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const { thresholdDays } = useOrbitAge();
  const now = useNowTick(60000);
  const focus = params.get('focus');
  const action = params.get('action');
  const { rows, projectId } = snapshot;
  const [selectedIds, setSelection] = useState<Set<string>>(new Set());
  const [review, setReview] = useState(() => {
    if (!focus || !rows.some((row) => row.id === focus)) return null;
    if (action === 'remove')
      return reviewSpacecraft(snapshot, new Set([focus]), { scope: 'delete' });
    if (action === 'track')
      return reviewSpacecraft(snapshot, new Set([focus]), { scope: 'track', enabled: false });
    return null;
  });
  const [undo, setUndo] = useState<SpacecraftEdit | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function apply(edit: SpacecraftEdit) {
    setBusy(true);
    setError('');
    try {
      const inverse = await store.applySpacecraftEdit(edit);
      setUndo(edit === undo ? null : inverse);
      if (!inverse) setError('Your list has changed. Review the latest spacecraft and try again.');
      setSelection(new Set());
      setReview(null);
    } catch {
      setError('Could not save this change. Review the list and try again.');
    } finally {
      setBusy(false);
    }
  }
  const ordered = [...rows].sort(
    (a, b) => Number(b.id === focus) - Number(a.id === focus) || a.name.localeCompare(b.name),
  );
  const age = (row: Satellite) => orbitAge(row.epoch, now, thresholdDays);
  const stale = ordered.filter((row) => age(row).kind === 'stale');
  const selection = new Set(stale.filter((row) => selectedIds.has(row.id)).map((row) => row.id));
  const unknown = ordered.filter((row) => age(row).kind === 'unknown');
  const current = ordered.filter((row) => age(row).kind === 'current');
  const showStale = params.get('stale') === '1';
  function toggleStale() {
    const next = new URLSearchParams(params);
    if (showStale) next.delete('stale');
    else next.set('stale', '1');
    setSelection(new Set());
    setParams(next, { replace: true, state });
  }
  function item(row: Satellite) {
    const { days } = age(row);
    return (
      <Group key={row.id} justify="space-between" gap="xs">
        <label>
          <Checkbox
            checked={isSatelliteTracked(row)}
            disabled={busy || !!review}
            onCheckedChange={(enabled) =>
              void apply(
                reviewSpacecraft(snapshot, new Set([row.id]), { scope: 'track', enabled }).edit,
              )
            }
          />{' '}
          Track {row.name} · {row.noradId}
          <small> · {days === null ? 'Unknown age' : days + ' days old'}</small>
        </label>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || !!review}
          onClick={() =>
            setReview(reviewSpacecraft(snapshot, new Set([row.id]), { scope: 'delete' }))
          }
        >
          Remove
        </Button>
      </Group>
    );
  }
  const removing = review?.action.scope === 'delete';
  return (
    <Stack>
      {!review && (
        <Group gap="xs">
          <Button size="sm" variant="secondary" disabled={busy} onClick={toggleStale}>
            {showStale ? 'Show all' : 'Stale only (' + stale.length + ')'}
          </Button>
          {!showStale && (
            <SatelliteCatalogue projectId={projectId} rows={rows} deviceStore={store} />
          )}
        </Group>
      )}
      {error && <p role="alert">{error}</p>}
      {undo && !review && (
        <Group>
          <span role="status">Tracking list updated.</span>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void apply(undo)}>
            Undo
          </Button>
        </Group>
      )}
      {review && (
        <Panel
          title={
            removing
              ? 'Remove from this device?'
              : review.action.scope === 'track' && review.action.enabled
                ? 'Start tracking?'
                : 'Stop tracking?'
          }
          variant={removing ? 'danger' : 'default'}
        >
          <p>
            {review.changed.length} will change · {review.selected.length - review.changed.length}{' '}
            already match
          </p>
          <div style={{ maxHeight: 150, overflowY: 'auto' }}>
            {review.selected.map((row) => (
              <div key={row.id}>
                {row.name} · {row.noradId}
              </div>
            ))}
          </div>
          {removing && <p>Removes the saved orbits and frequencies from My tracking list.</p>}
          <Group>
            <Button
              size="sm"
              disabled={busy || !review.changed.length}
              onClick={() => void apply(review.edit)}
            >
              {removing ? 'Confirm removal' : 'Apply changes'}
            </Button>
            <Button size="sm" disabled={busy} variant="secondary" onClick={() => setReview(null)}>
              Cancel
            </Button>
          </Group>
        </Panel>
      )}
      {showStale && !stale.length && <p role="status">No stale spacecraft in My tracking list.</p>}
      {!showStale && !rows.length && <p>Browse the catalogue to add your first spacecraft.</p>}
      {!showStale && !!current.length && (
        <Panel title={'Current orbits (' + current.length + ')'} collapsible>
          <Stack gap="xs">{current.map(item)}</Stack>
        </Panel>
      )}
      {!!stale.length && (
        <Panel
          title={'Stale orbits (' + stale.length + ')'}
          sub={'At least ' + thresholdDays + ' days old. Pass times may be inaccurate.'}
          collapsible={!showStale}
          defaultCollapsed={!stale.some((row) => row.id === focus)}
        >
          <Stack gap="sm">
            <Group gap="xs">
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || !!review}
                onClick={() => setSelection(new Set(stale.map((row) => row.id)))}
              >
                {showStale ? 'Select all matches' : 'Select all stale'} ({stale.length})
              </Button>
              {!!selection.size && !review && (
                <>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      setReview(
                        reviewSpacecraft(snapshot, selection, { scope: 'track', enabled: true }),
                      )
                    }
                  >
                    Start tracking
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      setReview(
                        reviewSpacecraft(snapshot, selection, { scope: 'track', enabled: false }),
                      )
                    }
                  >
                    Stop tracking
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                      setReview(reviewSpacecraft(snapshot, selection, { scope: 'delete' }))
                    }
                  >
                    Remove selected ({selection.size})
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setSelection(new Set())}>
                    Clear selection
                  </Button>
                </>
              )}
            </Group>
            {stale.map((row) => (
              <div
                key={row.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'auto 1fr',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <Checkbox
                  aria-label={'Select ' + row.name}
                  disabled={busy || !!review}
                  checked={selection.has(row.id)}
                  onCheckedChange={(checked) => {
                    const next = new Set(selection);
                    if (checked) next.add(row.id);
                    else next.delete(row.id);
                    setSelection(next);
                  }}
                />
                {item(row)}
              </div>
            ))}
          </Stack>
        </Panel>
      )}
      {!showStale && !!unknown.length && (
        <Panel
          title={'Unknown orbit age (' + unknown.length + ')'}
          sub="Pass times may be inaccurate."
        >
          <Stack gap="xs">{unknown.map(item)}</Stack>
        </Panel>
      )}
    </Stack>
  );
}
