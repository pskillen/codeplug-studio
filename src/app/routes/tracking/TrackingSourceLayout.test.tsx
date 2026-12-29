import 'fake-indexeddb/auto';
import { MantineProvider } from '@mantine/core';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, Link } from 'react-router-dom';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { IndexedDbProjectPersistence } from '@integrations/persistence/index.ts';
import { reviewSpacecraft } from '@core/domain/satellite/spacecraftEdit.ts';
import { newProjectMeta, newSatellite, newRadioBuildForProfile } from '@core/domain/factories.ts';
import { ProjectContext } from '@app/state/ProjectContext.ts';
import { useSatelliteKepsRefresh } from '@app/hooks/useSatelliteKepsRefresh.ts';
import { useTrackingSettings } from '@app/state/useTrackingSettings.ts';
import { useLibrary } from '@app/state/useLibrary.ts';
import { persistence } from '@app/state/persistence.ts';
import { useTrackingSource, useSourceRows } from './trackingSourceContext.ts';
import TrackingSourceLayout from './TrackingSourceLayout.tsx';
import DeviceTrackingManager from './DeviceTrackingManager.tsx';

vi.mock('@integrations/satellites/fetchSatelliteSet.ts', () => ({
  fetchSatelliteSet: async () => ({
    entries: [newSatellite('feed', 'ISS', 25544, { epoch: '2025-03-01T00:00:00.000Z' })],
    source: 'amsat',
    warnings: [],
  }),
}));
vi.mock('@app/services/satelliteCatalogue.ts', () => ({
  browseSatelliteCatalogue: async (id: string) => [
    newSatellite(id, 'ISS', 25544, { enabled: false, tracked: false }),
  ],
  reviewSatelliteTransmitters: async (satellite: unknown) => ({
    satellite,
    added: 0,
    updated: 0,
    unchanged: 0,
  }),
}));
function Dashboard() {
  const { picker, manageTo, target } = useTrackingSource();
  const keps = useSatelliteKepsRefresh();
  const { settings, save } = useTrackingSettings();
  const { library } = useLibrary();
  const tracked = useSourceRows(library.satellites);
  return (
    <>
      {picker}
      {target && <p>Build spacecraft: {tracked.length}</p>}
      <button onClick={() => void keps.refresh()}>Refresh</button>
      <p>{keps.message}</p>
      <p>{library.satellites[0]?.epoch}</p>
      <Link to={manageTo}>Manage</Link>
      <button
        onClick={() =>
          void save({
            positionSource: 'maidenhead',
            location: { lat: 51, lon: 0 },
            maidenheadLocator: 'IO91',
          })
        }
      >
        Set observer
      </button>
      <p>{settings?.maidenheadLocator}</p>
      {library.satellites.map((row) => (
        <p key={row.id}>
          {row.name} {row.tracked ? 'on' : 'off'}
        </p>
      ))}
    </>
  );
}
function app(id: string | null) {
  const project = id ? newProjectMeta(id, id) : null;
  return (
    <MantineProvider>
      <ProjectContext.Provider
        value={{
          activeProject: project,
          activeProjectId: id,
          projects: project ? [project] : [],
          loading: false,
          createProject: vi.fn(),
          switchProject: vi.fn(),
          renameProject: vi.fn(),
          deleteProject: vi.fn(),
          refreshProjects: vi.fn(),
        }}
      >
        <MemoryRouter initialEntries={['/tracking']}>
          <Routes>
            <Route element={<TrackingSourceLayout />}>
              <Route path="/tracking" element={<Dashboard />} />
              <Route path="/tracking/manage" element={<DeviceTrackingManager />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </ProjectContext.Provider>
    </MantineProvider>
  );
}
beforeEach(() => {
  const prefs = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => prefs.get(key) ?? null,
    setItem: (key: string, value: string) => prefs.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());
const pick = async (value: string) =>
  fireEvent.change(await screen.findByRole('combobox', { name: 'Tracking source' }), {
    target: { value },
  });
it('works without a project, saving the observer and catalogue rows separately across remounts and project switches', async () => {
  const page = render(app(null));
  fireEvent.click(await screen.findByText('Set observer'));
  await screen.findByText('IO91');
  fireEvent.click(screen.getByText('Manage'));
  fireEvent.click(await screen.findByText('Browse catalogue'));
  fireEvent.click(await screen.findByText('ISS · 25544'));
  fireEvent.click(await screen.findByText('Add to my tracking list'));
  expect(screen.queryByText(/Include spacecraft/)).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Stale orbits (1)' }));
  const checkbox = await screen.findByRole('checkbox', { name: /Track ISS/ });
  expect(checkbox).toBeChecked();
  fireEvent.click(checkbox);
  await waitFor(() => expect(checkbox).not.toBeChecked());
  expect(await persistence.listProjects()).toEqual([]);
  page.unmount();
  await persistence.seedProject({
    meta: newProjectMeta('first', 'first'),
    satellites: [newSatellite('first', 'Project sat', 123)],
  });
  const second = render(app('first'));
  await screen.findByText('Project sat off');
  await pick('device');
  await screen.findByText('ISS off');
  await screen.findByText('IO91');
  fireEvent.click(screen.getByText('Refresh'));
  await screen.findByText('AMSAT · 1 updated');
  await screen.findByText('2025-03-01T00:00:00.000Z');
  second.rerender(app('second'));
  await screen.findByText('ISS off');
  second.unmount();
  render(app('first'));
  await screen.findByText('2025-03-01T00:00:00.000Z');
  await screen.findByText('ISS off');
  await screen.findByText('IO91');
  fireEvent.click(screen.getByText('Manage'));
  fireEvent.click(await screen.findByRole('button', { name: 'Stale orbits (1)' }));
  fireEvent.click(screen.getByText('Select all stale (1)'));
  fireEvent.click(screen.getByText('Start tracking'));
  fireEvent.click(screen.getByText('Apply changes'));
  await waitFor(() => expect(screen.getByRole('checkbox', { name: /Track ISS/ })).toBeChecked());
  fireEvent.click(screen.getByText('Select all stale (1)'));
  fireEvent.click(screen.getByText('Remove selected (1)'));
  fireEvent.click(screen.getByText('Confirm removal'));
  await screen.findByText(/first spacecraft/);
  fireEvent.click(screen.getByText('Undo'));
  fireEvent.click(await screen.findByRole('button', { name: 'Stale orbits (1)' }));
  fireEvent.click(await screen.findByText('Remove'));
  fireEvent.click(screen.getByText('Confirm removal'));
  await screen.findByText(/first spacecraft/);
  expect(await persistence.listSatellites('first')).toMatchObject([{ name: 'Project sat' }]);
  expect(await persistence.listTrackingSettings('first')).toEqual([]);
  expect(await persistence.listProjects()).toHaveLength(1);
});
it('remembers a named build and does not silently follow another project when it goes missing', async () => {
  const { build, egress, meta } = await seedBuild();
  const page = render(app(meta.id));
  await screen.findByRole('option', { name: /Handheld/ });
  await pick('build:' + meta.id + ':' + build.id + ':' + egress.id);
  expect(screen.getByText('Manage')).toHaveAttribute(
    'href',
    '/library/satellite-keps?scope=build&build=' + build.id,
  );
  page.rerender(app('second'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/saved radio build is unavailable/);
  expect(screen.queryByText('Manage')).toBeNull();
  await pick('library');
  expect(screen.getByText('Manage')).toHaveAttribute('href', '/library/satellite-keps?scope=track');
});

async function seedBuild() {
  const meta = newProjectMeta('Field');
  const { build, egress } = newRadioBuildForProfile(meta.id, 'radio-io-opengd77-1701', 'Handheld');
  const row = newSatellite(meta.id, 'Station', 25544, {
    tracked: false,
    transmitters: [
      {
        id: 'a',
        label: 'Voice',
        mode: 'FM',
        uplinkHz: 145850000,
        downlinkHz: 436795000,
        uplinkToneHz: null,
        downlinkToneHz: null,
        source: 'manual',
        satnogsUuid: null,
        satnogsAlive: null,
        satnogsStatus: null,
        satnogsSyncedAt: null,
        dismissed: false,
        includeInWrite: true,
      },
    ],
  });
  await persistence.seedProject({
    meta,
    radioBuilds: [build],
    egressPaths: [egress],
    satellites: [row],
  });
  return { meta, build, egress, row };
}
it('refreshes the followed build when another tab applies a reviewed edit and undoes it', async () => {
  const { meta, build, egress, row } = await seedBuild();
  render(app(meta.id));
  await screen.findByRole('option', { name: /Handheld/ });
  await pick('build:' + meta.id + ':' + build.id + ':' + egress.id);
  await screen.findByText('Build spacecraft: 1');
  const manager = new IndexedDbProjectPersistence();
  try {
    const { edit } = reviewSpacecraft(
      {
        projectId: meta.id,
        projectRevision: meta.revision,
        rows: [row],
        builds: [build],
        paths: [egress],
      },
      new Set([row.id]),
      { scope: 'build', buildId: build.id, choice: 'exclude' },
    );
    const undo = await manager.applySpacecraftEdit(edit);
    expect(undo).toBeTruthy();
    await screen.findByText('Build spacecraft: 0');
    expect(await manager.applySpacecraftEdit(undo!)).toBeTruthy();
    await screen.findByText('Build spacecraft: 1');
  } finally {
    manager.close();
  }
});
