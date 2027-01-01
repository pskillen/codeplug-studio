/**
 * Fitting a build's contacts into the contact table a radio already has.
 *
 * OpenGD77 and RadioFoundry radios share one table of 1,024 contacts for talk groups, private
 * contacts and contacts of other kinds. Channels, RX lists and the two VFOs name a contact by its
 * slot number, so nothing may move without everything that names it moving too. When a Write leaves
 * the library's contacts out, the radio's own contacts stay where they are and the build is placed
 * around them (`planCodeplugContacts`). When a Write sends contacts alone, no slot moves at all
 * (`mergeLibraryContacts`).
 *
 * Everything here is pure and works on the stored bytes. See
 * docs/reference/radios/radiofoundry/cable-write.md.
 */

import {
  CHANNEL_RECORD_SIZE,
  CONTACT_BASE,
  CONTACT_RECORD_SIZE,
  RX_LIST_BASE,
  RX_LIST_LENGTH,
  RX_LIST_LENGTH_SIZE,
  RX_LIST_RECORD_SIZE,
  VFO_A,
  VFO_B,
  channelSlotAddress,
} from './layout.ts';
import { skipContacts, type ContactListOutcome } from '@core/domain/contactListOutcome.ts';
import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';

const CONTACTS = RADIOFOUNDRY_LIMITS.CONTACTS_MAX;
const RX_LISTS = RADIOFOUNDRY_LIMITS.RX_GROUPS_MAX;
const RX_MEMBERS = RADIOFOUNDRY_LIMITS.RX_GROUP_MEMBERS_MAX;

const NAME_BYTES = 16;
const ID_AT = 0x10;
const TYPE_AT = 0x14;
const TIMESLOT_AT = 0x17;
const TALK_GROUP = 0;
const PRIVATE = 1;
const ALL_CALL = 2;
/** Channel records: the RX list (one byte) and the contact called (two bytes), 1-based, 0 for none. */
const CHANNEL_RX_LIST_AT = 0x2b;
const CHANNEL_CONTACT_AT = 0x2e;

/** The three stored tables that name each other by slot. */
export interface ContactTables {
  /** 1,024 contact records. */
  contacts: Uint8Array;
  /** One byte per RX list: 0 unused, otherwise its member count plus one. */
  rxLengths: Uint8Array;
  /** 76 RX list records: a name, then 32 contact slots. */
  rxLists: Uint8Array;
}

/** The build cannot be written beside what the radio must keep. Nothing may be sent. */
export class ContactTableRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContactTableRefusal';
  }
}

export const NO_CONTACT_SLOTS_MESSAGE =
  "This codeplug needs more contact slots than the radio has free. Studio kept the contacts the radio's VFOs use. Nothing was sent.";
export const NO_RX_LIST_SLOTS_MESSAGE =
  "This codeplug needs every RX list slot, and a VFO on the radio uses a list that isn't in it. Nothing was sent.";

const contactRecord = (table: Uint8Array, slot: number) =>
  table.subarray((slot - 1) * CONTACT_RECORD_SIZE, slot * CONTACT_RECORD_SIZE);
const rxRecord = (table: Uint8Array, slot: number) =>
  table.subarray((slot - 1) * RX_LIST_RECORD_SIZE, slot * RX_LIST_RECORD_SIZE);
const isEmpty = (record: Uint8Array) => record[0] === 0xff;
const u16 = (bytes: Uint8Array, at: number) => bytes[at]! | (bytes[at + 1]! << 8);
const setU16 = (bytes: Uint8Array, at: number, value: number) => {
  bytes[at] = value & 0xff;
  bytes[at + 1] = value >> 8;
};
const isGroupCall = (record: Uint8Array) =>
  record[TYPE_AT] === TALK_GROUP || record[TYPE_AT] === ALL_CALL;

function digitalId(record: Uint8Array): number {
  let digits = '';
  for (let i = 0; i < 4; i += 1) digits += record[ID_AT + i]!.toString(16).padStart(2, '0');
  return Number.parseInt(digits, 10) || 0;
}

/** What a contact dials: call type, number and forced timeslot. Two records with one key are one call. */
function callKey(record: Uint8Array): string {
  const type = record[TYPE_AT]!;
  // A contact of another kind keeps its address around the type byte, so compare all of it.
  if (type > ALL_CALL) return [...record.subarray(ID_AT, CONTACT_RECORD_SIZE)].join(',');
  const timeslot = record[TIMESLOT_AT]!;
  const forced = (timeslot & 1) === 1 ? 0 : ((timeslot >> 1) & 1) + 1;
  return `${type}:${[...record.subarray(ID_AT, TYPE_AT)].join('.')}:${forced}`;
}

