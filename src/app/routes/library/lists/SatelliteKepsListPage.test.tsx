import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { newRadioBuildForProfile, newSatellite } from '@core/domain/factories.ts';
import validTle from '@core/domain/tle/__fixtures__/valid.tle?raw';
import { persistence } from '../../../state/persistence.ts';
import SatelliteKepsListPage from './SatelliteKepsListPage.tsx';

vi.mock('../../../state/persistence.ts', () => ({
  persistence: {
    listRadioBuilds: async () => radios.map((r) => r.build),
    listEgressPaths: async () => radios.map((r) => r.egress),
    putRadioBuild: vi.fn(async () => ({ ok: true, revision: 2 })),
    putSatellitesBatch: vi.fn(async () => ({ results: [{ ok: true, revision: 2 }] })),
    listSatellites: vi.fn(async () => library.satellites),
    subscribe: vi.fn(() => () => {}),
    loadProjectMeta: vi.fn(async () => ({ revision: 1 })),
    putProjectMeta: vi.fn(async () => ({ ok: true, revision: 2 })),
  },
}));
const radios: ReturnType<typeof newRadioBuildForProfile>[] = [];
const library = vi.hoisted(() => ({ satellites: [] as ReturnType<typeof newSatellite>[] }));
vi.mock('../../../state/useLibrary.ts', () => ({
  useLibrary: () => ({ library, projectId: 'p', reload: vi.fn() }),
}));
vi.mock('../../../state/useProjects.ts', () => ({
  useProjects: () => ({
    activeProjectId: 'p',
    activeProject: { satelliteLibraryLastUpdated: '2026-12-01T00:00:00Z' },
    refreshProjects: vi.fn(),
  }),
}));
vi.mock(
  '../../../components/SatelliteKepsWriteTargetModal/SatelliteKepsWriteTargetModal.tsx',
  () => ({ KepsWriteDialogLauncher: () => <span>Keps dialog</span> }),
);
vi.mock('@integrations/satellites/satnogsClient.ts', () => ({
  fetchSatnogsEnrichmentForNoradIds: async () => ({
    entries: [
      {
        noradId: 43017,
        transmitters: [
          {
            uuid: 'pair',
            description: 'Voice relay',
            mode: 'FM',
            uplinkHz: 145800000,
            downlinkHz: 436790000,
            alive: true,
            status: 'active',
          },
        ],
      },
    ],
    failures: [],
  }),
}));

