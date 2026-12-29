import { descriptorsForEgress } from '../../services/radioIoSession.ts';
import { hasSatelliteKepsWriteAdapter } from '../../services/satelliteKepsWriteAdapters.ts';
import { persistence } from '../../state/persistence.ts';
import { resolveRadioWriteGate } from '../../services/radioWriteEnvGate.ts';
import { getFormatProfiles } from '@core/import-export/formatProfiles.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
export interface BuildWriteTarget {
  key: string;
  label: string;
  build: RadioBuild;
  egress: EgressPath;
}

function webSerialRadioLabel(profileId: string, descriptorLabel?: string): string {
  return (
    getFormatProfiles('radio-io').find((row) => row.profileId === profileId)?.label ??
    descriptorLabel ??
    profileId
  );
}

export async function loadKepsTargets(projectId: string) {
  const [builds, egressPaths] = await Promise.all([
    persistence.listRadioBuilds(projectId),
    persistence.listEgressPaths(projectId),
  ]);

  return kepsTargets(builds, egressPaths);
}

export function kepsTargets(builds: RadioBuild[], egressPaths: EgressPath[]) {
  const buildById = new Map(builds.map((b) => [b.id, b]));
  const rows: BuildWriteTarget[] = [];
  for (const egress of egressPaths) {
    if (egress.kind !== 'web-serial') continue;
    if (!hasSatelliteKepsWriteAdapter(egress.profileId)) continue;
    const build = buildById.get(egress.radioBuildId);
    if (!build) continue;
    const descriptor = descriptorsForEgress(egress)[0];
    if (!descriptor || resolveRadioWriteGate(descriptor, undefined, egress.profileId) === 'hidden')
      continue;
    const radioLabel = webSerialRadioLabel(egress.profileId, descriptor?.label);
    rows.push({
      key: `build:${egress.id}`,
      label: `${build.name} — ${radioLabel}`,
      build,
      egress,
    });
  }
  rows.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
  return rows;
}