/** A private contact is its number: one with a forced timeslot is still that person. */
function personKey(record: Uint8Array): string {
  return record[TYPE_AT] === PRIVATE ? `id:${digitalId(record)}` : callKey(record);
}

function nameKey(record: Uint8Array): string {
  let name = '';
  for (let i = 0; i < NAME_BYTES; i += 1) {
    const c = record[i]!;
    if (c === 0xff || c === 0) break;
    name += String.fromCharCode(c);
  }
  return name.trimEnd();
}

const hasRxList = (tables: ContactTables, list: number) =>
  tables.rxLengths[list - 1] !== 0 && tables.rxLengths[list - 1] !== 0xff;

/** The contact slots stored for an RX list, up to its count. 0 is an entry nobody is behind. */
function rxMembers(tables: ContactTables, list: number): number[] {
  if (!hasRxList(tables, list)) return [];
  const record = rxRecord(tables.rxLists, list);
  const count = Math.min(tables.rxLengths[list - 1]! - 1, RX_MEMBERS);
  return Array.from({ length: count }, (_, m) => u16(record, NAME_BYTES + m * 2));
}

function addTo(slots: Map<string, number[]>, key: string, slot: number): void {
  const there = slots.get(key);
  if (there) there.push(slot);
  else slots.set(key, [slot]);
}

const inTable = (slot: number, size: number) => slot >= 1 && slot <= size;

export interface CodeplugContactPlan {
  tables: ContactTables;
  /** Build slot to radio slot, for every contact and RX list a channel can name. */
  contactSlots: ReadonlyMap<number, number>;
  rxListSlots: ReadonlyMap<number, number>;
  outcome: ContactListOutcome;
}

/**
 * Place the build's talk groups, the contacts its channels and RX lists call, and its RX lists in
 * the radio's tables. The radio keeps its own private contacts, contacts of kinds Studio doesn't
 * know, and whatever its VFOs name; talk groups the build doesn't have make room.
 *
 * `build` holds the tables as a Write with the library's contacts would send them. `channels` are
 * the build's channel records.
 */