function show(body: string) {
  vi.stubGlobal('fetch', async () => new Response(body));
  return render(
    <MantineProvider>
      <MemoryRouter>
        <SatelliteKepsListPage />
      </MemoryRouter>
    </MantineProvider>,
  );
}
function refresh(body: string) {
  library.satellites.push(newSatellite('p', 'AO-91', 43017, { epoch: '2023-01-01T00:00:00Z' }));
  show(body);
  fireEvent.click(screen.getByRole('button', { name: 'Update Keps' }));
}
afterEach(() => {
  radios.length = 0;
  localStorage.removeItem('satellite-target:p');
  library.satellites = [];
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it('leaves the library and last refresh untouched when both feeds are unusable', async () => {
  refresh('broken');
  expect(await screen.findByText(/no usable satellite data/i)).toBeVisible();
  expect(persistence.putSatellitesBatch).not.toHaveBeenCalled();
  expect(persistence.putProjectMeta).not.toHaveBeenCalled();
});
it('reports parser warnings while saving valid entries', async () => {
  refresh(validTle + '\nbroken');
  expect(await screen.findByText(/Incomplete TLE group/)).toBeVisible();
  expect(persistence.putSatellitesBatch).toHaveBeenCalledOnce();
  expect(persistence.putProjectMeta).toHaveBeenCalledOnce();
});

it('does not rewrite missing or newer library rows during refresh', async () => {
  library.satellites = [
    newSatellite('p', 'Missing', 98765),
    newSatellite('p', 'Newer', 25544, { epoch: '2026-12-01T00:00:00Z' }),
  ];
  refresh(validTle + '\nbroken');
  await screen.findByText(/Incomplete TLE group/);
  expect(persistence.putSatellitesBatch).toHaveBeenCalledWith([
    expect.objectContaining({ row: expect.objectContaining({ noradId: 43017 }) }),
  ]);
});

it('adds only the reviewed spacecraft, with independent tracking and radio defaults', async () => {
  show(validTle);
  fireEvent.click(screen.getByRole('button', { name: 'Browse catalogue' }));
  fireEvent.click(await screen.findByRole('button', { name: /AO-91/ }));
  const track = await screen.findByLabelText('Track');
  expect(track).not.toBeChecked();
  fireEvent.click(track);
  const pair = screen.getByLabelText(/Voice relay/);
  expect(pair).not.toBeChecked();
  fireEvent.click(pair);
  expect(persistence.putSatellitesBatch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Add to library' }));
  await screen.findByText(/AO-91 saved/);
  expect(persistence.putSatellitesBatch).toHaveBeenCalledWith([
    {
      row: expect.objectContaining({
        noradId: 43017,
        enabled: false,
        tracked: true,
        transmitters: [expect.objectContaining({ includeInWrite: true })],
      }),
      expectedRevision: null,
    },
  ]);
});
it('preserves legacy tracking when switching the default off', async () => {
  library.satellites = [newSatellite('p', 'AO-91', 43017)];
  show(validTle);
  fireEvent.click(screen.getByText('AO-91'));
  fireEvent.click(await screen.findByLabelText('Include spacecraft by default'));
  expect(persistence.putSatellitesBatch).toHaveBeenCalledWith([
    {
      row: expect.objectContaining({ enabled: false, tracked: true }),
      expectedRevision: library.satellites[0]!.revision,
    },
  ]);
  await screen.findByText('Set up a radio');
});

it('asks once for a connection and restores it in this project without opening the dialog', async () => {
  radios.push(
    newRadioBuildForProfile('p', 'radio-io-at-d890uv', 'Weekday'),
    newRadioBuildForProfile('p', 'radio-io-opengd77-1701', 'Weekend'),
  );
  library.satellites = [newSatellite('p', 'Spacecraft', 42)];
  const first = show(validTle);
  const selector = await screen.findByRole('combobox', { name: 'Target radio' });
  expect(selector).toHaveValue('');
  fireEvent.change(selector, { target: { value: radios[1]!.egress.id } });
  expect(await screen.findByText('1 spacecraft · 1 / 25 slots')).toBeVisible();
  first.unmount();
  show(validTle);
  expect(await screen.findByRole('combobox', { name: 'Target radio' })).toHaveValue(
    radios[1]!.egress.id,
  );
  expect(screen.queryByText('Keps dialog')).toBeNull();
});
it('proposes only unpinned secondary pairs, keeps full counts when filtered, and undoes the fit', async () => {
  const radio = newRadioBuildForProfile('p', 'radio-io-at-d890uv');
  radios.push(radio);
  library.satellites = Array.from({ length: 15 }, (_, n) =>
    newSatellite('p', 'Orbit ' + n, 45000 + n, {
      transmitters: Array.from({ length: n < 13 ? 2 : 1 }, (_, j) => ({
        id: n + '-' + j,
        label: j ? 'Backup' : 'Voice',
        source: 'manual',
        includeInWrite: true,
        dismissed: false,
        mode: 'FM',
        uplinkHz: 145850000,
        downlinkHz: 436795000 + j * 10000,
        uplinkToneHz: null,
        downlinkToneHz: null,
        satnogsUuid: null,
        satnogsAlive: null,
        satnogsStatus: null,
        satnogsSyncedAt: null,
      })),
    }),
  );
  radio.build.satelliteOverrides = [{ libraryEntityId: '0-1', forceInclude: true }];
  show(validTle);
  await screen.findByText('15 spacecraft · 28 / 25 slots');
  fireEvent.change(screen.getByLabelText('Search spacecraft'), { target: { value: '45001' } });
  await waitFor(() => expect(screen.queryByText('Orbit 0')).toBeNull());
  expect(screen.getByText('15 spacecraft · 28 / 25 slots')).toBeVisible();
  fireEvent.click(screen.getByText(/Suggest a fit/));
  expect(screen.queryByText(/Orbit 0 · Backup/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  await screen.findByText('15 spacecraft · 25 / 25 slots');
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('15 spacecraft · 28 / 25 slots');
  expect(persistence.putRadioBuild).toHaveBeenLastCalledWith(
    expect.objectContaining({ satelliteOverrides: radio.build.satelliteOverrides }),
    2,
  );
});
