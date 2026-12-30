import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { Satellite } from '@core/models/satellite.ts';
import {
  isSatelliteTracked,
  withSatelliteDefaults,
  withSatelliteSelection,
} from './satelliteSelection.ts';

export interface SpacecraftSnapshot {
  projectId: string;
  projectRevision: number;
  /** A dedicated build view reviews only its own connection and choices. */
  targetOnly?: boolean;
  rows: Satellite[];
  builds: RadioBuild[];
  paths: EgressPath[];
}

export type SpacecraftAction =
  | { scope: 'track' | 'default'; enabled: boolean }
  | { scope: 'build'; buildId: string; choice: 'include' | 'exclude' | 'inherit' }
  | { scope: 'delete' };

export interface SpacecraftEdit {
  before: SpacecraftSnapshot;
  rows: Satellite[];
  builds: RadioBuild[];
  remove: string[];
}

export function buildChoice(build: RadioBuild, id: string) {
  const override = build.satelliteOverrides.find((o) => o.libraryEntityId === id);
  return override?.excluded ? 'exclude' : override?.forceInclude ? 'include' : 'inherit';
}

/** Review explicit choices, even when an inherited value currently has the same effect. */
export function reviewSpacecraft(
  before: SpacecraftSnapshot,
  ids: Set<string>,
  action: SpacecraftAction,
) {
  const selected = before.rows.filter((row) => ids.has(row.id));
  const edit: SpacecraftEdit = { before, rows: [], builds: [], remove: [] };
  let changed = selected;
  if (action.scope === 'delete') {
    edit.remove = selected.map((row) => row.id);
    const remove = new Set(
      selected.flatMap((row) => [row.id, ...row.transmitters.map((t) => t.id)]),
    );
    for (const build of before.builds) {
      const satelliteOverrides = build.satelliteOverrides.filter(
        (o) => !remove.has(o.libraryEntityId),
      );
      if (satelliteOverrides.length !== build.satelliteOverrides.length)
        edit.builds.push({ ...build, satelliteOverrides });
    }
  } else if (action.scope === 'build') {
    const build = before.builds.find((b) => b.id === action.buildId);
    if (!build) throw new Error('Build unavailable');
    changed = selected.filter((row) => buildChoice(build, row.id) !== action.choice);
    if (changed.length) {
      let overrides = build.satelliteOverrides;
      for (const row of changed)
        overrides = withSatelliteSelection(overrides, row.id, action.choice);
      edit.builds.push({ ...build, satelliteOverrides: overrides });
    }
  } else {
    const track = action.scope === 'track';
    changed = selected.filter(
      (row) => (track ? isSatelliteTracked(row) : row.enabled) !== action.enabled,
    );
    edit.rows = changed.map((row) =>
      withSatelliteDefaults(row, track ? { tracked: action.enabled } : { enabled: action.enabled }),
    );
  }
  const updates = new Map(edit.rows.map((row) => [row.id, row]));
  const rows = before.rows
    .filter((row) => !edit.remove.includes(row.id))
    .map((row) => updates.get(row.id) ?? row);
  return { edit, rows, selected, changed, action };
}