export function planCodeplugContacts(input: {
  radio: ContactTables;
  build: ContactTables;
  channels: readonly Uint8Array[];
  /** The radio's VFO A and B, stored as channel records. */
  vfos: readonly Uint8Array[];
  /** Every contact of the library, as records: only their names are compared, for the outcome. */
  library?: readonly Uint8Array[];
}): CodeplugContactPlan {
  const { radio, build, channels, vfos, library = [] } = input;
  const contacts = radio.contacts.slice();
  /** Slots that keep what they hold, an empty one included. */
  const pinned = new Set<number>();
  for (const vfo of vfos) {
    const slot = u16(vfo, CHANNEL_CONTACT_AT);
    if (inTable(slot, CONTACTS)) pinned.add(slot);
  }

  const rxListSlots = new Map<number, number>();
  const keptLists = placeRxLists(radio, build, channels, vfos, rxListSlots);
  for (const list of keptLists) {
    for (const slot of rxMembers(radio, list)) if (inTable(slot, CONTACTS)) pinned.add(slot);
  }

  const used = new Set<number>();
  for (const channel of channels) used.add(u16(channel, CHANNEL_CONTACT_AT));
  for (let list = 1; list <= RX_LISTS; list += 1) {
    for (const slot of rxMembers(build, list)) used.add(slot);
  }
  used.delete(0);

  // The radio's contacts by what they call, lowest slot first.
  const onRadio = new Map<string, number[]>();
  const empty: number[] = [];
  for (let slot = 1; slot <= CONTACTS; slot += 1) {
    const record = contactRecord(radio.contacts, slot);
    if (isEmpty(record)) {
      if (!pinned.has(slot)) empty.push(slot);
      continue;
    }
    const key = callKey(record);
    addTo(onRadio, key, slot);
  }

  const contactSlots = new Map<number, number>();
  const taken = new Set<number>();
  const groupsToPlace: number[] = [];
  const othersToPlace: number[] = [];
  for (let slot = 1; slot <= CONTACTS; slot += 1) {
    const record = contactRecord(build.contacts, slot);
    if (isEmpty(record)) continue;
    const matches = onRadio.get(callKey(record)) ?? [];
    if (isGroupCall(record)) {
      // Two talk groups with one number keep a slot each, as they have in the build.
      const match = matches.find((candidate) => !taken.has(candidate));
      if (match == null) {
        groupsToPlace.push(slot);
        continue;
      }
      taken.add(match);
      contactSlots.set(slot, match);
      contacts.set(record, (match - 1) * CONTACT_RECORD_SIZE);
    } else if (used.has(slot)) {
      // The radio's own record stays, name and all: the user didn't ask to change contacts.
      if (matches.length === 0) {
        othersToPlace.push(slot);
        continue;
      }
      taken.add(matches[0]!);
      contactSlots.set(slot, matches[0]!);
    }
  }

  const freed: number[] = [];
  const evictable: number[] = [];
  for (let slot = 1; slot <= CONTACTS; slot += 1) {
    const record = contactRecord(radio.contacts, slot);
    if (isEmpty(record) || pinned.has(slot) || taken.has(slot)) continue;
    if (isGroupCall(record)) {
      contacts.fill(0xff, (slot - 1) * CONTACT_RECORD_SIZE, slot * CONTACT_RECORD_SIZE);
      freed.push(slot);
    } else if (record[TYPE_AT] === PRIVATE) {
      evictable.unshift(slot);
    }
  }

  const room = [...empty, ...freed];
  const removed: number[] = [];
  const removedSlots = new Set<number>();
  for (const slot of [...groupsToPlace, ...othersToPlace]) {
    let target = room.shift();
    if (target == null) {
      target = evictable.shift();
      if (target == null) throw new ContactTableRefusal(NO_CONTACT_SLOTS_MESSAGE);
      removed.push(digitalId(contactRecord(radio.contacts, target)));
      removedSlots.add(target);
    }
    contactSlots.set(slot, target);
    contacts.set(contactRecord(build.contacts, slot), (target - 1) * CONTACT_RECORD_SIZE);
  }

  const tables = writeRxLists(radio, build, keptLists, rxListSlots, contactSlots, contacts);
  const libraryNames = new Map<string, string>();
  for (const record of library) {
    if (isEmpty(record) || isGroupCall(record)) continue;
    const key = personKey(record);
    // The first of two contacts with one ID is the one a merge would name.
    if (!libraryNames.has(key)) libraryNames.set(key, nameKey(record));
  }
  let kept = 0;
  let keptOtherNames = 0;
  for (let slot = 1; slot <= CONTACTS; slot += 1) {
    const record = contactRecord(radio.contacts, slot);
    if (isEmpty(record) || isGroupCall(record) || removedSlots.has(slot)) continue;
    kept += 1;
    const name = libraryNames.get(personKey(record));
    if (name != null && name !== nameKey(record)) keptOtherNames += 1;
  }
  const groupSlots = [...contactSlots]
    .filter(([slot]) => isGroupCall(contactRecord(build.contacts, slot)))
    .sort(([a], [b]) => a - b)
    .map(([, to]) => to);
  return {
    tables,
    contactSlots,
    rxListSlots,
    outcome: {
      added: 0,
      updated: 0,
      leftOut: [],
      removed,
      kept,
      keptOtherNames,
      reordered: groupSlots.some((slot, i) => i > 0 && slot < groupSlots[i - 1]!),
    },
  };
}

/**
 * Give every list of the build a slot. A list a VFO uses keeps its slot: the build's list of that
 * name goes there, otherwise the radio's stays. Returns the slots whose radio list stays.
 */
