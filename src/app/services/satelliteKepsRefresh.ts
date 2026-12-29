import { isoNow } from '@core/models/revision.ts';
import type { ProjectPersistence } from '@integrations/persistence/index.ts';
import { fetchSatelliteSet } from '@integrations/satellites/fetchSatelliteSet.ts';
import { mergeSatelliteSet } from '@integrations/satellites/mergeSatelliteSet.ts';

/** Read revisions before the network request. A simultaneous edit always wins. */
export async function refreshSatelliteKeps(store: ProjectPersistence, projectId: string) {
  const saved = await store.listSatellites(projectId);
  if (!saved.length) throw new Error('Add a spacecraft from the catalogue before updating Keps.');
  const { source, entries, warnings } = await fetchSatelliteSet({ refresh: true });
  const { rows, unchanged, older, missing } = mergeSatelliteSet(saved, entries, source, projectId);
  const puts = rows.flatMap((row, index) =>
    row === saved[index] ? [] : [{ row, expectedRevision: saved[index]!.revision }],
  );
  const { results } = puts.length ? await store.putSatellitesBatch(puts) : { results: [] };
  const failed = puts.filter((_, index) => !results[index]?.ok).map((put) => put.row.name);
  const updated = puts.length - failed.length;
  function count(label: string, names: string[]) {
    return names.length ? `${names.length} ${label} (${names.join(', ')})` : `0 ${label}`;
  }
  const summary = [
    source === 'amsat' ? 'AMSAT' : 'CelesTrak',
    `${updated} updated`,
    `${unchanged} unchanged`,
    count('older', older),
    count('missing', missing),
    count('failed', failed),
  ];
  if (warnings.length)
    summary.push(`${warnings.length} invalid feed entries skipped. ${warnings[0]!.message}`);
  const message = summary.join(' · ');
  if (failed.length)
    throw new Error(
      `${message}. Some spacecraft changed during refresh. Retry to check them again.`,
    );
  if (!updated && !unchanged)
    throw new Error(
      `${message}. No current matches. Kept the saved orbits and previous check time.`,
    );
  const meta = await store.loadProjectMeta(projectId);
  const check =
    meta &&
    (await store.putProjectMeta({ ...meta, satelliteLibraryLastUpdated: isoNow() }, meta.revision));
  if (!check?.ok) {
    throw new Error(`${message}. Could not save the check time. Retry the update.`);
  }
  return message;
}
