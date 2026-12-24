// Vectors from RadioFoundry (MIT): tests/vectors/contact-scope.txt at f7112b882.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';
import { buildContactPool, type ContactPoolMode, type ContactPoolRow } from './contactPool.ts';
import { readContactScope } from './contactScope.ts';

interface Vector {
  line: number;
  fields: string[];
  systems: Map<number, number>;
}

function parseSystems(list: string): Map<number, number> {
  const systems = new Map<number, number>();
  if (list === '-') return systems;
  for (const item of list.split(',')) {
    const [range, type] = item.split(':');
    const [first, last = first] = range!.split('-');
    for (let n = parseInt(first!, 16); n <= parseInt(last!, 16); n += 1) {
      systems.set(n, parseInt(type!, 16));
    }
  }
  return systems;
}

function vectors(kind: 'read' | 'write'): Vector[] {
  const text = readFileSync(new URL('./__fixtures__/contact-scope.txt', import.meta.url), 'utf8');
  let systems = new Map<number, number>();
  const out: Vector[] = [];
  text.split('\n').forEach((raw, index) => {
    const [word, ...fields] = raw.trim().split(/\s+/);
    if (word === 'systems') systems = parseSystems(fields[0]!);
    if (word === kind) out.push({ line: index + 1, fields, systems });
  });
  return out;
}

function hexBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g)!, (pair) => parseInt(pair, 16));
}

describe('contact scope: shared vectors', () => {
  it('reads every record as the firmware does', () => {
    const reads = vectors('read');
    expect(reads).toHaveLength(712);
    for (const { line, fields, systems } of reads) {
      const [record, scope] = fields;
      // 0 and 0xFF are no system (channel-modes.md 7.1).
      const systemType = (n: number) => {
        const type = systems.get(n);
        return type == null || type === 0 || type === 0xff ? null : type;
      };
      expect(readContactScope(hexBytes(record!), systemType), `line ${line}`).toBe(
        parseInt(scope!, 16),
      );
    }
  });

  /**
   * Studio builds the table afresh from a library whose contacts have modes. So a write line
   * applies when its scope is a set of modes (1-7) and the record is new, or has another ID,
   * call type or scope than the old one. Left out: no scope (every Studio row has a mode),
   * system and reserved scopes (the library cannot hold them), the pair kept over a name or
   * timeslot edit (there is no old record), and a timeslot override without DMR (Studio builds
   * no such row).
   */
  it('writes the scope and check of every line that applies to a fresh table', () => {
    const BITS: [ContactPoolMode, number][] = [
      ['dmr', 1],
      ['p25', 2],
      ['nxdn', 4],
    ];
    let applied = 0;
    for (const { line, fields } of vectors('write')) {
      const [oldHex, idHex, typeText, tsText, scopeText, byte15, byte16] = fields;
      const old = hexBytes(oldHex!);
      const id = parseInt(idHex!, 16);
      const type = Number(typeText);
      const timeslot = Number(tsText);
      const scope = parseInt(scopeText!, 16);
      if (scope < 1 || scope > 7) continue;
      if (timeslot !== 0 && (scope & 1) === 0) continue;
      const record = new Uint8Array(24).fill(0xff);
      record.set(hexBytes(String(id).padStart(8, '0')), 0x10);
      record[0x14] = type;
      record[0x15] = 0;
      record[0x16] = 0;
      record[0x17] = timeslot === 0 ? 0x01 : (timeslot - 1) << 1;
      const sameContact =
        old[0] !== 0xff &&
        old.subarray(0x10, 0x15).every((byte, i) => byte === record[0x10 + i]) &&
        old[0x15] === scope;
      if (sameContact) continue;
      applied += 1;
      const rows: ContactPoolRow[] = BITS.filter(([, bit]) => scope & bit).map(([mode]) => ({
        key: mode,
        mode,
        referenced: false,
        record,
      }));
      const pool = buildContactPool(rows, RADIOFOUNDRY_LIMITS.CONTACTS_MAX);
      expect(pool.records, `line ${line}`).toHaveLength(1);
      expect([pool.records[0]![0x15], pool.records[0]![0x16]], `line ${line}`).toEqual([
        parseInt(byte15!, 16),
        parseInt(byte16!, 16),
      ]);
    }
    expect(applied).toBe(17);
  });
});
