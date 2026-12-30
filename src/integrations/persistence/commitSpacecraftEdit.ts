import type { SpacecraftEdit } from '@core/domain/satellite/spacecraftEdit.ts';
import { isoNow, nextRevision, type PersistableRow } from '@core/models/revision.ts';
import { STORES } from './stores.ts';

function matches(actual: PersistableRow[], expected: PersistableRow[]) {
  const byId = new Map(expected.map((row) => [row.id, row]));
  return (
    actual.length === expected.length &&
    actual.every((row) => {
      const previous = byId.get(row.id);
      return previous?.revision === row.revision && previous.updatedAt === row.updatedAt;
    })
  );
}

/** Check membership as well as revisions. An added build can change a reviewed deletion. */
export function commitSpacecraftEdit(
  db: IDBDatabase,
  edit: SpacecraftEdit,
): Promise<SpacecraftEdit | null> {
  const { before } = edit;
  const { projectId, projectRevision } = before;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      [STORES.project, STORES.satellite, STORES.radioBuild, STORES.egressPath],
      'readwrite',
    );
    const meta = tx.objectStore(STORES.project).get([projectId, projectId]);
    const satellites = tx.objectStore(STORES.satellite);
    const builds = tx.objectStore(STORES.radioBuild);
    const rows = satellites.index('byProject').getAll(projectId);
    const radios = builds.index('byProject').getAll(projectId);
    const paths = tx.objectStore(STORES.egressPath).index('byProject').getAll(projectId);
    let inverse: SpacecraftEdit | null = null;
    tx.oncomplete = () => resolve(inverse);
    tx.onabort = () => reject(tx.error ?? new Error('Could not save spacecraft.'));
    // IndexedDB dispatches request results in issue order. Queue all writes in the final callback.
    paths.onsuccess = () => {
      const buildId = before.builds[0]?.id;
      const path = before.paths[0];
      if (
        before.targetOnly &&
        (!buildId ||
          before.builds.length !== 1 ||
          before.paths.length !== 1 ||
          path?.radioBuildId !== buildId ||
          edit.remove.length ||
          edit.rows.length ||
          edit.builds.some((b) => b.id !== buildId))
      )
        return;

      if (
        meta.result?.revision !== projectRevision ||
        !matches(rows.result, before.rows) ||
        !matches(
          before.targetOnly ? radios.result.filter((b) => b.id === buildId) : radios.result,
          before.builds,
        ) ||
        !matches(
          before.targetOnly ? paths.result.filter((p) => p.id === path?.id) : paths.result,
          before.paths,
        ) ||
        [...before.rows, ...before.builds, ...before.paths, ...edit.rows, ...edit.builds].some(
          (row) => row.projectId !== projectId,
        )
      )
        return;
      const now = isoNow();
      function write<T extends PersistableRow>(
        store: IDBObjectStore,
        current: T[],
        updates: T[],
        remove: string[] = [],
      ) {
        const next = new Map(current.map((row) => [row.id, row]));
        const restore: T[] = [];
        const added: string[] = [];
        for (const id of remove) {
          const row = next.get(id);
          if (row) restore.push(row);
          next.delete(id);
          store.delete([projectId, id]);
        }
        for (const row of updates) {
          const previous = next.get(row.id);
          if (previous) restore.push(previous);
          else added.push(row.id);
          const saved = {
            ...row,
            revision: nextRevision(previous?.revision ?? row.revision),
            updatedAt: now,
          };
          store.put(saved);
          next.set(row.id, saved);
        }
        return { next: [...next.values()], restore, added };
      }
      const savedRows = write(satellites, before.rows, edit.rows, edit.remove);
      const savedBuilds = write(builds, before.builds, edit.builds);
      inverse = {
        before: { ...before, rows: savedRows.next, builds: savedBuilds.next },
        rows: savedRows.restore,
        builds: savedBuilds.restore,
        remove: savedRows.added,
      };
    };
  });
}
