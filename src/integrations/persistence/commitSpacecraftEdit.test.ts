import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { newProjectMeta, newRadioBuildForProfile, newSatellite } from '@core/domain/factories.ts';
import { reviewSpacecraft } from '@core/domain/satellite/spacecraftEdit.ts';
import { IndexedDbProjectPersistence } from './indexedDb.ts';

async function fixture() {
  const meta = newProjectMeta('July');
  const projectId = meta.projectId;
  const store = new IndexedDbProjectPersistence('spacecraft-' + projectId);
  const row = newSatellite(projectId, 'AO', 42);
  const other = newSatellite(projectId, 'ISS', 43, { enabled: false });
  const radios = ['A', 'B'].map((name) =>
    newRadioBuildForProfile(projectId, 'radio-io-opengd77-1701', name),
  );
  const builds = radios.map((r) => r.build);
  const paths = radios.map((r) => r.egress);
  const first = builds[0]!;
  first.satelliteOverrides = [
    { libraryEntityId: row.id, wireName: 'Label' },
    { libraryEntityId: other.id, excluded: true },
  ];
  const rows = [row, other];
  await store.seedProject({ meta, satellites: rows, radioBuilds: builds, egressPaths: paths });
  const before = { projectId, projectRevision: meta.revision, rows, builds, paths };
  return { store, projectId, meta, before, row, other, first, ids: new Set(rows.map((s) => s.id)) };
}
it('records a mixed default edit without changing legacy tracking or explicit build choices', async () => {
  const { store, projectId, before, row, other, first, ids } = await fixture();
  const review = reviewSpacecraft(before, ids, { scope: 'default', enabled: false });
  expect(review.changed).toEqual([row]);
  const undo = await store.applySpacecraftEdit(review.edit);
  expect(await store.getSatellite(projectId, row.id)).toMatchObject({
    enabled: false,
    tracked: true,
  });
  expect(await store.getSatellite(projectId, other.id)).toEqual(other);
  expect((await store.getRadioBuild(projectId, first.id))?.satelliteOverrides).toEqual(
    first.satelliteOverrides,
  );
  expect(await store.applySpacecraftEdit(undo!)).toBeTruthy();
  expect(await store.getSatellite(projectId, row.id)).toMatchObject({ enabled: true, revision: 3 });
  store.close();
});
it('deletes only the reviewed spacecraft and its pair overrides across builds and restores both in one edit', async () => {
  const { store, projectId, before, row, other, first } = await fixture();
  const pair = { id: 'pair' } as (typeof row.transmitters)[number];
  row.transmitters = [pair];
  const second = before.builds[1]!;
  second.satelliteOverrides = [
    { libraryEntityId: pair.id, wireName: 'Backup', satelliteBankSlot: 'fm' },
  ];
  await store.putSatellite(row, 1);
  await store.putRadioBuild(second, 1);
  before.rows = await store.listSatellites(projectId);
  before.builds = await store.listRadioBuilds(projectId);
  const another = newProjectMeta('August');
  await store.seedProject({
    meta: another,
    satellites: [{ ...row, projectId: another.projectId }],
  });
  const review = reviewSpacecraft(before, new Set([row.id]), { scope: 'delete' });
  const undo = await store.applySpacecraftEdit(review.edit);
  expect(await store.getSatellite(projectId, row.id)).toBeNull();
  expect(await store.getSatellite(another.projectId, row.id)).toBeTruthy();
  expect((await store.getRadioBuild(projectId, first.id))?.satelliteOverrides).toEqual([
    { libraryEntityId: other.id, excluded: true },
  ]);
  expect((await store.getRadioBuild(projectId, second.id))?.satelliteOverrides).toEqual([]);
  expect(await store.applySpacecraftEdit(undo!)).toBeTruthy();
  expect((await store.getSatellite(projectId, row.id))?.transmitters[0]?.id).toBe('pair');
  expect((await store.getRadioBuild(projectId, second.id))?.satelliteOverrides).toEqual(
    second.satelliteOverrides,
  );
  store.close();
});
it('counts inherited off as an explicit change and keeps names and pair selections', async () => {
  const { store, before, first, ids, other, row } = await fixture();
  first.satelliteOverrides = [
    { libraryEntityId: row.id, wireName: 'Label' },
    { libraryEntityId: 'pair', forceInclude: true },
  ];
  const review = reviewSpacecraft(before, ids, {
    scope: 'build',
    buildId: first.id,
    choice: 'exclude',
  });
  expect(review.changed).toContain(other);
  expect(review.edit.builds).toHaveLength(1);
  expect(review.edit.builds[0]?.satelliteOverrides).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ libraryEntityId: row.id, wireName: 'Label', excluded: true }),
      expect.objectContaining({ libraryEntityId: 'pair', forceInclude: true }),
    ]),
  );
  store.close();
});
it.each(['satellite', 'build', 'connection', 'project', 'added build', 'deleted row'])(
  'refuses the entire edit after a concurrent %s change',
  async (kind) => {
    const { store, projectId, before, first, row, other, meta, ids } = await fixture();
    const review = reviewSpacecraft(before, ids, { scope: 'delete' });
    if (kind === 'satellite') await store.putSatellite(other, 1);
    if (kind === 'build') await store.putRadioBuild(first, 1);
    if (kind === 'connection') await store.putEgressPath(before.paths[0]!, 1);
    if (kind === 'project') await store.putProjectMeta(meta, 1);
    if (kind === 'added build')
      await store.putRadioBuild(
        newRadioBuildForProfile(projectId, 'radio-io-at-d890uv').build,
        null,
      );
    if (kind === 'deleted row') await store.deleteEntity(projectId, 'satellite', other.id);
    expect(await store.applySpacecraftEdit(review.edit)).toBeNull();
    expect(await store.getSatellite(projectId, row.id)).toEqual(row);
    expect((await store.getRadioBuild(projectId, first.id))?.satelliteOverrides).toEqual(
      first.satelliteOverrides,
    );
    store.close();
  },
);

