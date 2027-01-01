/**
 * Adding the library's contacts to the Contacts list an AT-D890UV already has.
 *
 * Talk groups and private contacts share the list, and channels and RX groups name a record by its
 * slot. So no record moves and none is removed: a contact already there gets the library's text, and
 * new ones go after the last used slot. They fill gaps only when there is no room after it, since a
 * channel that still names a deleted contact would call the new one in its slot. The order table is
 * rebuilt from every record the radio then holds; the position table keeps the radio's own list
 * order, with the new ones after it. See docs/reference/radios/anytone/at-d890uv/talkgroup-record.md.
 */

import { AT_D890UV_LIMITS } from '@core/radios/anytone/at-d890uv/limits.ts';
import { skipContacts, type ContactListOutcome } from '@core/domain/contactListOutcome.ts';
import { RadioProtocolError } from '../../kit/errors.ts';
import type { RadioDigitalContactDto } from '../../radioWriteProjection.ts';
import { decodeBcdAsHexU32 } from './bcd.ts';
import { listSetBits, setBitmapBit } from './bitmap.ts';
import { AT_D890_BLOCK_SIZE, AT_D890_LIMITS, D890_MAP } from './constants.ts';
import { AT_D890_ERASE_UNIT_BYTES } from './eraseUnits.ts';
import {
  alignedSpanForAtD890Region,
  getCacheBytes,
  putCacheBytes,
  talkgroupAddress,
  type AtD890DownloadCache,
} from './memory.ts';
import {
  encodeAtD890PrivateContactRecord,
  encodeAtD890TalkgroupOrderEntries,
  encodeAtD890TalkgroupPositions,
  talkgroupOrderKeyFromRecord,
  updateAtD890ContactText,
} from './talkGroupCodec.ts';
import { assertAtD890WritableSpan } from './writableExtents.ts';

const SLOTS = AT_D890UV_LIMITS.TALK_GROUPS_MAX;
const RECORD = AT_D890_LIMITS.TALKGROUP_RECORD_SIZE;
const PRIVATE = 0;
/** The position table, and how much of it is read at a time after the part that should hold it. */
const POSITION_BYTES = SLOTS * 4;
const POSITION_STEP = 0x1000;
const NO_ROW = 0xffffffff;

export interface AtD890ContactListMerge {
  outcome: ContactListOutcome;
  /** Slots that were empty and now hold a contact. */
  addedSlots: number[];
  /** Whole records to store, by slot. */
  records: ReadonlyMap<number, Uint8Array>;
  /** Occupied bitmap, order and position tables. Null when no record was added: they still hold. */
  tables: { set: Uint8Array; order: Uint8Array; position: Uint8Array } | null;
}

/** Bytes of a read that must have happened: a gap would look like an empty list. */
function readBytes(cache: AtD890DownloadCache, address: number, length: number): Uint8Array {
  const span = alignedSpanForAtD890Region(address, length);
  for (let at = span.start; at < span.start + span.length; at += AT_D890_BLOCK_SIZE) {
    if (!cache.blocks.has(at)) {
      throw new RadioProtocolError(
        "Studio has not read all of this radio's contact list. Nothing was sent.",
      );
    }
  }
  return getCacheBytes(cache, address, length);
}

/** Empty slots in the order new contacts take them: after the last used one, then the gaps. */
function* slotsForNewContacts(occupied: readonly number[]): Generator<number> {
  const end = (occupied.at(-1) ?? -1) + 1;
  for (let slot = end; slot < SLOTS; slot += 1) yield slot;
  const used = new Set(occupied);
  for (let slot = 0; slot < end; slot += 1) if (!used.has(slot)) yield slot;
}

/** Occupied Contacts list slots, lowest first. */
export function occupiedAtD890ContactSlots(cache: AtD890DownloadCache): number[] {
  const set = readBytes(cache, D890_MAP.TalkgroupSet, AT_D890_LIMITS.TALKGROUP_SET_BYTES);
  return listSetBits(set, true).filter((slot) => slot < SLOTS);
}

/** Where the Contacts list record that holds `address` starts; null outside the records. */
export function atD890ContactRecordStart(address: number): number | null {
  if (address < D890_MAP.TalkgroupData || address >= D890_MAP.TalkgroupOrder) return null;
  const inBank = (address - D890_MAP.TalkgroupData) % D890_MAP.TalkgroupBankPitch;
  if (inBank >= D890_MAP.TalkgroupBankSize * D890_MAP.TalkgroupStride) return null;
  return address - (inBank % D890_MAP.TalkgroupStride);
}

