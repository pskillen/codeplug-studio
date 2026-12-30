import { mergeTrackingDashboardPrefs } from '@integrations/listPrefs/index.ts';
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
    applySpacecraftEdit: vi.fn(async (edit) => edit),
    putRadioBuild: vi.fn(async () => ({ ok: true, revision: 2 })),
    putSatellitesBatch: vi.fn(async () => ({ results: [{ ok: true, revision: 2 }] })),
    listSatellites: vi.fn(async () => library.satellites),
    subscribe: vi.fn(() => () => {}),
    loadProjectMeta: vi.fn(async () => ({ revision: 1 })),
    putProjectMeta: vi.fn(async () => ({ ok: true, revision: 2 })),
  },
}));
const stableRefresh = vi.fn();
const radios: ReturnType<typeof newRadioBuildForProfile>[] = [];
const library = vi.hoisted(() => ({ satellites: [] as ReturnType<typeof newSatellite>[] }));
vi.mock('../../../state/useLibrary.ts', () => ({
  useLibrary: () => ({ library, projectId: 'p', reload: vi.fn() }),
}));
vi.mock('../../../state/useProjects.ts', () => ({
  useProjects: () => ({
    activeProjectId: 'p',
    activeProject: {
      name: 'July',
      revision: 1,
      satelliteLibraryLastUpdated: '2026-12-01T00:00:00Z',
    },
    refreshProjects: stableRefresh,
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

function show(body: string, route = '/library/satellite-keps') {
  vi.stubGlobal('fetch', async () => new Response(body));
  return render(
    <MantineProvider>
      <MemoryRouter initialEntries={[route]}>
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
  fireEvent.click(await screen.findByRole('button', { name: 'Details' }));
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
  await waitFor(() => expect(persistence.putSatellitesBatch).toHaveBeenCalled());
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
  await screen.findByText('Set up a radio');
  fireEvent.click(screen.getByText(/Stale orbits ·/));
  fireEvent.click(screen.getByLabelText('Include by default AO-91'));
  expect(persistence.applySpacecraftEdit).toHaveBeenCalledWith(
    expect.objectContaining({
      rows: [expect.objectContaining({ enabled: false, tracked: true })],
      builds: [],
    }),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  expect(persistence.applySpacecraftEdit).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull());
  await screen.findByText('Set up a radio');
});

it('asks once for a connection and restores it in this project without opening the dialog', async () => {
  radios.push(
    newRadioBuildForProfile('p', 'radio-io-at-d890uv', 'Weekday'),
    newRadioBuildForProfile('p', 'radio-io-opengd77-1701', 'Weekend'),
  );
  library.satellites = [newSatellite('p', 'Spacecraft', 42)];
  const first = show(validTle);
  const selector = await screen.findByRole('combobox', { name: 'Apply changes to' });
  expect(selector).toHaveValue('');
  fireEvent.change(selector, { target: { value: radios[1]!.egress.id } });
  expect(await screen.findByText('1 spacecraft · 1 / 25 slots')).toBeVisible();
  first.unmount();
  show(validTle);
  expect(await screen.findByRole('combobox', { name: 'Apply changes to' })).toHaveValue(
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

it('reviews all stale independently of the search, excluding current and invalid epochs', async () => {
  library.satellites = [
    newSatellite('p', 'Alpha', 1, { tracked: true }),
    newSatellite('p', 'Beta', 2, { tracked: false }),
    newSatellite('p', 'Fresh', 3, { epoch: new Date().toISOString() }),
    newSatellite('p', 'Broken', 4, { epoch: 'invalid' }),
  ];
  show(validTle, '/library/satellite-keps?scope=track&returnTo=/tracking');
  await screen.findByText('Set up a radio');
  expect(screen.getByText('Alpha')).not.toBeVisible();
  expect(screen.getByText('Broken')).not.toBeVisible();
  expect(screen.getByText('Fresh')).toBeVisible();
  expect(screen.getByText('Return to Satellite Tracking')).toHaveAttribute('href', '/tracking');
  fireEvent.change(screen.getByLabelText('Search spacecraft'), { target: { value: 'Alpha' } });
  await screen.findByText('Select all matches (1)');
  fireEvent.click(screen.getByText('Select all stale (2)'));
  fireEvent.click(await screen.findByRole('button', { name: 'Stop tracking' }));
  expect(await screen.findByText(/1 of 2 selected will change · 1 already match/)).toBeVisible();
  expect(persistence.applySpacecraftEdit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Apply to 1' }));
  await screen.findByRole('button', { name: 'Undo' });
  expect(persistence.applySpacecraftEdit).toHaveBeenCalledWith(
    expect.objectContaining({
      rows: [expect.objectContaining({ tracked: false, enabled: true, name: 'Alpha' })],
      builds: [],
    }),
  );
});

it('reviews inherited off separately from explicit exclusions with real slot counts on each build', async () => {
  const first = newRadioBuildForProfile('p', 'radio-io-opengd77-1701', 'Weekday');
  const second = newRadioBuildForProfile('p', 'radio-io-opengd77-1701', 'Weekend');
  radios.push(first, second);
  library.satellites = [
    newSatellite('p', 'Alpha', 1),
    newSatellite('p', 'Beta', 2, { enabled: false }),
    newSatellite('p', 'Gamma', 3),
  ];
  first.build.satelliteOverrides = [{ libraryEntityId: library.satellites[2]!.id, excluded: true }];
  show(validTle, '/library/satellite-keps?scope=track&stale=1');
  await screen.findByRole('option', { name: /Weekday/ });
  fireEvent.click(screen.getByText('Select all matches (3)'));
  fireEvent.change(screen.getByLabelText('Apply changes to'), {
    target: { value: first.egress.id },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Exclude' }));
  expect(await screen.findByText(/2 of 3 selected will change/)).toBeVisible();
  expect(screen.getByText(/Beta · NORAD 2 · inherits off/)).toBeVisible();
  expect(screen.getByText(/1 → 0 \/ 25 slots/)).toBeVisible();
  expect(screen.getByText(/2 → 2 \/ 25 slots/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(persistence.applySpacecraftEdit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Use library default' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Apply to 1' }));
  await screen.findByRole('button', { name: 'Undo' });
  expect(persistence.applySpacecraftEdit).toHaveBeenCalledWith(
    expect.objectContaining({
      rows: [],
      builds: [expect.objectContaining({ id: first.build.id, satelliteOverrides: [] })],
    }),
  );
});

it('names project-wide deletion even from a build and surfaces a stale review', async () => {
  const first = newRadioBuildForProfile('p', 'radio-io-opengd77-1701', 'Handheld');
  radios.push(first);
  library.satellites = [newSatellite('p', 'Alpha', 1)];
  show(
    validTle,
    '/library/satellite-keps?scope=build&build=' +
      first.build.id +
      '&focus=' +
      library.satellites[0]!.id,
  );
  expect(await screen.findByLabelText('Alpha on Handheld')).toBeVisible();
  fireEvent.click(screen.getByLabelText('Actions for Alpha'));
  fireEvent.click(await screen.findByText('Delete from July library…'));
  expect(await screen.findByText('Delete from July library?')).toBeVisible();
  expect(persistence.applySpacecraftEdit).not.toHaveBeenCalled();
  vi.mocked(persistence.applySpacecraftEdit).mockResolvedValueOnce(null);
  fireEvent.click(screen.getByRole('button', { name: 'Delete 1' }));
  expect(await screen.findByText(/The project changed/)).toBeVisible();
});

it.each([
  ['stop', 'Stop tracking in July?'],
  ['delete', 'Delete from July library?'],
])('opens a %s review from a pass without applying it', async (action, title) => {
  const row = newSatellite('p', 'Alpha', 1);
  library.satellites = [row];
  show(validTle, '/library/satellite-keps?scope=track&focus=' + row.id + '&action=' + action);
  expect(await screen.findByText(title)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(persistence.applySpacecraftEdit).not.toHaveBeenCalled();
});

it('shows stale only, selects all matching mixed defaults and reviews excluding only those rows', async () => {
  const stale = newSatellite('p', 'Old', 10);
  library.satellites = [
    stale,
    newSatellite('p', 'Already off', 11, { enabled: false }),
    newSatellite('p', 'Unknown', 12, { epoch: 'invalid' }),
    newSatellite('p', 'Current', 13, { epoch: new Date().toISOString() }),
  ];
  show(validTle);
  await screen.findByText('Set up a radio');
  fireEvent.click(screen.getByRole('button', { name: 'Stale only' }));
  expect(screen.queryByText('Current')).toBeNull();
  expect(screen.queryByText('Unknown')).toBeNull();
  fireEvent.click(screen.getByText('Select all matches (2)'));
  fireEvent.click(screen.getByRole('button', { name: 'Exclude' }));
  expect(await screen.findByText(/1 of 2 selected will change/)).toBeVisible();
  fireEvent.click(screen.getByText('Apply to 1'));
  await screen.findByRole('button', { name: 'Undo' });
  expect(persistence.applySpacecraftEdit).toHaveBeenCalledWith(
    expect.objectContaining({
      rows: [expect.objectContaining({ id: stale.id, enabled: false, tracked: true })],
    }),
  );
});

it('opens a stale-only link with no stale rows and offers Show all', async () => {
  library.satellites = [newSatellite('p', 'New', 1, { epoch: new Date().toISOString() })];
  show(validTle, '/library/satellite-keps?scope=track&stale=1');
  await screen.findByText('Set up a radio');
  expect(screen.queryByLabelText('Select New')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
  expect(screen.getByLabelText('Select New')).toBeVisible();
});

it('uses this project’s local stale threshold for the selection', async () => {
  mergeTrackingDashboardPrefs('p', { orbitAgeDays: 3 });
  try {
    const epoch = new Date(Date.now() - 4 * 86400000).toISOString();
    library.satellites = [newSatellite('p', 'Recent', 1, { epoch })];
    show(validTle, '/library/satellite-keps?stale=1');
    await screen.findByText('Set up a radio');
    expect(screen.getByLabelText('Select Recent')).toBeVisible();
    expect(screen.getByText('Select all matches (1)')).toBeVisible();
  } finally {
    mergeTrackingDashboardPrefs('p', { orbitAgeDays: 14 });
  }
});