it('refuses delayed refresh or editor saves after deletion, and Undo after a concurrent build edit', async () => {
  const { store, before, projectId, row, first } = await fixture();
  const review = reviewSpacecraft(before, new Set([row.id]), { scope: 'delete' });
  const undo = await store.applySpacecraftEdit(review.edit);
  expect(
    (await store.putSatellitesBatch([{ row, expectedRevision: row.revision }])).results[0]?.ok,
  ).toBe(false);
  expect((await store.putSatellite(row, row.revision)).ok).toBe(false);
  await store.putRadioBuild({ ...first, name: 'Renamed' }, 2);
  expect(await store.applySpacecraftEdit(undo!)).toBeNull();
  expect(await store.getSatellite(projectId, row.id)).toBeNull();
  expect((await store.getRadioBuild(projectId, first.id))?.name).toBe('Renamed');
  store.close();
});

it('reviews just one build in a two-build project, preserves pair choices and refuses wider edits', async () => {
  const { store, before, projectId, first, row } = await fixture();
  const second = before.builds[1]!;
  const scope = { ...before, builds: [first], paths: [before.paths[0]!], targetOnly: true };
  const ids = new Set([row.id]);
  expect(
    await store.applySpacecraftEdit(reviewSpacecraft(scope, ids, { scope: 'delete' }).edit),
  ).toBeNull();
  const review = reviewSpacecraft(scope, ids, {
    scope: 'build',
    buildId: first.id,
    choice: 'exclude',
  });
  const undo = await store.applySpacecraftEdit(review.edit);
  expect((await store.getRadioBuild(projectId, first.id))?.satelliteOverrides).toContainEqual(
    expect.objectContaining({ libraryEntityId: row.id, excluded: true, wireName: 'Label' }),
  );
  expect((await store.getRadioBuild(projectId, second.id))?.revision).toBe(1);
  expect(await store.applySpacecraftEdit(undo!)).toBeTruthy();
  expect((await store.getRadioBuild(projectId, first.id))?.satelliteOverrides).toEqual(
    first.satelliteOverrides,
  );
  store.close();
});
