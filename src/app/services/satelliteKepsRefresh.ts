import { isoNow } from '@core/models/revision.ts';
import type { ProjectPersistence } from '@integrations/persistence/index.ts';
import { fetchSatelliteSet } from '@integrations/satellites/fetchSatelliteSet.ts';
import { mergeSatelliteSet } from '@integrations/satellites/mergeSatelliteSet.ts';

export const outcomeLabels = {
  updated: 'updated',
  unchanged: 'unchanged',
  missing: 'absent from feed',
  older: 'older in feed',
  failed: 'failed',
};
export interface KepsReport {
  source: string;
  groups: Record<keyof typeof outcomeLabels, { id: string; name: string; noradId: number }[]>;
  warnings: string[];
  error: string | null;
}

export function outcomeCounts(report: KepsReport) {
  return (Object.keys(outcomeLabels) as (keyof typeof outcomeLabels)[]).flatMap((key) => {
    const count = report.groups[key].length;
    return count ? [`${count} ${outcomeLabels[key]}`] : [];
  });
}

/** Read revisions before the network request. A simultaneous edit always wins. */
export async function refreshSatelliteKeps(
  store: ProjectPersistence,
  projectId: string,
): Promise<KepsReport> {
  const saved = await store.listSatellites(projectId);
  if (!saved.length) throw new Error('Add a spacecraft from the catalogue before updating Keps.');
  const { source, entries, warnings } = await fetchSatelliteSet({ refresh: true });
  const { rows, outcomes } = mergeSatelliteSet(saved, entries, source, projectId);
  const puts = rows.flatMap((row, index) =>
    row === saved[index] ? [] : [{ row, expectedRevision: saved[index]!.revision }],
  );
  const { results } = puts.length ? await store.putSatellitesBatch(puts) : { results: [] };
  const failed = new Set(puts.filter((_, index) => !results[index]?.ok).map((put) => put.row.id));
  const groups: KepsReport['groups'] = {
    updated: [],
    unchanged: [],
    older: [],
    missing: [],
    failed: [],
  };
  for (const { id, name, noradId } of saved) {
    groups[failed.has(id) ? 'failed' : outcomes.get(id)!].push({ id, name, noradId });
  }
  const report: KepsReport = {
    source: source === 'amsat' ? 'AMSAT' : 'CelesTrak',
    groups,
    warnings: warnings.map((w) => w.message),
    error: null,
  };
  if (failed.size) {
    report.error = 'Some changes could not be saved. Retry to check those spacecraft again.';
  } else if (!groups.updated.length && !groups.unchanged.length) {
    report.error = 'No current matches. Kept the saved orbits and previous check time.';
  } else {
    try {
      const meta = await store.loadProjectMeta(projectId);
      const check =
        meta &&
        (await store.putProjectMeta(
          { ...meta, satelliteLibraryLastUpdated: isoNow() },
          meta.revision,
        ));
      if (!check?.ok) report.error = 'Could not save the check time.';
    } catch {
      report.error = 'Could not save the check time.';
    }
  }
  return report;
}
