import { exportWarningIdentity, type ExportWarning } from './exportWarning.ts';

/** Return warnings with duplicates removed (by structural identity, not message text), preserving first-seen order. */
export function dedupeWarnings(warnings: ExportWarning[]): ExportWarning[] {
  const seen = new Set<string>();
  const result: ExportWarning[] = [];
  for (const warning of warnings) {
    const key = exportWarningIdentity(warning);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(warning);
  }
  return result;
}

/** Two passes can name the same output. Match one for one, retaining repeated projections
 * within a pass, unknown identities and any disagreement about severity or final value. */
export function reconcileNameWarnings(projection: ExportWarning[], image: ExportWarning[]) {
  const available = new Map<string, number>();
  for (const warning of projection) {
    if (warning.kind !== 'wire_name' || !warning.entityId) continue;
    const key = exportWarningIdentity(warning);
    available.set(key, (available.get(key) ?? 0) + 1);
  }
  return [
    ...projection,
    ...image.filter((warning) => {
      if (warning.kind !== 'wire_name' || !warning.entityId) return true;
      const key = exportWarningIdentity(warning);
      const left = available.get(key);
      if (!left) return true;
      available.set(key, left - 1);
      return false;
    }),
  ];
}
