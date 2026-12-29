import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { newSatellite } from '@core/domain/factories.ts';
import validTle from '@core/domain/tle/__fixtures__/valid.tle?raw';
import { persistence } from '../../../state/persistence.ts';
import SatelliteKepsListPage from './SatelliteKepsListPage.tsx';

vi.mock('../../../state/persistence.ts', () => ({
  persistence: {
    putSatellitesBatch: vi.fn(),
    loadProjectMeta: vi.fn(async () => ({ revision: 1 })),
    putProjectMeta: vi.fn(),
  },
}));
const library = vi.hoisted(() => ({ satellites: [] as ReturnType<typeof newSatellite>[] }));
vi.mock('../../../state/useLibrary.ts', () => ({
  useLibrary: () => ({ library, projectId: 'p', reload: vi.fn() }),
}));
vi.mock('../../../state/useProjects.ts', () => ({
  useProjects: () => ({
    activeProject: { satelliteLibraryLastUpdated: '2026-12-01T00:00:00Z' },
    refreshProjects: vi.fn(),
  }),
}));
vi.mock(
  '../../../components/SatelliteKepsWriteTargetModal/SatelliteKepsWriteTargetModal.tsx',
  () => ({ default: () => null }),
);
vi.mock('@integrations/satellites/satnogsClient.ts', () => ({
  fetchSatnogsEnrichmentForNoradIds: async () => ({ entries: [], failures: [] }),
}));

function refresh(body: string) {
  vi.stubGlobal('fetch', async () => new Response(body));
  render(
    <MantineProvider>
      <MemoryRouter>
        <SatelliteKepsListPage />
      </MemoryRouter>
    </MantineProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Update from CelesTrak/AMSAT' }));
}
afterEach(() => {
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
