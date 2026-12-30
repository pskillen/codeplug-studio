import { useState } from 'react';
import {
  loadTrackingDashboardPrefs,
  mergeTrackingDashboardPrefs,
} from '@integrations/listPrefs/index.ts';
import { useProjects } from '../state/useProjects.ts';

export function orbitAge(epoch: string | null | undefined, now: number, thresholdDays = 14) {
  const time = Date.parse(epoch ?? '');
  if (!Number.isFinite(time)) return { kind: 'unknown', days: null } as const;
  const days = Math.max(0, Math.floor((now - time) / 86400000));
  return { kind: days >= thresholdDays ? 'stale' : 'current', days } as const;
}

function valid(days: number | undefined): days is number {
  return days !== undefined && Number.isSafeInteger(days) && days > 0;
}

export function useOrbitAge() {
  const { activeProjectId } = useProjects();
  const [local, setLocal] = useState<{ projectId: string; days: number }>();
  const saved = activeProjectId
    ? loadTrackingDashboardPrefs(activeProjectId)?.orbitAgeDays
    : undefined;
  const days = local?.projectId === activeProjectId ? local?.days : saved;
  return {
    thresholdDays: valid(days) ? days : 14,
    setThresholdDays(value: number) {
      if (!activeProjectId || !valid(value)) return;
      mergeTrackingDashboardPrefs(activeProjectId, { orbitAgeDays: value });
      setLocal({ projectId: activeProjectId, days: value });
    },
  };
}
