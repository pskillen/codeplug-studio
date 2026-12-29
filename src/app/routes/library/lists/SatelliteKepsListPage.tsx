import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Alert, Group, Stack } from '@mantine/core';
import type { Satellite } from '@core/models/satellite.ts';
import {
  isSatelliteTracked,
  withSatelliteDefaults,
} from '@core/domain/satellite/satelliteSelection.ts';
import { SatelliteChoices } from '@app/components/builds/satelliteKeps/SatelliteChoices.tsx';
import {
  loadKepsTargets,
  type BuildWriteTarget,
} from '@app/components/SatelliteKepsWriteTargetModal/loadKepsTargets.ts';
import { KepsWriteDialogLauncher } from '@app/components/SatelliteKepsWriteTargetModal/SatelliteKepsWriteTargetModal.tsx';
import KepsLastUpdated from '@app/components/library/KepsLastUpdated.tsx';
import EntityListRowDeleteAction from '@app/components/library/EntityListRowDeleteAction.tsx';
import LibraryInventoryHeader from '@app/components/library/LibraryInventoryHeader.tsx';
import { Button, Checkbox, DesignSystemV2Provider } from '@app/components/v2/index.ts';
import {
  isRadioSerialSupported,
  getRadioSerialUnsupportedMessage,
} from '@app/services/radioIoSession.ts';
import { persistence } from '@app/state/persistence.ts';
import { useListNameQuery } from '@app/hooks/useListNameQuery.ts';
import { useLibrary } from '@app/state/useLibrary.ts';
import { useProjects } from '@app/state/useProjects.ts';
import classes from '@app/components/library/LibraryInventoryPage.module.css';
import { SatelliteCatalogue } from './SatelliteCatalogue.tsx';
import styles from './SatelliteKepsListPage.module.css';

export default function SatelliteKepsListPage() {
  const { library, loading, projectId } = useLibrary();
  return (
    <DesignSystemV2Provider>
      <div className={classes.page}>
        {loading || !projectId ? (
          <LibraryInventoryHeader title="Satellites" subtitle="Loading library…" />
        ) : (
          <Inventory key={projectId} projectId={projectId} rows={library.satellites} />
        )}
      </div>
    </DesignSystemV2Provider>
  );
}

function Inventory({ rows, projectId }: { rows: Satellite[]; projectId: string }) {
  const { activeProject } = useProjects();
  const [params] = useSearchParams();
  const search = useListNameQuery('satellite-keps');
  const { state } = useLocation();
  const returnTo = state?.returnTo;
  const trackingLink =
    typeof returnTo === 'string' &&
    /^\/tracking(?:\?[^#]*|\/satellites\/[a-zA-Z0-9-]+)?$/.test(returnTo)
      ? returnTo
      : null;
  const [targets, setTargets] = useState<BuildWriteTarget[] | null>(null);
  const [launch, setLaunch] = useState<BuildWriteTarget | null>(null);
  const key = 'satellite-target:' + projectId;
  const [selected, setSelected] = useState(() => localStorage.getItem(key));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const target =
    targets?.find((t) => t.egress.id === selected) ??
    (targets?.length === 1 ? targets[0] : undefined);
  const serial = isRadioSerialSupported();
  useEffect(() => {
    let generation = 0;
    async function load() {
      const request = ++generation;
      try {
        const next = await loadKepsTargets(projectId);
        if (request === generation) setTargets(next);
      } catch {
        if (request === generation)
          setError('Could not load target radios. Reload the page to retry.');
      }
    }
    void load();
    const unsubscribe = persistence.subscribe((change) => {
      if (change.projectId === projectId) void load();
    });
    return () => {
      generation++;
      unsubscribe();
    };
  }, [projectId]);
  function select(id: string) {
    setSelected(id);
    localStorage.setItem(key, id);
  }
  async function save(changes: Satellite[]) {
    setBusy(true);
    setError('');
    try {
      const { results } = await persistence.putSatellitesBatch(
        changes.map((row) => ({ row, expectedRevision: row.revision })),
      );
      if (results.some((r) => !r.ok))
        throw new Error('Some spacecraft changed elsewhere. Review their latest values and retry.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save library defaults.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <LibraryInventoryHeader
        title="Satellites"
        subtitle={
          <>
            {rows.length} saved · {rows.filter(isSatelliteTracked).length} tracked ·{' '}
            <KepsLastUpdated iso={activeProject?.satelliteLibraryLastUpdated} />
          </>
        }
      />
      <Stack gap="sm">
        {trackingLink && (
          <Link to={trackingLink} replace>
            Return to Satellite Tracking
          </Link>
        )}
        {targets?.length ? (
          <label className={styles.target}>
            Target radio
            <select value={target?.egress.id ?? ''} onChange={(e) => select(e.currentTarget.value)}>
              <option value="" disabled>
                Choose a build and connection
              </option>
              {targets.map((t) => (
                <option key={t.key} value={t.egress.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        ) : targets ? (
          <div>
            Track spacecraft without a build. <Link to="/builds/new">Set up a radio</Link> to write
            Keps.
          </div>
        ) : null}
        {target && !serial && <Alert color="yellow">{getRadioSerialUnsupportedMessage()}</Alert>}
        {!rows.length && (
          <p>
            Browse the amateur satellite catalogue to choose spacecraft, preview their frequencies
            and set tracking and radio defaults.
          </p>
        )}
        <SatelliteCatalogue projectId={projectId} rows={rows} />
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <SatelliteChoices
          key={target?.key ?? 'library'}
          rows={rows}
          focus={params.get('focus')}
          search={params.has('focus') ? undefined : search}
          target={
            target
              ? {
                  ...target,
                  onChanged: (build) =>
                    setTargets(
                      (prev) =>
                        prev?.map((t) =>
                          t.build.id === build.id && t.build.revision <= build.revision
                            ? { ...t, build }
                            : t,
                        ) ?? null,
                    ),
                }
              : undefined
          }
          review={(blocked) =>
            target && (
              <Button
                size="sm"
                disabled={!serial || busy || blocked}
                onClick={() => {
                  select(target.egress.id);
                  setLaunch(target);
                }}
              >
                Review Keps write
              </Button>
            )
          }
          bulkActions={(visible) => {
            const enable = !visible.every((s) => s.enabled);
            return (
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !visible.length}
                onClick={() =>
                  void save(
                    visible
                      .filter((s) => s.enabled !== enable)
                      .map((s) => withSatelliteDefaults(s, { enabled: enable })),
                  )
                }
              >
                {enable ? 'Include' : 'Exclude'} visible by default
              </Button>
            );
          }}
          libraryActions={(row) => (
            <Group gap="sm">
              <strong>Library</strong>
              <label>
                <Checkbox
                  disabled={busy}
                  checked={isSatelliteTracked(row)}
                  onCheckedChange={(tracked) =>
                    void save([withSatelliteDefaults(row, { tracked })])
                  }
                />{' '}
                Track
              </label>
              <label>
                <Checkbox
                  disabled={busy}
                  checked={row.enabled}
                  onCheckedChange={(enabled) =>
                    void save([withSatelliteDefaults(row, { enabled })])
                  }
                />{' '}
                Include spacecraft by default
              </label>
              <EntityListRowDeleteAction kind="satellite" entityId={row.id} label={row.name} />
            </Group>
          )}
        />
      </Stack>
      {launch && <KepsWriteDialogLauncher target={launch} onDismiss={() => setLaunch(null)} />}
    </>
  );
}