/** Aligned spans covering `slots`, with neighbours joined, to read them in few passes. */
export function atD890ContactSlotSpans(
  slots: readonly number[],
): { start: number; length: number }[] {
  const spans: { start: number; length: number }[] = [];
  for (const slot of [...slots].sort((a, b) => a - b)) {
    const next = alignedSpanForAtD890Region(talkgroupAddress(slot), RECORD);
    const last = spans.at(-1);
    if (last && next.start <= last.start + last.length) {
      last.length = Math.max(last.length, next.start + next.length - last.start);
    } else {
      spans.push(next);
    }
  }
  return spans;
}

/** The used part of the order table of a list of `count` records, with its end marker. */
export function atD890ContactOrderSpan(count: number): { start: number; length: number } {
  return alignedSpanForAtD890Region(D890_MAP.TalkgroupOrder, Math.min(count + 1, SLOTS) * 8);
}

/** The slots a position table names, up to its first empty entry. */
function positionRows(table: Uint8Array): { rows: number[]; ended: boolean } {
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const rows: number[] = [];
  for (let at = 0; at + 4 <= table.length; at += 4) {
    const slot = view.getUint32(at, true);
    if (slot === NO_ROW) return { rows, ended: true };
    rows.push(slot);
  }
  return { rows, ended: false };
}

/**
 * Read the position table into `cache` up to its first empty entry. A table with rows for deleted
 * records is longer than the list of `count` records it belongs to.
 */
export async function readAtD890ContactPositions(
  cache: AtD890DownloadCache,
  count: number,
  read: (address: number, length: number) => Promise<unknown>,
): Promise<void> {
  const first = alignedSpanForAtD890Region(
    D890_MAP.TalkgroupPosition,
    Math.min(count + 1, SLOTS) * 4,
  ).length;
  for (let from = 0, to = first; from < POSITION_BYTES;) {
    const start = D890_MAP.TalkgroupPosition + from;
    await read(start, to - from);
    if (positionRows(getCacheBytes(cache, start, to - from)).ended) return;
    from = to;
    to = Math.min(to + POSITION_STEP, POSITION_BYTES);
  }
}

/** The rows of the position table in `cache`, which must hold it up to its first empty entry. */
function cachedPositionRows(cache: AtD890DownloadCache): number[] {
  const all: number[] = [];
  for (let at = 0; at < POSITION_BYTES; at += AT_D890_BLOCK_SIZE) {
    const block = readBytes(cache, D890_MAP.TalkgroupPosition + at, AT_D890_BLOCK_SIZE);
    const { rows, ended } = positionRows(block);
    all.push(...rows);
    if (ended) break;
  }
  return all;
}

/**
 * The order to list `used` slots (lowest first) in: that of `rows`, without rows that repeat or name
 * an empty slot, which the radio would show as deleted or blank contacts. Used slots `rows` doesn't
 * name follow, so a table that names none of them gives the slots in order.
 */
function listOrder(used: readonly number[], rows: readonly number[]): number[] {
  const left = new Set(used);
  return [...rows.filter((slot) => left.delete(slot)), ...left];
}

/** Order and position tables, at full length, for the records in `list` (by slot), shown as `rows`. */
function tablesFor(list: ReadonlyMap<number, Uint8Array>, rows: readonly number[]) {
  const slots = [...list.keys()].sort((a, b) => a - b);
  const order = new Uint8Array(D890_MAP.TalkgroupOrderLength).fill(0xff);
  order.set(
    encodeAtD890TalkgroupOrderEntries(
      slots
        .map((slotId) => ({ key: talkgroupOrderKeyFromRecord(list.get(slotId)!), slotId }))
        // The codeplug encode gives ID 0 no entry either.
        .filter((entry) => entry.key > 1),
    ),
  );
  return { order, position: encodeAtD890TalkgroupPositions(rows) };
}

/**
 * The order and position tables that belong to the Contacts list `read` gives: what Restore writes
 * and its check expects, since an older backup holds no table or only the start of one. The list is
 * shown in the order of `position`, a position table; null gives the slots in order. No call of
 * `read` crosses an erase unit.
 */
export async function atD890ContactListTables(
  read: (address: number, length: number) => Promise<Uint8Array>,
  position: Uint8Array | null,
): Promise<{ address: number; bytes: Uint8Array }[]> {
  const cache: AtD890DownloadCache = { blocks: new Map() };
  const load = async (start: number, length: number) => {
    for (let at = start; at < start + length;) {
      const unitEnd = (Math.floor(at / AT_D890_ERASE_UNIT_BYTES) + 1) * AT_D890_ERASE_UNIT_BYTES;
      const end = Math.min(start + length, unitEnd);
      putCacheBytes(cache, at, await read(at, end - at));
      at = end;
    }
  };
  const set = alignedSpanForAtD890Region(D890_MAP.TalkgroupSet, AT_D890_LIMITS.TALKGROUP_SET_BYTES);
  await load(set.start, set.length);
  const occupied = occupiedAtD890ContactSlots(cache);
  for (const { start, length } of atD890ContactSlotSpans(occupied)) await load(start, length);
  const tables = tablesFor(
    new Map(occupied.map((slot) => [slot, readBytes(cache, talkgroupAddress(slot), RECORD)])),
    listOrder(occupied, position ? positionRows(position).rows : []),
  );
  return [
    { address: D890_MAP.TalkgroupPosition, bytes: tables.position },
    { address: D890_MAP.TalkgroupOrder, bytes: tables.order },
  ];
}