function placeRxLists(
  radio: ContactTables,
  build: ContactTables,
  channels: readonly Uint8Array[],
  vfos: readonly Uint8Array[],
  rxListSlots: Map<number, number>,
): Set<number> {
  const kept = new Set<number>();
  for (const vfo of vfos) {
    const slot = vfo[CHANNEL_RX_LIST_AT]!;
    if (inTable(slot, RX_LISTS)) kept.add(slot);
  }
  const waiting: number[] = [];
  // A channel may name a list with nobody in it, which is stored as unused. It needs a slot too.
  const named = new Set(channels.map((channel) => channel[CHANNEL_RX_LIST_AT]!));
  const buildLists: number[] = [];
  for (let list = 1; list <= RX_LISTS; list += 1) {
    if (hasRxList(build, list) || named.has(list)) buildLists.push(list);
  }
  for (const list of buildLists) {
    const name = nameKey(rxRecord(build.rxLists, list));
    const match = [...kept].find(
      (slot) => hasRxList(radio, slot) && nameKey(rxRecord(radio.rxLists, slot)) === name,
    );
    if (match == null) {
      waiting.push(list);
      continue;
    }
    rxListSlots.set(list, match);
    kept.delete(match);
  }
  const taken = new Set([...kept, ...rxListSlots.values()]);
  let next = 1;
  for (const list of waiting) {
    while (taken.has(next)) next += 1;
    if (next > RX_LISTS) throw new ContactTableRefusal(NO_RX_LIST_SLOTS_MESSAGE);
    rxListSlots.set(list, next);
    next += 1;
  }
  return kept;
}

function writeRxLists(
  radio: ContactTables,
  build: ContactTables,
  kept: ReadonlySet<number>,
  rxListSlots: ReadonlyMap<number, number>,
  contactSlots: ReadonlyMap<number, number>,
  contacts: Uint8Array,
): ContactTables {
  const rxLengths = build.rxLengths.slice();
  rxLengths.fill(0, 0, RX_LISTS);
  // An unused record is never read; the radio's bytes stay there.
  const rxLists = radio.rxLists.slice();
  for (const slot of kept) rxLengths[slot - 1] = radio.rxLengths[slot - 1]!;
  for (const [from, to] of rxListSlots) {
    const record = rxRecord(build.rxLists, from).slice();
    rxMembers(build, from).forEach((slot, m) => {
      setU16(record, NAME_BYTES + m * 2, mapped(contactSlots, slot));
    });
    rxLists.set(record, (to - 1) * RX_LIST_RECORD_SIZE);
    rxLengths[to - 1] = build.rxLengths[from - 1]!;
  }
  return { contacts, rxLengths, rxLists };
}

/** 0 is "none". A slot with no new place would dial someone else, so it stops the Write. */
function mapped(slots: ReadonlyMap<number, number>, slot: number): number {
  if (slot === 0) return 0;
  const to = slots.get(slot);
  if (to == null) throw new Error(`Slot ${slot} has no place in the radio's tables.`);
  return to;
}

/** Point a channel record of the build, in place, at the slots its contact and RX list were given. */
export function remapChannelContacts(
  record: Uint8Array,
  plan: Pick<CodeplugContactPlan, 'contactSlots' | 'rxListSlots'>,
): void {
  if (record.length !== CHANNEL_RECORD_SIZE) throw new Error('Not a channel record.');
  setU16(record, CHANNEL_CONTACT_AT, mapped(plan.contactSlots, u16(record, CHANNEL_CONTACT_AT)));
  record[CHANNEL_RX_LIST_AT] = mapped(plan.rxListSlots, record[CHANNEL_RX_LIST_AT]!);
}

/** Reads stored bytes by radio address. */
export type ReadStored = (address: number, length: number) => Uint8Array;

const storedTables = (read: ReadStored): ContactTables => ({
  contacts: read(CONTACT_BASE, CONTACTS * CONTACT_RECORD_SIZE),
  rxLengths: read(RX_LIST_LENGTH, RX_LIST_LENGTH_SIZE),
  rxLists: read(RX_LIST_BASE, RX_LISTS * RX_LIST_RECORD_SIZE),
});

/** Copies of the channel records in use. */
function storedChannels(read: ReadStored): { address: number; record: Uint8Array }[] {
  const channels: { address: number; record: Uint8Array }[] = [];
  for (let number = 1; number <= RADIOFOUNDRY_LIMITS.CHANNEL_MAX; number += 1) {
    const { bitmap, bitIndex, record } = channelSlotAddress(number);
    const inUse = (read(bitmap + (bitIndex >> 3), 1)[0]! >> (bitIndex & 7)) & 1;
    if (inUse)
      channels.push({ address: record, record: read(record, CHANNEL_RECORD_SIZE).slice() });
  }
  return channels;
}

