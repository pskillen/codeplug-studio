import { useEffect, useState } from 'react';
import { outputReport } from '@core/services/outputReport.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { RadioBuild } from '@core/models/formatBuild.ts';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import { assemble, exportInclusionWarnings } from '@core/services/assemble.ts';
import { loadLibrarySlice } from '../lib/loadLibrarySlice.ts';
import { channelsInCableWrite } from '../services/radioIoWriteProjection.ts';
import { persistence } from '../state/persistence.ts';

export interface BuildSettingsCheck {
  report?: ReturnType<typeof outputReport>;
  warnings?: ExportWarning[];
  failed: boolean;
  retry: () => void;
}

/** Only publish results from this build, pathway and library revision. */
export function useBuildDefaultNotes(
  build: RadioBuild,
  egress: Pick<EgressPath, 'formatId' | 'profileId'>,
  projectId: string | null | undefined,
): BuildSettingsCheck {
  const { formatId, profileId } = egress;
  const [revision, refresh] = useState(0);
  const [loaded, setLoaded] = useState<{
    build: RadioBuild;
    key: string;
    report?: BuildSettingsCheck['report'];
    warnings?: ExportWarning[];
  }>();
  const key = JSON.stringify([projectId, formatId, profileId, revision]);
  useEffect(() => {
    if (!projectId) return;
    return persistence.subscribe?.((change) => {
      if (change.projectId === projectId) refresh((n) => n + 1);
    });
  }, [projectId]);
  useEffect(() => {
    if (!projectId || !profileId) return;
    let cancelled = false;
    void loadLibrarySlice(persistence, projectId)
      .then((library) => {
        if (cancelled) return;
        const output = { formatId, profileId };
        const assembled = assemble(build, library, output);
        const report = outputReport(
          build,
          library,
          assembled,
          channelsInCableWrite(assembled, build, library, output).map((row) => row.entity),
        );
        setLoaded({
          build,
          key,
          report,
          warnings: [...exportInclusionWarnings(build, library, assembled), ...report.notes],
        });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ build, key });
      });
    return () => {
      cancelled = true;
    };
  }, [build, projectId, formatId, profileId, key]);
  const current = loaded?.build === build && loaded.key === key ? loaded : undefined;
  return {
    report: current?.report,
    warnings: current?.warnings,
    failed: !!current && !current.report,
    retry: () => refresh((n) => n + 1),
  };
}
