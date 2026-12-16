import { describe, expect, it } from 'vitest';
import { emptyLibrary, newRxGroupList, newTalkGroup } from '@core/domain/factories.ts';
import {
  diffRxGroupListMembers,
  rxGroupListDiffHasChanges,
  rxGroupListsEquivalent,
} from './rxGroupListDiff.ts';
import type { ResolvedBrandMeisterTalkGroup } from './brandmeisterTalkGroups.ts';

const remote: ResolvedBrandMeisterTalkGroup[] = [
  { digitalId: 23559, name: 'Scotland West', slot: 1 },
  { digitalId: 2355, name: 'Scotland', slot: 2 },
];

describe('diffRxGroupListMembers', () => {
  it('detects added members when local list is null', () => {
    const rows = diffRxGroupListMembers(null, remote, emptyLibrary());
    expect(rows.every((r) => r.change === 'added')).toBe(true);
    expect(rxGroupListDiffHasChanges(rows)).toBe(true);
  });

  it('reports a slot change and removal after matching reordered entries on both slots', () => {
    const library = emptyLibrary();
    const tg1 = newTalkGroup('p', 'Scotland West', 23559);
    const tg2 = newTalkGroup('p', 'Scotland', 2355);
    const tg3 = newTalkGroup('p', 'Local', 9);
    library.talkGroups.push(tg1, tg2, tg3);
    const list = {
      ...newRxGroupList('p', 'GB7AC — BrandMeister'),
      members: [
        { ref: { kind: 'talkGroup' as const, id: tg1.id }, timeSlotOverride: 1 as const },
        { ref: { kind: 'talkGroup' as const, id: tg3.id }, timeSlotOverride: 1 as const },
        { ref: { kind: 'talkGroup' as const, id: tg2.id }, timeSlotOverride: 1 as const },
        { ref: { kind: 'talkGroup' as const, id: tg1.id }, timeSlotOverride: 2 as const },
      ],
    };

    const rows = diffRxGroupListMembers(list, [{ ...remote[0]!, slot: 2 }, ...remote], library);
    expect(rxGroupListDiffHasChanges(rows)).toBe(true);
    expect(rows.filter((r) => r.change !== 'unchanged')).toEqual([
      { digitalId: 2355, name: 'Scotland', localSlot: 1, remoteSlot: 2, change: 'slot_changed' },
      { digitalId: 9, name: 'Local', localSlot: 1, remoteSlot: undefined, change: 'removed' },
    ]);
  });

  it('ignores order and display names and reports only a real addition', () => {
    const library = emptyLibrary();
    const tg1 = newTalkGroup('p', 'Scotland West', 23559);
    const tg2 = newTalkGroup('p', 'Scotland', 2355);
    const tg3 = newTalkGroup('p', 'Scotland Multi', 23551);
    library.talkGroups.push(tg1, tg2, tg3);
    const list = {
      ...newRxGroupList('p', 'GB7AC — BrandMeister'),
      members: [
        { ref: { kind: 'talkGroup' as const, id: tg3.id }, timeSlotOverride: 2 as const },
        { ref: { kind: 'talkGroup' as const, id: tg2.id }, timeSlotOverride: 2 as const },
        { ref: { kind: 'talkGroup' as const, id: tg1.id }, timeSlotOverride: 1 as const },
      ],
    };
    const reordered: ResolvedBrandMeisterTalkGroup[] = [
      remote[1]!,
      { digitalId: 23551, name: 'TG 23551', slot: 2 },
      remote[0]!,
    ];
    const added: ResolvedBrandMeisterTalkGroup = { digitalId: 23522, name: 'TG 23522', slot: 1 };

    const rows = diffRxGroupListMembers(list, [added, ...reordered], library);
    expect(rows.filter((r) => r.change !== 'unchanged')).toEqual([
      { digitalId: 23522, name: 'TG 23522', localSlot: undefined, remoteSlot: 1, change: 'added' },
    ]);
    expect(rxGroupListsEquivalent(list, reordered, library)).toBe(true);
  });
});
