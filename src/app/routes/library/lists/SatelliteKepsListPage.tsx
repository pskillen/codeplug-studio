import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Alert, Stack } from '@mantine/core';
import type { Satellite } from '@core/models/satellite.ts';
import { isSatelliteTracked } from '@core/domain/satellite/satelliteSelection.ts';
import { SatelliteChoices } from '@app/components/builds/satelliteKeps/SatelliteChoices.tsx';
import {
  kepsTargets,
  type BuildWriteTarget,
} from '@app/components/SatelliteKepsWriteTargetModal/loadKepsTargets.ts';
import { KepsWriteDialogLauncher } from '@app/components/SatelliteKepsWriteTargetModal/SatelliteKepsWriteTargetModal.tsx';
import KepsLastUpdated from '@app/components/library/KepsLastUpdated.tsx';
import { useSpacecraftManager } from './useSpacecraftManager.tsx';
import type { SpacecraftSnapshot } from '@core/domain/satellite/spacecraftEdit.ts';
import { useSatelliteKepsRefresh } from '@app/hooks/useSatelliteKepsRefresh.ts';
import LibraryInventoryHeader from '@app/components/library/LibraryInventoryHeader.tsx';
import { Button, DesignSystemV2Provider } from '@app/components/v2/index.ts';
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
  const { activeProject, refreshProjects } = useProjects();
  const [params] = useSearchParams();
  const search = useListNameQuery('satellite-keps');
  const { state } = useLocation();
  const [returnTo] = useState(() => state?.returnTo ?? params.get('returnTo'));
  const trackingLink =
    typeof returnTo === 'string' &&
    /^\/tracking(?:\/satellites\/[a-zA-Z0-9-]+)?(?:\?[^#]*)?$/.test(returnTo)
      ? returnTo
      : null;
  const [data, setData] = useState<Pick<SpacecraftSnapshot, 'builds' | 'paths'> | null>(null);
  const targets = data && kepsTargets(data.builds, data.paths);
  const keps = useSatelliteKepsRefresh();
  const [launch, setLaunch] = useState<BuildWriteTarget | null>(null);
  const key = 'satellite-target:' + projectId;
  const [selected, setSelected] = useState(() =>
    params.get('action') === 'radio'
      ? ''
      : params.get('scope') === 'track'
        ? 'track'
        : params.get('scope') === 'build'
          ? 'build:' + params.get('build')
          : localStorage.getItem(key),
  );
  const [error, setError] = useState('');
  const target =
    targets?.find((t) => t.egress.id === selected || 'build:' + t.build.id === selected) ??
    (selected === null && targets?.length === 1 ? targets[0] : undefined);
  const project = activeProject?.name ?? 'this project';
  const scope = target ?? (selected === 'track' ? 'track' : 'default');
  const manager = useSpacecraftManager(
    {
      rows,
      projectId,
      projectRevision: activeProject?.revision ?? 0,
      builds: data?.builds ?? [],
      paths: data?.paths ?? [],
    },
    project,
    scope,
    !data || keps.refreshing,
    params.get('focus'),
    params.get('action'),
    undefined,
    params.get('stale') === '1',
  );
  const serial = isRadioSerialSupported();
  useEffect(() => {
    let generation = 0;
    async function load() {
      const request = ++generation;
      try {
        const [builds, paths] = await Promise.all([
          persistence.listRadioBuilds(projectId),
          persistence.listEgressPaths(projectId),
        ]);
        if (request === generation) setData({ builds, paths });
      } catch {
        if (request === generation)
          setError('Could not load target radios. Reload the page to retry.');
      }
    }
    void load();
    const unsubscribe = persistence.subscribe((change) => {
      if (change.projectId === projectId) {
        void load();
        if (change.kind === 'project') void refreshProjects();
      }
    });
    return () => {
      generation++;
      unsubscribe();
    };
  }, [projectId, refreshProjects]);
  function select(id: string) {
    setSelected(id);
    localStorage.setItem(key, id);
  }
  return (
    <>
      <LibraryInventoryHeader
        title="Manage spacecraft"
        subtitle={
          <>
            {project} · {rows.length} saved · {rows.filter(isSatelliteTracked).length} tracked ·{' '}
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
        <label className={styles.target}>
          Apply changes to
          <select
            value={target?.egress.id ?? (scope === 'track' ? 'track' : '')}
            onChange={(e) => select(e.currentTarget.value)}
          >
            <option value="track">Track</option>
            <option value="">Radio defaults</option>
            {targets?.map((t) => (
              <option key={t.key} value={t.egress.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <div>
          {scope === 'track'
            ? 'Track changes the saved pass list for this project. Radio choices stay unchanged.'
            : target
              ? 'Spacecraft choices apply only to ' +
                target.build.name +
                '. Default follows the library.'
              : 'Radio defaults apply to builds that inherit them. Explicit choices and tracking stay unchanged.'}
        </div>
        {targets && !targets.length && (
          <div>
            Track spacecraft without a build. <Link to="/builds/new">Set up a radio</Link> to write
            Keps.
          </div>
        )}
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
          manager={manager}
          stale={params.get('stale') === '1'}
          rows={rows}
          focus={params.get('focus')}
          search={params.has('focus') || params.has('stale') ? undefined : search}
          target={
            target
              ? {
                  ...target,
                  onChanged: (build) =>
                    setData(
                      (prev) =>
                        prev && {
                          ...prev,
                          builds: prev.builds.map((b) =>
                            b.id === build.id && b.revision <= build.revision ? build : b,
                          ),
                        },
                    ),
                }
              : undefined
          }
          review={(blocked) =>
            target && (
              <Button
                size="sm"
                disabled={!serial || manager.busy || blocked}
                onClick={() => {
                  select(target.egress.id);
                  setLaunch(target);
                }}
              >
                Review Keps write
              </Button>
            )
          }
        />
      </Stack>
      {launch && <KepsWriteDialogLauncher target={launch} onDismiss={() => setLaunch(null)} />}
    </>
  );
}
