import { useRef, useState } from 'react';
import { refreshSatelliteKeps } from '../services/satelliteKepsRefresh.ts';
import { persistence } from '../state/persistence.ts';
import { useProjects } from '../state/useProjects.ts';

interface RefreshState {
  projectId: string;
  message: string | null;
  error: string | null;
  refreshing: boolean;
}

export function useSatelliteKepsRefresh() {
  const { activeProjectId, refreshProjects } = useProjects();
  const [status, setStatus] = useState<RefreshState | null>(null);
  const pending = useRef(new Set<string>());
  const current = status?.projectId === activeProjectId ? status : null;

  async function refresh() {
    const projectId = activeProjectId;
    if (!projectId || pending.current.has(projectId)) return;
    pending.current.add(projectId);
    setStatus({ projectId, refreshing: true, message: null, error: null });
    let message: string | null = null;
    let error: string | null = null;
    try {
      // useLibrary subscribers reload from the batch notification, including partial successes.
      message = await refreshSatelliteKeps(persistence, projectId);
      await refreshProjects();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'Failed to update Keps.';
    } finally {
      pending.current.delete(projectId);
      setStatus((previous) =>
        previous?.projectId === projectId
          ? { projectId, refreshing: false, message, error }
          : previous,
      );
    }
  }
  return {
    refresh,
    refreshing: current?.refreshing ?? false,
    message: current?.message ?? null,
    error: current?.error ?? null,
  };
}
