import { describe, expect, it } from 'vitest';
import { emptyLibrary, newTalkGroup, newDigitalContact } from '@core/domain/factories.ts';
import { formatNac, parseNac, p25CallOptions } from './p25ProfileFields.ts';
import { digitalCallFromSelectValue, digitalCallValue } from './digitalCallSelect.ts';
describe('P25 field helpers', () => {
  it('parseNac accepts 293, 0x293, $293, fff, and spaces', () => {
    expect(['293', '0x293', '$293', 'fff', ' 2a3 '].map(parseNac)).toEqual([
      0x293, 0x293, 0x293, 0xfff, 0x2a3,
    ]);
  });
  it('parseNac refuses 1000, 0x, xyz', () => {
    expect(['1000', '0x', 'xyz'].map(parseNac)).toEqual(['invalid', 'invalid', 'invalid']);
  });
  it('parseNac empty is null', () => expect(parseNac(' ')).toBeNull());
  it('formatNac pads to 3', () => expect(formatNac(10)).toBe('00A'));
  it('p25CallOptions lists only P25 rows and marks talk group 1', () => {
    const l = emptyLibrary();
    l.talkGroups.push(newTalkGroup('p', 'Default', 1, 'p25'), newTalkGroup('p', 'Other', 2, 'dmr'));
    l.digitalContacts.push(newDigitalContact('p', 'P25 contact', 3, 'p25'));
    expect(p25CallOptions(l).map((x) => x.label)).toEqual([
      'None',
      'Default (group, default talk group)',
      'P25 contact',
    ]);
  });
  it('digitalCallValue round-trips a talk group and a contact', () => {
    for (const ref of [
      { kind: 'talkGroup' as const, id: 'a' },
      { kind: 'digitalContact' as const, id: 'b' },
    ])
      expect(digitalCallFromSelectValue(digitalCallValue(ref))).toEqual(ref);
  });
});
