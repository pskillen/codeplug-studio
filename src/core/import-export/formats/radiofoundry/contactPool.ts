/**
 * The radio's one contact table, built from every mode's talk groups and contacts.
 * RadioFoundry's pool has no mode: a record is a name, a number and a type, and DMR, P25 and
 * NXDN channels all read it by slot. This module only orders, shares and cuts; the caller
 * encodes each row's 24-byte record with no scope, and the pool then marks each slot with the
 * modes of the rows that share it (contactScope.ts).
 */

import { writeContactScope, type ContactScopeMode } from './contactScope.ts';

/** Order within the pool. The radio names a DMR caller from the first slot with that ID, so DMR rows go first. */
export const CONTACT_POOL_MODES = ['dmr', 'nxdn', 'p25', 'm17'] as const;
export type ContactPoolMode = (typeof CONTACT_POOL_MODES)[number];

/**
 * A row's key: its mode, then what a channel or RX list refers to (`kind:id`). One contact with
 * several modes gives one row per mode, so the mode must be in the key: without it the rows
 * would overwrite each other in `slotByKey`, and a DMR channel could be given the M17 slot.
 */
export function contactPoolRowKey(mode: ContactPoolMode, refKey: string): string {
  return `${mode}|${refKey}`;
}

/** The `kind:id` part of a row's key. */
export function contactPoolRowRefKey(row: Pick<ContactPoolRow, 'key' | 'mode'>): string {
  return row.key.slice(row.mode.length + 1);
}

export interface ContactPoolRow {
  /** `contactPoolRowKey(mode, refKey)`. Unique per row. */
  key: string;
  mode: ContactPoolMode;
  /**
   * The encoded record, its scope bytes 0. Rows whose records are byte for byte the same, so
   * alike in everything but the mode, share one slot.
   */
  record: Uint8Array;
  /** True when something written to the radio refers to the row: a channel's call, an RX list member, an M17 destination. */
  referenced: boolean;
}

export interface ContactPool {
  /** One record per slot in use, slot 1 first. Never longer than the capacity. */
  records: Uint8Array[];
  /** Row key to 1-based slot, for every row that got a slot. */
  slotByKey: Map<string, number>;
  /** Keys of the rows cut past the capacity. */
  droppedKeys: Set<string>;
  /** Slots cut, split by whether anything referred to them. */
  dropped: { referenced: number; unreferenced: number };
  /** Slots in use per mode. A shared slot counts for the first mode in pool order. */
  slotsByMode: Record<ContactPoolMode, number>;
}

interface PoolSlot {
  record: Uint8Array;
  rank: number;
  /** Modes of the rows in the slot: what a numeric record's scope says. */
  modes: Set<ContactScopeMode>;
  referenced: boolean;
  keys: string[];
  order: number;
}

function recordKey(record: Uint8Array): string {
  let out = '';
  for (const byte of record) out += String.fromCharCode(byte);
  return out;
}

/**
 * Order: rows something refers to, then the rest; within each, DMR, NXDN, P25, M17, each in the
 * order given. Past the capacity the cut is from the end, so unreferenced rows go first and a
 * referenced row is lost only when the referenced rows alone do not fit.
 */
export function buildContactPool(rows: readonly ContactPoolRow[], capacity: number): ContactPool {
  const slots: PoolSlot[] = [];
  const byRecord = new Map<string, PoolSlot>();
  for (const row of rows) {
    const rank = CONTACT_POOL_MODES.indexOf(row.mode);
    const id = recordKey(row.record);
    const shared = byRecord.get(id);
    if (shared) {
      shared.rank = Math.min(shared.rank, rank);
      shared.referenced = shared.referenced || row.referenced;
      shared.keys.push(row.key);
      if (row.mode !== 'm17') shared.modes.add(row.mode);
      continue;
    }
    const slot: PoolSlot = {
      record: row.record,
      rank,
      modes: new Set(row.mode === 'm17' ? [] : [row.mode]),
      referenced: row.referenced,
      keys: [row.key],
      order: slots.length,
    };
    slots.push(slot);
    byRecord.set(id, slot);
  }
  slots.sort(
    (a, b) => Number(b.referenced) - Number(a.referenced) || a.rank - b.rank || a.order - b.order,
  );

  const kept = slots.slice(0, capacity);
  const cut = slots.slice(capacity);
  const slotByKey = new Map<string, number>();
  const slotsByMode: Record<ContactPoolMode, number> = { dmr: 0, nxdn: 0, p25: 0, m17: 0 };
  kept.forEach((slot, index) => {
    for (const key of slot.keys) slotByKey.set(key, index + 1);
    slotsByMode[CONTACT_POOL_MODES[slot.rank]!] += 1;
  });
  const droppedKeys = new Set<string>();
  const dropped = { referenced: 0, unreferenced: 0 };
  for (const slot of cut) {
    for (const key of slot.keys) droppedKeys.add(key);
    if (slot.referenced) dropped.referenced += 1;
    else dropped.unreferenced += 1;
  }
  const records = kept.map((slot) => {
    const record = slot.record.slice();
    // Leaves an M17 record alone: its address is in the scope bytes.
    writeContactScope(record, slot.modes);
    return record;
  });
  return { records, slotByKey, droppedKeys, dropped, slotsByMode };
}

const MODE_LABEL: Record<ContactPoolMode, string> = {
  dmr: 'DMR',
  nxdn: 'NXDN',
  p25: 'P25',
  m17: 'M17',
};

/** One Review line: "Contact table: 712 of 1024 slots (DMR 700, M17 12)." */
export function describeContactPool(pool: ContactPool, capacity: number): string {
  const parts = CONTACT_POOL_MODES.filter((mode) => pool.slotsByMode[mode] > 0).map(
    (mode) => `${MODE_LABEL[mode]} ${pool.slotsByMode[mode]}`,
  );
  const detail = parts.length > 0 ? ` (${parts.join(', ')})` : '';
  return `Contact table: ${pool.records.length} of ${capacity} slots${detail}.`;
}
