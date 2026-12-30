import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { newProjectMeta, newSatellite } from '@core/domain/factories.ts';
import { synthesizeLegacySatelliteTransmitters } from '@core/domain/satellite/legacySatelliteTransmitters.ts';
import { InMemoryProjectPersistence } from '@integrations/persistence/inMemory.ts';
import {
  mockTextFetch,
  setupSatelliteDirectoryTestMocks,
  teardownSatelliteDirectoryTestMocks,
} from '@integrations/satellites/testHelpers.ts';
import { refreshSatelliteKeps } from './satelliteKepsRefresh.ts';

const feed = readFileSync('src/core/domain/tle/__fixtures__/valid.tle', 'utf8');
const meta = newProjectMeta('Kepler');
const id = meta.projectId;
const saved = newSatellite(id, 'Custom', 25544, {
  enabled: false,
  tracked: true,
  epoch: '2023-01-01',
  transmitters: synthesizeLegacySatelliteTransmitters({
    uplinkHz: 145990000,
    downlinkHz: 437800000,
    uplinkToneHz: 67,
    downlinkToneHz: null,
  }),
});
let store: InMemoryProjectPersistence;

beforeEach(async () => {
  setupSatelliteDirectoryTestMocks();
  store = new InMemoryProjectPersistence();
  await store.seedProject({ meta, satellites: [saved] });
});
afterEach(() => teardownSatelliteDirectoryTestMocks());

it('only updates newer saved orbits, preserves pairs and revisions on retry, and reports missing and invalid entries', async () => {
  const missing = newSatellite(id, 'Absent', 12345);
  await store.putSatellite(missing, null);
  mockTextFetch(200, feed + '\nbroken');
  const result = await refreshSatelliteKeps(store, id);
  expect(result.groups.updated).toMatchObject([{ id: saved.id }]);
  expect(result.groups.missing).toMatchObject([{ id: missing.id, name: 'Absent' }]);
  expect(result.warnings).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await store.listSatellites(id)).toMatchObject([
    { id: missing.id, revision: missing.revision },
    {
      name: saved.name,
      id: saved.id,
      transmitters: saved.transmitters,
      enabled: false,
      tracked: true,
      revision: 2,
    },
  ]);
  expect((await store.loadProjectMeta(id))?.satelliteLibraryLastUpdated).toBeTruthy();
  expect((await refreshSatelliteKeps(store, id)).groups.unchanged).toMatchObject([
    { id: saved.id },
  ]);
  expect((await store.listSatellites(id))[1]?.revision).toBe(2);
});

it.each([
  [429, '', /rate limit/i],
  [200, '', /no usable/i],
] as const)(
  'keeps the previous check and data when both providers fail or cannot improve a newer orbit (%i)',
  async (status, body, reason) => {
    await store.putSatellite({ ...saved, epoch: '2025-01-01' }, saved.revision);
    const before = await store.listSatellites(id);
    mockTextFetch(status, body);
    await expect(refreshSatelliteKeps(store, id)).rejects.toThrow(reason);
    expect(await store.listSatellites(id)).toEqual(before);
    expect((await store.loadProjectMeta(id))?.satelliteLibraryLastUpdated).toBeUndefined();
  },
);

it('retains a concurrent edit and reports the conflicting row', async () => {
  vi.stubGlobal('fetch', async () => {
    await store.putSatellite({ ...saved, name: 'Concurrent edit' }, saved.revision);
    return new Response(feed);
  });
  const report = await refreshSatelliteKeps(store, id);
  expect(report.groups.failed).toMatchObject([{ id: saved.id, name: 'Custom' }]);
  expect(report.error).toMatch(/retry/i);
  expect(await store.listSatellites(id)).toMatchObject([
    { name: 'Concurrent edit', epoch: saved.epoch },
  ]);
  expect((await store.loadProjectMeta(id))?.satelliteLibraryLastUpdated).toBeUndefined();
});

it('keeps newer saved orbits and the previous check time', async () => {
  await store.putSatellite({ ...saved, epoch: '2025-01-01' }, saved.revision);
  mockTextFetch(200, feed);
  const result = await refreshSatelliteKeps(store, id);
  expect(result.groups.older).toMatchObject([{ id: saved.id }]);
  expect(result.error).toMatch(/no current matches/i);
  expect((await store.loadProjectMeta(id))?.satelliteLibraryLastUpdated).toBeUndefined();
});
