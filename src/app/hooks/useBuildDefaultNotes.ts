import { useEffect, useState } from 'react';
import {
  buildDefaultNotes,
  hasBuildDefaults,
} from '@core/import-export/channelBehaviourDefaults/buildDefaultNotes.ts';
import type { BuildDefaultExportWarning } from '@core/import-export/exportWarning.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { RadioBuild } from '@core/models/formatBuild.ts';
import { assemble } from '@core/services/assemble.ts';
import { loadLibrarySlice } from '../lib/loadLibrarySlice.ts';
import { channelsInCableWrite } from '../services/radioIoWriteProjection.ts';
import { persistence } from '../state/persistence.ts';

const NONE: readonly BuildDefaultExportWarning[] = [];

/**
 * What this build's own channel defaults do to its channels on the active pathway: the same notes
 * an export or Write shows. Empty while loading, and when the build sets no defaults.
 */
export function useBuildDefaultNotes(
  build: RadioBuild,
  egress: Pick<EgressPath, 'formatId' | 'profileId'> | null | undefined,
  projectId: string | null | undefined,
): readonly BuildDefaultExportWarning[] {
  const [loaded, setLoaded] = useState<{
    build: RadioBuild;
    notes: readonly BuildDefaultExportWarning[];
  } | null>(null);
  const active = hasBuildDefaults(build.exportSettings);
  const formatId = egress?.formatId;
  const profileId = egress?.profileId;

  useEffect(() => {
    if (!active || !projectId || !formatId || !profileId) return;
    let cancelled = false;
    void loadLibrarySlice(persistence, projectId).then((library) => {
      if (cancelled) return;
      const assembled = assemble(build, library, { formatId, profileId });
      setLoaded({
        build,
        notes: buildDefaultNotes({
          formatId,
          profileId,
          exportSettings: build.exportSettings,
          libraryDefaults: library.channelDefaults,
          channels: channelsInCableWrite(assembled, build, library, { formatId, profileId }).map(
            (row) => row.entity,
          ),
        }),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [build, active, projectId, formatId, profileId]);

  return active && loaded?.build === build ? loaded.notes : NONE;
}
