import { useState } from 'react';
import { Stack, Text } from '@mantine/core';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import { useBuildDefaultNotes, type BuildSettingsCheck } from '../../hooks/useBuildDefaultNotes.ts';
import { useOptionalBuildLayout } from '../../routes/builds/BuildLayoutContext.tsx';
import { WarningsList } from '../egress/index.ts';
import { Button } from '../v2/index.ts';

function Result({ check, path }: { check: BuildSettingsCheck; path: EgressPath }) {
  const { report, failed, retry } = check;
  if (failed)
    return (
      <Button variant="secondary" onClick={retry}>
        Couldn’t check this build. Try again
      </Button>
    );
  if (!report) return <Text role="status">Checking the build…</Text>;
  return (
    <Stack gap="xs">
      <Text size="sm">
        {path.label ?? path.profileId} · These are the build settings. Export or Write checks the
        final output.
      </Text>
      <WarningsList
        mode="full"
        warnings={check.warnings ?? report.notes}
        channelSettings={report.summary}
        operation={path.formatId === 'radio-io' ? 'write' : 'export'}
      />
    </Stack>
  );
}
function LoadReport({ build, path }: { build: RadioBuild; path: EgressPath }) {
  const check = useBuildDefaultNotes(build, path, build.projectId);
  return <Result check={check} path={path} />;
}

/** Inspect the chosen pathway without connecting or starting a file download. */
export default function BuildReport({ check }: { check?: BuildSettingsCheck }) {
  const context = useOptionalBuildLayout();
  const [open, setOpen] = useState(false);
  if (!context?.activeEgress) return null;
  const { activeEgress, build } = context;
  return (
    <div>
      <Button variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide build report' : 'View build report'}
      </Button>
      {open &&
        (check ? (
          <Result check={check} path={activeEgress} />
        ) : (
          <LoadReport build={build} path={activeEgress} />
        ))}
    </div>
  );
}
