import { useSyncExternalStore } from 'react';
import {
  outcomeCounts,
  refreshSatelliteKeps,
  type KepsReport,
} from '../services/satelliteKepsRefresh.ts';
import { persistence } from '../state/persistence.ts';
import { useProjects } from '../state/useProjects.ts';

interface RefreshState {
  report?: KepsReport;
  error?: string | null;
  dismissed?: boolean;
  refreshing?: boolean;
}

// The last check is available across route changes for this tab's lifetime.
const checks = new Map<string, RefreshState>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function publish(id: string, state: RefreshState) {
  checks.set(id, state);
  for (const listener of listeners) listener();
}

export function useSatelliteKepsRefresh() {
  const { activeProjectId, refreshProjects, trackingStore = persistence } = useProjects();
  const current = useSyncExternalStore(subscribe, () =>
    activeProjectId ? checks.get(activeProjectId) : undefined,
  );
  async function refresh() {
    const projectId = activeProjectId;
    if (!projectId || checks.get(projectId)?.refreshing) return;
    publish(projectId, { refreshing: true });
    let report: KepsReport | undefined;
    try {
      report = await refreshSatelliteKeps(trackingStore, projectId);
      await refreshProjects();
      publish(projectId, { report, error: report.error });
    } catch (cause) {
      publish(projectId, {
        report,
        error: cause instanceof Error ? cause.message : 'Failed to update Keps.',
      });
    }
  }
  const report = current?.report;
  return {
    refresh,
    refreshing: current?.refreshing ?? false,
    report,
    message: report
      ? [
          report.source,
          ...outcomeCounts(report),
          ...(report.warnings.length ? [`${report.warnings.length} invalid entries skipped`] : []),
        ].join(' · ')
      : null,
    error: current?.error ?? null,
    dismissed: current?.dismissed,
    dismiss: () => {
      if (activeProjectId && current) publish(activeProjectId, { ...current, dismissed: true });
    },
  };
}
