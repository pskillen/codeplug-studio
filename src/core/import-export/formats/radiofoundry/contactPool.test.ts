import { describe, expect, it } from 'vitest';
import {
  buildContactPool,
  describeContactPool,
  type ContactPoolMode,
  type ContactPoolRow,
} from './contactPool.ts';

function row(key: string, mode: ContactPoolMode, referenced: boolean, text = key): ContactPoolRow {
  return { key, mode, referenced, record: new TextEncoder().encode(text.padEnd(24, '.')) };
}

function order(rows: readonly ContactPoolRow[], capacity = 1024): string[] {
  const pool = buildContactPool(rows, capacity);
  return pool.records.map((record) => new TextDecoder().decode(record).replace(/\.+$/, ''));
}

describe('buildContactPool', () => {
  it('puts referenced rows first, then DMR before NXDN and P25 before M17 in each group', () => {
    const rows = [
      row('m17-free', 'm17', false),
      row('nxdn-free', 'nxdn', false),
      row('dmr-free', 'dmr', false),
      row('m17-used', 'm17', true),
      row('p25-used', 'p25', true),
      row('nxdn-used', 'nxdn', true),
      row('dmr-used', 'dmr', true),
      row('dmr-used-2', 'dmr', true),
    ];
    expect(order(rows)).toEqual([
      'dmr-used',
      'dmr-used-2',
      'nxdn-used',
      'p25-used',
      'm17-used',
      'dmr-free',
      'nxdn-free',
      'm17-free',
    ]);
  });

  it('gives every row its 1-based slot', () => {
    const pool = buildContactPool([row('b', 'nxdn', true), row('a', 'dmr', true)], 1024);
    expect(pool.slotByKey.get('a')).toBe(1);
    expect(pool.slotByKey.get('b')).toBe(2);
    expect(pool.slotsByMode).toEqual({ dmr: 1, nxdn: 1, p25: 0, m17: 0 });
  });

  it('cuts unreferenced rows first and keeps every referenced row that fits', () => {
    const rows = [
      row('free-1', 'dmr', false),
      row('free-2', 'dmr', false),
      row('used-private', 'dmr', true),
      row('used-m17', 'm17', true),
    ];
    const pool = buildContactPool(rows, 3);
    expect(pool.slotByKey.get('used-private')).toBe(1);
    expect(pool.slotByKey.get('used-m17')).toBe(2);
    expect(pool.slotByKey.get('free-1')).toBe(3);
    expect([...pool.droppedKeys]).toEqual(['free-2']);
    expect(pool.dropped).toEqual({ referenced: 0, unreferenced: 1 });
  });

  it('cuts referenced rows from the end only when they alone do not fit', () => {
    const rows = [row('a', 'dmr', true), row('b', 'nxdn', true), row('c', 'dmr', false)];
    const pool = buildContactPool(rows, 1);
    expect(pool.records).toHaveLength(1);
    expect(pool.slotByKey.get('a')).toBe(1);
    expect([...pool.droppedKeys].sort()).toEqual(['b', 'c']);
    expect(pool.dropped).toEqual({ referenced: 1, unreferenced: 1 });
  });

  it('shares one slot between rows with the same record, and keeps a different name apart', () => {
    const rows = [
      row('nxdn-tg', 'nxdn', false, 'same'),
      row('dmr-tg', 'dmr', true, 'same'),
      row('other', 'nxdn', false, 'same but renamed'),
    ];
    const pool = buildContactPool(rows, 1024);
    expect(pool.records).toHaveLength(2);
    // The shared slot is referenced and counts as DMR, so it sorts first.
    expect(pool.slotByKey.get('dmr-tg')).toBe(1);
    expect(pool.slotByKey.get('nxdn-tg')).toBe(1);
    expect(pool.slotByKey.get('other')).toBe(2);
    expect(pool.slotsByMode).toEqual({ dmr: 1, nxdn: 1, p25: 0, m17: 0 });
  });

  it('describes the use per mode', () => {
    const pool = buildContactPool([row('a', 'dmr', true), row('b', 'm17', false)], 1024);
    expect(describeContactPool(pool, 1024)).toBe('Contact table: 2 of 1024 slots (DMR 1, M17 1).');
    expect(describeContactPool(buildContactPool([], 1024), 1024)).toBe(
      'Contact table: 0 of 1024 slots.',
    );
  });
});