/** The contact slots the radio's channels, RX lists and VFOs name. Some may be empty. */
export function namedContactSlots(radio: ReadStored): Set<number> {
  const named = new Set<number>();
  for (const vfo of [VFO_A, VFO_B]) {
    named.add(u16(radio(vfo, CHANNEL_RECORD_SIZE), CHANNEL_CONTACT_AT));
  }
  for (const { record } of storedChannels(radio)) named.add(u16(record, CHANNEL_CONTACT_AT));
  const tables = storedTables(radio);
  for (let list = 1; list <= RX_LISTS; list += 1) {
    for (const slot of rxMembers(tables, list)) named.add(slot);
  }
  return named;
}

/**
 * {@link planCodeplugContacts} on two whole images: what the radio holds, and the build encoded as
 * a Write with the library's contacts would send it. `library` is every contact it has, as records. Returns the bytes to change in the build's
 * image, RX lists in use only.
 */
export function fitCodeplugContacts(
  radio: ReadStored,
  build: ReadStored,
  library: readonly Uint8Array[],
): { writes: { address: number; bytes: Uint8Array }[]; outcome: ContactListOutcome } {
  const channels = storedChannels(build);
  const plan = planCodeplugContacts({
    radio: storedTables(radio),
    build: storedTables(build),
    channels: channels.map((channel) => channel.record),
    vfos: [radio(VFO_A, CHANNEL_RECORD_SIZE), radio(VFO_B, CHANNEL_RECORD_SIZE)],
    library,
  });
  const writes = [
    { address: CONTACT_BASE, bytes: plan.tables.contacts },
    { address: RX_LIST_LENGTH, bytes: plan.tables.rxLengths },
  ];
  for (let list = 1; list <= RX_LISTS; list += 1) {
    if (plan.tables.rxLengths[list - 1] === 0) continue;
    const address = RX_LIST_BASE + (list - 1) * RX_LIST_RECORD_SIZE;
    writes.push({ address, bytes: rxRecord(plan.tables.rxLists, list) });
  }
  for (const { address, record } of channels) {
    remapChannelContacts(record, plan);
    for (const [at, length] of [
      [CHANNEL_RX_LIST_AT, 1],
      [CHANNEL_CONTACT_AT, 2],
    ] as const) {
      writes.push({ address: address + at, bytes: record.subarray(at, at + length) });
    }
  }
  return { writes, outcome: plan.outcome };
}

/**
 * Add the library's contacts to the radio's table, and give those already there the library's name.
 * No record moves and none is removed. `library` holds contact records in library order. A channel
 * or VFO may still name an empty slot, and would then call whoever is put there, so the slots in
 * `named` are filled last.
 */
export function mergeLibraryContacts(
  radioContacts: Uint8Array,
  library: readonly Uint8Array[],
  named: ReadonlySet<number> = new Set(),
): { contacts: Uint8Array; outcome: ContactListOutcome } {
  const contacts = radioContacts.slice();
  const onRadio = new Map<string, number[]>();
  const empty: number[] = [];
  const emptyButNamed: number[] = [];
  for (let slot = 1; slot <= CONTACTS; slot += 1) {
    const record = contactRecord(contacts, slot);
    if (isEmpty(record)) {
      (named.has(slot) ? emptyButNamed : empty).push(slot);
    } else if (!isGroupCall(record)) {
      const key = personKey(record);
      addTo(onRadio, key, slot);
    }
  }
  const outcome: ContactListOutcome = { added: 0, updated: 0, leftOut: [], removed: [] };
  const seen = new Map<string, string>();
  for (const wanted of library) {
    if (isEmpty(wanted)) continue;
    if (isGroupCall(wanted)) {
      skipContacts(outcome, 'all-call');
      continue;
    }
    const key = personKey(wanted);
    const name = nameKey(wanted);
    const first = seen.get(key);
    if (first != null) {
      // One record serves DMR, NXDN and P25. The radio shows the first one with the number.
      if (first !== name) skipContacts(outcome, 'same-number');
      continue;
    }
    seen.set(key, name);
    const slots = onRadio.get(key);
    if (slots) {
      let changed = false;
      for (const slot of slots) {
        const record = contactRecord(contacts, slot);
        if (nameKey(record) === nameKey(wanted)) continue;
        record.set(wanted.subarray(0, NAME_BYTES));
        changed = true;
      }
      if (changed) outcome.updated += 1;
      continue;
    }
    const slot = empty.shift() ?? emptyButNamed.shift();
    if (slot == null) {
      outcome.leftOut.push(digitalId(wanted));
      continue;
    }
    contactRecord(contacts, slot).set(wanted);
    outcome.added += 1;
  }
  return { contacts, outcome };
}
