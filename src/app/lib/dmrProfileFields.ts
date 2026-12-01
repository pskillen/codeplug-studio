import { contactHasMode } from '@core/domain/digitalContactModes.ts';
import type { EntityRef, Library } from '@core/models/library.ts';

/**
 * Contact select options for a DMR channel: contacts that have DMR (bare id), then DMR talk
 * groups (`tg:` prefix). A contact the channel already names stays listed when it has no DMR
 * mode, marked as such, so a saved pick is never hidden.
 */
export function dmrContactOptions(
  library: Pick<Library, 'digitalContacts' | 'talkGroups'>,
  current: EntityRef | null | undefined,
): Array<{ value: string; label: string }> {
  const isCurrent = (id: string) => current?.kind === 'digitalContact' && current.id === id;
  return [
    { value: '', label: 'None' },
    ...library.digitalContacts
      .filter((c) => contactHasMode(c, 'dmr') || isCurrent(c.id))
      .map((c) => ({
        value: c.id,
        label: contactHasMode(c, 'dmr') ? c.name : `${c.name} (not DMR)`,
      })),
    ...library.talkGroups
      .filter((t) => t.mode === 'dmr')
      .map((t) => ({ value: `tg:${t.id}`, label: `${t.name} (group)` })),
  ];
}
