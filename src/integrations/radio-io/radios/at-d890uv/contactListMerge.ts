/**
 * Adding the library's contacts to the Contacts list an AT-D890UV already has.
 *
 * Talk groups and private contacts share the list, and channels and RX groups name a record by its
 * slot. So no record moves and none is removed: a contact already there gets the library's text, a
 * new one takes the lowest empty slot. The order and position tables are rebuilt from every record
 * the radio then holds. See docs/reference/radios/anytone/at-d890uv/talkgroup-record.md.
 */

import { AT_D890UV_LIMITS } from '@core/radios/anytone/at-d890uv/limits.ts';
import type { ContactListOutcome } from '@core/domain/contactListOutcome.ts';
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
  encodeAtD890TalkgroupPositionTable,
  talkgroupOrderKeyFromRecord,
  updateAtD890ContactText,
} from './talkGroupCodec.ts';
import { assertAtD890WritableSpan } from './writableExtents.ts';

const SLOTS = AT_D890UV_LIMITS.TALK_GROUPS_MAX;
const RECORD = AT_D890_LIMITS.TALKGROUP_RECORD_SIZE;
const PRIVATE = 0;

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

/** Occupied Contacts list slots, lowest first. */
export function occupiedAtD890ContactSlots(cache: AtD890DownloadCache): number[] {
  const set = readBytes(cache, D890_MAP.TalkgroupSet, AT_D890_LIMITS.TALKGROUP_SET_BYTES);
  return listSetBits(set, true).filter((slot) => slot < SLOTS);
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

/** The used part of the order and position tables of a list of `count` records, with its end marker. */
export function atD890ContactTableSpans(count: number): { start: number; length: number }[] {
  return [
    { start: D890_MAP.TalkgroupPosition, entry: 4 },
    { start: D890_MAP.TalkgroupOrder, entry: 8 },
  ].map(({ start, entry }) =>
    alignedSpanForAtD890Region(start, Math.min(count + 1, SLOTS) * entry),
  );
}

/** Order and position tables, at full length, for the records in `list` (by slot). */
function tablesFor(list: ReadonlyMap<number, Uint8Array>) {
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
  return { order, position: encodeAtD890TalkgroupPositionTable(slots) };
}

/**
 * The order and position tables that belong to the Contacts list `read` gives: what Restore writes
 * and its check expects, since an older backup holds no table or only the start of one. No call of `read`
 * crosses an erase unit.
 */
export async function atD890ContactListTables(
  read: (address: number, length: number) => Promise<Uint8Array>,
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
  const { order, position } = tablesFor(
    new Map(occupied.map((slot) => [slot, readBytes(cache, talkgroupAddress(slot), RECORD)])),
  );
  return [
    { address: D890_MAP.TalkgroupPosition, bytes: position },
    { address: D890_MAP.TalkgroupOrder, bytes: order },
  ];
}

/** `cache` holds the bitmap and every occupied record; `contacts` are in library order. */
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
  const seen = new Set<number>();
  let next = 0;
  for (const contact of contacts) {
    const id = contact.digitalId;
    if (id <= 0 || seen.has(id)) continue;
    seen.add(id);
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
    while (next < SLOTS && list.has(next)) next += 1;
    if (next >= SLOTS) {
      outcome.leftOut.push(id);
      continue;
    }
    const record = encodeAtD890PrivateContactRecord(contact);
    records.set(next, record);
    list.set(next, record);
    addedSlots.push(next);
    outcome.added += 1;
  }
  if (addedSlots.length === 0) return { outcome, addedSlots, records, tables: null };

  const set = readBytes(cache, D890_MAP.TalkgroupSet, AT_D890_LIMITS.TALKGROUP_SET_BYTES);
  for (const slot of addedSlots) setBitmapBit(set, slot, true, true);
  return { outcome, addedSlots, records, tables: { set, ...tablesFor(list) } };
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
