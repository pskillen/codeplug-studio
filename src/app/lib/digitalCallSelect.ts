import type { EntityRef } from '@core/models/library.ts';

export function digitalCallValue(ref: EntityRef | null | undefined): string {
  if (ref?.kind === 'digitalContact') return ref.id;
  if (ref?.kind === 'talkGroup') return `tg:${ref.id}`;
  return '';
}
export function digitalCallFromSelectValue(value: string | null): EntityRef | null {
  if (!value) return null;
  return value.startsWith('tg:')
    ? { kind: 'talkGroup', id: value.slice(3) }
    : { kind: 'digitalContact', id: value };
}
