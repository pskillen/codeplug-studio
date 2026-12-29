import 'fake-indexeddb/auto';
import { MantineProvider } from '@mantine/core';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, Link } from 'react-router-dom';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { newProjectMeta, newSatellite } from '@core/domain/factories.ts';
import { ProjectContext } from '@app/state/ProjectContext.ts';
import { useTrackingSettings } from '@app/state/useTrackingSettings.ts';
import { useLibrary } from '@app/state/useLibrary.ts';
import { persistence } from '@app/state/persistence.ts';
import { useTrackingSource } from './trackingSourceContext.ts';
import TrackingSourceLayout from './TrackingSourceLayout.tsx';
import DeviceTrackingManager from './DeviceTrackingManager.tsx';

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
vi.mock('@app/components/SatelliteKepsWriteTargetModal/loadKepsTargets.ts', () => ({
  loadKepsTargets: async (id: string) =>
    id === 'first'
      ? [
          {
            key: 'first-build',
            label: 'Handheld',
            build: { id: 'radio', name: 'Handheld' },
            egress: { id: 'path' },
          },
        ]
      : [],
}));
function Dashboard() {
  const { picker, manageTo } = useTrackingSource();
  const { settings, save } = useTrackingSettings();
  const { library } = useLibrary();
  return (
    <>
      {picker}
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
  second.rerender(app('second'));
  await screen.findByText('ISS off');
  second.unmount();
  render(app('first'));
  await screen.findByText('ISS off');
  await screen.findByText('IO91');
  fireEvent.click(screen.getByText('Manage'));
  fireEvent.click(await screen.findByText('Remove'));
  fireEvent.click(screen.getByText('Confirm removal'));
  await screen.findByText(/first spacecraft/);
  expect(await persistence.listSatellites('first')).toMatchObject([{ name: 'Project sat' }]);
  expect(await persistence.listTrackingSettings('first')).toEqual([]);
  expect(await persistence.listProjects()).toHaveLength(1);
});
it('remembers a named build and does not silently follow another project when it goes missing', async () => {
  const page = render(app('first'));
  await screen.findByRole('option', { name: 'Handheld' });
  await pick('build:first:radio:path');
  expect(screen.getByText('Manage')).toHaveAttribute(
    'href',
    '/library/satellite-keps?scope=build&build=radio',
  );
  page.rerender(app('second'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/saved radio build is unavailable/);
  expect(screen.queryByText('Manage')).toBeNull();
  await pick('library');
  expect(screen.getByText('Manage')).toHaveAttribute('href', '/library/satellite-keps?scope=track');
});
