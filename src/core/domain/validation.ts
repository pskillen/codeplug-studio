import { P25_UNIT_ID_MAX } from './digitalContactModes.ts';
import { entityModes } from './digitalContactModes.ts';
import {
  CHANNEL_POWER_ABOVE_HIGH,
  type Channel,
  type EntityRef,
  type Library,
  type RxGroupList,
  type ZoneMemberEntry,
} from '../models/library.ts';
import type { DigitalChannelMode } from '../models/libraryTypes.ts';
import { normalizeZoneMemberEntry } from './zoneMembers.ts';
import { zoneMembershipHasCycle } from './zoneHierarchy.ts';

export function isValidChannelPower(power: Channel['power']): boolean {
  return (
    power === null ||
    (Number.isFinite(power) && power >= 0 && power <= 100) ||
    power === CHANNEL_POWER_ABOVE_HIGH
  );
}

export function assertNonEmptyName(name: string, field: string): void {
  if (!name.trim()) {
    throw new Error(`${field} must not be empty`);
  }
}

export function libraryEntityIds(library: Library): {
  channelIds: Set<string>;
  talkGroupIds: Set<string>;
  digitalContactIds: Set<string>;
  analogContactIds: Set<string>;
  rxGroupListIds: Set<string>;
  scanListIds: Set<string>;
  zoneIds: Set<string>;
  aprsConfigurationIds: Set<string>;
} {
  return {
    channelIds: new Set(library.channels.map((c) => c.id)),
    talkGroupIds: new Set(library.talkGroups.map((t) => t.id)),
    digitalContactIds: new Set(library.digitalContacts.map((c) => c.id)),
    analogContactIds: new Set(library.analogContacts.map((c) => c.id)),
    rxGroupListIds: new Set(library.rxGroupLists.map((r) => r.id)),
    scanListIds: new Set(library.scanLists.map((s) => s.id)),
    zoneIds: new Set(library.zones.map((z) => z.id)),
    aprsConfigurationIds: new Set(library.aprsConfiguration ? [library.aprsConfiguration.id] : []),
  };
}

export function validateEntityRef(ref: EntityRef, library: Library): void {
  const ids = libraryEntityIds(library);
  if (ref.kind === 'channel' && !ids.channelIds.has(ref.id)) {
    throw new Error(`Channel ref not found in library: ${ref.id}`);
  }
  if (ref.kind === 'talkGroup' && !ids.talkGroupIds.has(ref.id)) {
    throw new Error(`Talk group ref not found in library: ${ref.id}`);
  }
  if (ref.kind === 'digitalContact' && !ids.digitalContactIds.has(ref.id)) {
    throw new Error(`Digital contact ref not found in library: ${ref.id}`);
  }
  if (ref.kind === 'analogContact' && !ids.analogContactIds.has(ref.id)) {
    throw new Error(`Analog contact ref not found in library: ${ref.id}`);
  }
}

export function validateRxGroupListId(rxGroupListId: string, library: Library): void {
  const ids = libraryEntityIds(library);
  if (!ids.rxGroupListIds.has(rxGroupListId)) {
    throw new Error(`RX group list not found in library: ${rxGroupListId}`);
  }
}

export function validateScanListMembers(memberChannelIds: string[], library: Library): void {
  const ids = libraryEntityIds(library);
  for (const channelId of memberChannelIds) {
    if (!ids.channelIds.has(channelId)) {
      throw new Error(`Scan list member channel not found in library: ${channelId}`);
    }
  }
}

export function validateScanListId(scanListId: string, library: Library): void {
  const ids = libraryEntityIds(library);
  if (!ids.scanListIds.has(scanListId)) {
    throw new Error(`Scan list not found in library: ${scanListId}`);
  }
}

export function validateZoneMembership(
  zoneId: string,
  members: ZoneMemberEntry[],
  library: Library,
): void {
  const ids = libraryEntityIds(library);
  if (!ids.zoneIds.has(zoneId)) {
    throw new Error(`Zone not found in library: ${zoneId}`);
  }

  const normalized = members.map((member) => normalizeZoneMemberEntry(member));

  for (const member of normalized) {
    if (member.kind === 'channel') {
      if (!ids.channelIds.has(member.channelId)) {
        throw new Error(`Zone member channel not found in library: ${member.channelId}`);
      }
      continue;
    }
    if (member.zoneId === zoneId) {
      throw new Error('Zone cannot include itself as a member');
    }
    if (!ids.zoneIds.has(member.zoneId)) {
      throw new Error(`Zone member zone not found in library: ${member.zoneId}`);
    }
  }

  if (zoneMembershipHasCycle(zoneId, normalized, library.zones)) {
    throw new Error('Zone membership would create a cycle');
  }
}

