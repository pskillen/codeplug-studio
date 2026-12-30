import { useEffect, useState, type ReactNode } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import classes from './TrackingDashboardPage.module.css';
import { NativeSelect } from '@mantine/core';
import { newProjectMeta } from '@core/domain/factories.ts';
import type { ProjectMeta } from '@core/models/project.ts';
import { IndexedDbProjectPersistence } from '@integrations/persistence/index.ts';
import {
  loadTrackingSource,
  saveTrackingSource,
} from '@integrations/preferences/trackingSource.ts';
import {
  loadKepsTargets,
  type BuildWriteTarget,
} from '@app/components/SatelliteKepsWriteTargetModal/loadKepsTargets.ts';
import { persistence } from '@app/state/persistence.ts';
import { useProjects } from '@app/state/useProjects.ts';
import { ProjectContext } from '@app/state/ProjectContext.ts';
import { TrackingSourceContext } from './trackingSourceContext.ts';

// A separate database and listener channel keep these rows out of projects, exports and Drive.
const deviceStore = new IndexedDbProjectPersistence('codeplug-studio-tracking');
const deviceId = 'device-tracking';

async function loadDeviceMeta() {
  const saved = await deviceStore.loadProjectMeta(deviceId);
  if (saved) return saved;
  await deviceStore.putProjectMeta(newProjectMeta('My tracking list', deviceId), null);
  const created = await deviceStore.loadProjectMeta(deviceId);
  if (!created) throw new Error('Could not create your tracking list.');
  return created;
}

function DeviceTracking({ children }: { children: ReactNode }) {
  const projects = useProjects();
  const [meta, setMeta] = useState<ProjectMeta | null>(null);
  const [failed, setFailed] = useState(false);
  async function refreshProjects() {
    try {
      setMeta(await loadDeviceMeta());
    } catch {
      setFailed(true);
    }
  }
  useEffect(() => {
    const load = () => void loadDeviceMeta().then(setMeta, () => setFailed(true));
    load();
    return deviceStore.subscribe((change) => {
      if (change.kind === 'project') load();
    });
  }, []);
  if (failed)
    return (
      <p role="alert">
        Could not open your tracking list on this device. Check browser storage and reload.
      </p>
    );
  if (!meta) return <p role="status">Opening your tracking list…</p>;
  return (
    <ProjectContext.Provider
      value={{
        ...projects,
        projects: [],
        activeProjectId: deviceId,
        activeProject: meta,
        trackingStore: deviceStore,
        refreshProjects,
      }}
    >
      {children}
    </ProjectContext.Provider>
  );
}

export default function TrackingSourceLayout() {
  const { activeProjectId, loading } = useProjects();
  return loading ? (
    <p role="status">Loading tracking sources…</p>
  ) : (
    <TrackingSources key={activeProjectId} />
  );
}

function TrackingSources() {
  const { activeProjectId, activeProject } = useProjects();
  const { pathname, search } = useLocation();
  const [preference, choose] = useState(loadTrackingSource);
  const [targets, setTargets] = useState<BuildWriteTarget[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!activeProjectId) return;
    let generation = 0;
    async function load(id: string) {
      const current = ++generation;
      try {
        const [builds, rows] = await Promise.all([
          loadKepsTargets(id),
          persistence.listSatellites(id),
        ]);
        if (current !== generation) return;
        choose((previous) => previous ?? (rows.length || builds.length ? 'library' : 'device'));
        setTargets(builds);
        setError(false);
      } catch {
        if (current === generation) setError(true);
      }
    }
    void load(activeProjectId);
    const unsubscribe = persistence.subscribe((change) => {
      // Reviewed edits and Undo invalidate the whole project in a single notification.
      if (
        change.projectId === activeProjectId &&
        (change.kind === 'project' || change.kind === 'radioBuild' || change.kind === 'egressPath')
      )
        void load(activeProjectId);
    });
    return () => {
      generation++;
      unsubscribe();
    };
  }, [activeProjectId]);

  const managing = pathname === '/tracking/manage';
  const libraryDetail =
    pathname.startsWith('/tracking/satellites/') &&
    new URLSearchParams(search).get('source') === 'library';
  const source = managing
    ? 'device'
    : libraryDetail
      ? 'library'
      : !activeProjectId && !preference?.startsWith('build:')
        ? 'device'
        : preference;
  if (!source && !error) return <p role="status">Loading tracking sources…</p>;
  const keyFor = ({ build, egress }: BuildWriteTarget) =>
    'build:' + activeProjectId + ':' + build.id + ':' + egress.id;
  const target = targets?.find((row) => keyFor(row) === source);
  const missing = source?.startsWith('build:') && !target;
  const device = source === 'device';
  const picker = (
    <NativeSelect
      label="Tracking source"
      value={source ?? ''}
      onChange={({ currentTarget: { value } }) => {
        choose(value);
        saveTrackingSource(value);
      }}
      classNames={{ root: classes.source, wrapper: classes.sourceControl }}
      title={
        device
          ? 'Spacecraft, orbits and location stay on this device.'
          : target
            ? 'Uses the radio preview, regardless of Track. Location and orbit updates are shared with the project.'
            : 'Uses Track choices, orbits and location from the open project.'
      }
    >
      <option value="device">My tracking list</option>
      <option value="library" disabled={!activeProjectId}>
        Follow active library
        {source !== 'library' && ' · ' + (activeProject?.name ?? 'Open a project first')}
      </option>
      <optgroup label="Follow a radio build">
        {missing && (
          <option value={source ?? ''} disabled>
            Saved radio build unavailable
          </option>
        )}
        {targets?.length ? (
          targets.map((row) => (
            <option key={row.key} value={keyFor(row)}>
              {row.label}
            </option>
          ))
        ) : (
          <option disabled>No compatible build in this project</option>
        )}
      </optgroup>
    </NativeSelect>
  );
  if (missing && activeProjectId && !targets && !error)
    return <p role="status">Loading radio build…</p>;
  if (missing || !source)
    return (
      <>
        {picker}
        <p role="alert">
          {missing
            ? 'The saved radio build is unavailable in this project. Choose another tracking source.'
            : 'Could not load the project. Choose a tracking source.'}
        </p>
      </>
    );
  const manageTo = device
    ? '/tracking/manage?scope=track'
    : target
      ? '/library/satellite-keps?scope=build&build=' + encodeURIComponent(target.build.id)
      : '/library/satellite-keps?scope=track';
  const content = <Outlet />;
  return (
    <TrackingSourceContext.Provider key={source} value={{ device, target, manageTo, picker }}>
      {device ? <DeviceTracking>{content}</DeviceTracking> : content}
    </TrackingSourceContext.Provider>
  );
}