/** `cache` holds the bitmap, the position table and every occupied record; `contacts` are in library order. */
export function mergeAtD890ContactList(
  cache: AtD890DownloadCache,
  contacts: readonly RadioDigitalContactDto[],
): AtD890ContactListMerge {
  const occupied = occupiedAtD890ContactSlots(cache);
  const list = new Map(
    occupied.map((slot) => [slot, readBytes(cache, talkgroupAddress(slot), RECORD)]),
  );
  const people = new Map<number, number[]>();
  for (const [slot, record] of list) {
    if (record[0] !== PRIVATE) continue;
    const id = decodeBcdAsHexU32(record.subarray(2, 6));
    const slots = people.get(id);
    if (slots) slots.push(slot);
    else people.set(id, [slot]);
  }

  const outcome: ContactListOutcome = { added: 0, updated: 0, leftOut: [], removed: [] };
  const records = new Map<number, Uint8Array>();
  const addedSlots: number[] = [];
  const seen = new Map<number, string>();
  const freeSlots = slotsForNewContacts(occupied);
  for (const contact of contacts) {
    const id = contact.digitalId;
    if (id <= 0) continue;
    const first = seen.get(id);
    if (first != null) {
      if (first !== contact.wireName) skipContacts(outcome, 'same-number');
      continue;
    }
    seen.set(id, contact.wireName);
    const slots = people.get(id);
    if (slots) {
      let changed = false;
      for (const slot of slots) {
        const updated = updateAtD890ContactText(list.get(slot)!, contact);
        if (!updated) continue;
        records.set(slot, updated);
        changed = true;
      }
      if (changed) outcome.updated += 1;
      continue;
    }
    const free = freeSlots.next();
    if (free.done) {
      outcome.leftOut.push(id);
      continue;
    }
    const record = encodeAtD890PrivateContactRecord(contact);
    records.set(free.value, record);
    list.set(free.value, record);
    addedSlots.push(free.value);
    outcome.added += 1;
  }
  if (addedSlots.length === 0) return { outcome, addedSlots, records, tables: null };

  const set = readBytes(cache, D890_MAP.TalkgroupSet, AT_D890_LIMITS.TALKGROUP_SET_BYTES);
  for (const slot of addedSlots) setBitmapBit(set, slot, true, true);
  // The radio's own rows are matched before the new slots count as used: a row left from a deleted
  // record may name one of them.
  const rows = [...listOrder(occupied, cachedPositionRows(cache)), ...addedSlots];
  return { outcome, addedSlots, records, tables: { set, ...tablesFor(list, rows) } };
}

/**
 * The 16-byte blocks to send. `cache` must also hold the spans of the added slots: records are not
 * block-aligned, so a block can carry a neighbour's bytes.
 */
export function atD890ContactListChunks(
  cache: AtD890DownloadCache,
  merge: AtD890ContactListMerge,
): { address: number; data: Uint8Array }[] {
  const blocks = new Map<number, Uint8Array>();
  const put = (address: number, bytes: Uint8Array) => {
    const { start, length } = alignedSpanForAtD890Region(address, bytes.length);
    assertAtD890WritableSpan(start, length);
    for (let at = start; at < start + length; at += AT_D890_BLOCK_SIZE) {
      const block = blocks.get(at) ?? readBytes(cache, at, AT_D890_BLOCK_SIZE);
      const from = Math.max(at, address);
      const to = Math.min(at + AT_D890_BLOCK_SIZE, address + bytes.length);
      block.set(bytes.subarray(from - address, to - address), from - at);
      blocks.set(at, block);
    }
  };
  for (const [slot, record] of merge.records) put(talkgroupAddress(slot), record);
  const chunks = [...blocks].map(([address, data]) => ({ address, data }));
  if (merge.tables) {
    for (const [address, bytes] of [
      [D890_MAP.TalkgroupSet, merge.tables.set],
      [D890_MAP.TalkgroupOrder, merge.tables.order],
      [D890_MAP.TalkgroupPosition, merge.tables.position],
    ] as const) {
      assertAtD890WritableSpan(address, bytes.length);
      for (let off = 0; off < bytes.length; off += AT_D890_BLOCK_SIZE) {
        chunks.push({ address: address + off, data: bytes.slice(off, off + AT_D890_BLOCK_SIZE) });
      }
    }
  }
  return chunks.sort((a, b) => a.address - b.address);
}