export function validateZoneMembers(
  zoneId: string,
  members: ZoneMemberEntry[],
  library: Library,
): void {
  validateZoneMembership(zoneId, members, library);
}

/** @deprecated Use validateZoneMembers — accepts legacy EntityRef[] during migration. */
export function validateZoneMemberRefs(
  zoneId: string,
  members: EntityRef[],
  library: Library,
): void {
  const ids = libraryEntityIds(library);
  if (!ids.zoneIds.has(zoneId)) {
    throw new Error(`Zone not found in library: ${zoneId}`);
  }
  for (const ref of members) {
    if (ref.kind !== 'channel') {
      throw new Error(`Zone members must be channel refs; got ${ref.kind}`);
    }
    validateEntityRef(ref, library);
  }
}

export const P25_TALK_GROUP_MIN = 1;
export const P25_TALK_GROUP_MAX = 65535;
export const P25_ALL_CALL_TALK_GROUP = 65535;
export const P25_DEFAULT_TALK_GROUP = 1;

/** NXDN common air interface unit and group ID range. */
export const NXDN_ID_MIN = 1;
export const NXDN_ID_MAX = 65519;
/** NXDN all-call group ID: valid for a talk group only, never a contact or unit ID. */
export const NXDN_ALL_CALL_ID = 65535;

/**
 * Library-level check for a talk group or contact ID in a given mode.
 * NXDN and P25 have ranges; other modes return `null`. `kind` defaults to the strict
 * contact/unit range; a `talkGroup` may also be the all-call ID 65535.
 */
export function validateDigitalIdForMode(
  mode: DigitalChannelMode,
  id: number,
  kind: 'talkGroup' | 'contact' = 'contact',
): string | null {
  if (mode === 'p25') {
    const max = kind === 'talkGroup' ? P25_TALK_GROUP_MAX : P25_UNIT_ID_MAX;
    if (Number.isInteger(id) && id >= 1 && id <= max) return null;
    return kind === 'talkGroup' ? 'P25 talk group IDs are 1–65535' : 'P25 IDs are 1–16777214';
  }
  if (mode !== 'nxdn') return null;
  const inRange = Number.isInteger(id) && id >= NXDN_ID_MIN && id <= NXDN_ID_MAX;
  if (kind === 'talkGroup') {
    if (inRange || id === NXDN_ALL_CALL_ID) return null;
    return `NXDN talk group IDs are ${NXDN_ID_MIN}–${NXDN_ID_MAX}, or ${NXDN_ALL_CALL_ID} for all-call`;
  }
  return inRange ? null : `NXDN IDs are ${NXDN_ID_MIN}–${NXDN_ID_MAX}`;
}

function rxGroupListMemberModes(list: RxGroupList, library: Library): DigitalChannelMode[][] {
  const perMember: DigitalChannelMode[][] = [];
  for (const member of list.members) {
    const entity =
      member.ref.kind === 'talkGroup'
        ? library.talkGroups.find((t) => t.id === member.ref.id)
        : member.ref.kind === 'digitalContact'
          ? library.digitalContacts.find((c) => c.id === member.ref.id)
          : undefined;
    if (entity) perMember.push([...entityModes(entity)]);
  }
  return perMember;
}

/** Every mode any talk group or contact in an RX group list has (dangling members skipped). */
export function rxGroupListModes(list: RxGroupList, library: Library): Set<DigitalChannelMode> {
  return new Set(rxGroupListMemberModes(list, library).flat());
}

/**
 * The modes every member of an RX group list has: the modes whose channels can use the whole
 * list. A contact with several modes counts for each. `null` for a list with no resolvable
 * members (any mode may use it); an empty set means the list mixes modes.
 */
export function rxGroupListCommonModes(
  list: RxGroupList,
  library: Library,
): Set<DigitalChannelMode> | null {
  const perMember = rxGroupListMemberModes(list, library);
  if (perMember.length === 0) return null;
  return new Set(perMember[0].filter((mode) => perMember.every((modes) => modes.includes(mode))));
}
