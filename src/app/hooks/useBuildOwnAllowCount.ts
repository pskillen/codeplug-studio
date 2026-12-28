import { useEffect, useState } from 'react';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { RadioBuild } from '@core/models/formatBuild.ts';
import { assemble } from '@core/services/assemble.ts';
import { loadLibrarySlice } from '../lib/loadLibrarySlice.ts';
import { persistence } from '../state/persistence.ts';

/**
 * How many channels in this build are set to Allow TX themselves, so still transmit when the
 * build default is RX only. 0 while loading, and whenever the build default is anything else.
 */
export function useBuildOwnAllowCount(
  build: RadioBuild,
  egress: Pick<EgressPath, 'formatId' | 'profileId'> | null | undefined,
  projectId: string | null | undefined,
): number {
  const [counted, setCounted] = useState<{ build: RadioBuild; count: number } | null>(null);
  const forbids = build.exportSettings?.defaultForbidTransmit === 'forbid';
  const formatId = egress?.formatId;
  const profileId = egress?.profileId;

  useEffect(() => {
    if (!forbids || !projectId || !formatId || !profileId) return;
    let cancelled = false;
    void loadLibrarySlice(persistence, projectId).then((library) => {
      if (cancelled) return;
      const { channels } = assemble(build, library, { formatId, profileId });
      setCounted({
        build,
        count: channels.filter((row) => row.entity.forbidTransmit === 'allow').length,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [build, forbids, projectId, formatId, profileId]);

  return forbids && counted?.build.id === build.id ? counted.count : 0;
}
