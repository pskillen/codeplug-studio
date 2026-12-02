import type { Library } from '@core/models/library.ts';
import { contactHasMode } from '@core/domain/digitalContactModes.ts';
import { rxGroupListCommonModes } from '@core/domain/validation.ts';

export const P25_FIELD_LABELS = {
  rxNac: 'RX NAC',
  txNac: 'TX NAC',
  squelch: 'Squelch',
  talkaround: 'Talkaround',
  unitId: 'Unit ID',
  call: 'Call',
  rxGroupList: 'RX group list',
} as const;
export const P25_FIELD_HINTS = {
  rxNac: 'Network access code, 3 hex digits (000–FFF). Any receives every NAC.',
  txNac: 'Same as RX unless set.',
  call: 'The talk group or contact this channel calls. Talk group 1 is the P25 default talk group.',
  talkaround: 'Automatic: direct on a simplex frequency, through a repeater otherwise.',
  squelch: "Selective plays only this channel's talk group, calls to everyone and calls to you.",
} as const;
export function formatNac(n: number): string {
  return n.toString(16).toUpperCase().padStart(3, '0');
}
export function parseNac(text: string): number | null | 'invalid' {
  const value = text.trim();
  if (!value) return null;
  if (!/^(?:0x|\$)?[0-9a-f]{1,3}$/i.test(value)) return 'invalid';
  return parseInt(value.replace(/^(?:0x|\$)/i, ''), 16);
}
export const P25_SQUELCH_OPTIONS = [
  { value: '', label: 'All calls (default)' },
  { value: 'selective', label: 'Selective' },
];
export const P25_TALKAROUND_OPTIONS = [
  { value: '', label: 'Automatic' },
  { value: 'direct', label: 'Direct' },
  { value: 'repeater', label: 'Repeater' },
];
export function p25SquelchFromSelectValue(v: string | null): 'selective' | null {
  return v === 'selective' ? v : null;
}
export function p25TalkaroundFromSelectValue(v: string | null): 'direct' | 'repeater' | null {
  return v === 'direct' || v === 'repeater' ? v : null;
}
export function p25CallOptions(library: Library): Array<{ value: string; label: string }> {
  return [
    { value: '', label: 'None' },
    ...library.talkGroups
      .filter((t) => t.mode === 'p25')
      .map((t) => ({
        value: `tg:${t.id}`,
        label: `${t.name} (group${t.digitalId === 1 ? ', default talk group' : ''})`,
      })),
    ...library.digitalContacts
      .filter((c) => contactHasMode(c, 'p25'))
      .map((c) => ({ value: c.id, label: c.name })),
  ];
}
export function p25RxGroupListOptions(
  library: Library,
  currentListId: string | null | undefined,
): Array<{ value: string; label: string }> {
  const options = [{ value: '', label: 'None' }];
  for (const list of library.rxGroupLists) {
    const common = rxGroupListCommonModes(list, library);
    if (common == null || common.has('p25')) options.push({ value: list.id, label: list.name });
    else if (list.id === currentListId)
      options.push({ value: list.id, label: `${list.name} (mixes modes)` });
  }
  return options;
}
