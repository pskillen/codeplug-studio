import type { DMRTimeSlot } from '@core/models/libraryTypes.ts';
import type { Library, RxGroupList } from '@core/models/library.ts';
import type { ResolvedBrandMeisterTalkGroup } from './brandmeisterTalkGroups.ts';

export type RxGroupListMemberChange = 'added' | 'removed' | 'slot_changed' | 'unchanged';

export interface RxGroupListMemberSnapshot {
  digitalId: number;
  name: string;
  slot: DMRTimeSlot | null;
}

export interface RxGroupListDiffRow {
  digitalId: number;
  name: string;
  localSlot: DMRTimeSlot | null | undefined;
  remoteSlot: DMRTimeSlot | null | undefined;
  change: RxGroupListMemberChange;
}

function localMemberSnapshots(
  list: RxGroupList | null,
  library: Library,
): RxGroupListMemberSnapshot[] {
  if (!list) return [];
  const talkGroupsById = new Map(library.talkGroups.map((tg) => [tg.id, tg]));
  const snapshots: RxGroupListMemberSnapshot[] = [];
  for (const member of list.members) {
    if (member.ref.kind !== 'talkGroup') continue;
    const tg = talkGroupsById.get(member.ref.id);
    if (!tg) continue;
    snapshots.push({
      digitalId: tg.digitalId,
      name: tg.name,
      slot: member.timeSlotOverride ?? null,
    });
  }
  return snapshots;
}

/**
 * Compare a local RX group list against BrandMeister static talk groups.
 * Match exact ID and slot pairs before pairing remaining slots for the same ID.
 */
export function diffRxGroupListMembers(
  localList: RxGroupList | null,
  remoteMembers: ResolvedBrandMeisterTalkGroup[],
  library: Library,
): RxGroupListDiffRow[] {
  const localByDigitalId = new Map<number, RxGroupListMemberSnapshot[]>();
  for (const local of localMemberSnapshots(localList, library)) {
    const candidates = localByDigitalId.get(local.digitalId);
    if (candidates) candidates.push(local);
    else localByDigitalId.set(local.digitalId, [local]);
  }

  // Reserve exact matches across both slots before consuming any slot changes.
  const exactMatches = remoteMembers.map((remote) => {
    const candidates = localByDigitalId.get(remote.digitalId);
    if (!candidates) return undefined;
    const index = candidates.findIndex((local) => local.slot === remote.slot);
    return index === -1 ? undefined : candidates.splice(index, 1)[0];
  });

  const rows = remoteMembers.map((remote, index): RxGroupListDiffRow => {
    const exact = exactMatches[index];
    const local = exact ?? localByDigitalId.get(remote.digitalId)?.shift();
    return {
      digitalId: remote.digitalId,
      name: remote.name,
      localSlot: local?.slot,
      remoteSlot: remote.slot,
      change: exact ? 'unchanged' : local ? 'slot_changed' : 'added',
    };
  });

  for (const remaining of localByDigitalId.values()) {
    for (const local of remaining) {
      rows.push({
        digitalId: local.digitalId,
        name: local.name,
        localSlot: local.slot,
        remoteSlot: undefined,
        change: 'removed',
      });
    }
  }

  return rows;
}

export function rxGroupListDiffHasChanges(rows: RxGroupListDiffRow[]): boolean {
  return rows.some((row) => row.change !== 'unchanged');
}

export function rxGroupListsEquivalent(
  localList: RxGroupList | null,
  remoteMembers: ResolvedBrandMeisterTalkGroup[],
  library: Library,
): boolean {
  const rows = diffRxGroupListMembers(localList, remoteMembers, library);
  return !rxGroupListDiffHasChanges(rows);
}
