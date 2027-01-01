import { describe, expect, it } from 'vitest';
import { allowLeakedD890MarkersInThisFile } from '../../test/leakedD890Marker.ts';
import { D890_MAP } from '@integrations/radio-io/radios/at-d890uv/constants.ts';
import { LIB_A, LIB_B, write, type Lib } from './__fixtures__/singlePartWrite.ts';
import { radioHolding, type StatefulD890 } from './__fixtures__/statefulD890.ts';

allowLeakedD890MarkersInThisFile();

const PROFILES = ['radio-io-at-d890uv', 'radio-io-at-d890uv-mm9pdy'] as const;
const SLOW = 60_000;

const u32 = (b: Uint8Array, at: number) =>
  (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;

/** The whole order table up to its first empty entry, as [key, slot]. */
function orderTable(pipe: StatefulD890): [number, number][] {
  const bytes = pipe.peek(D890_MAP.TalkgroupOrder, 0x40000);
  const out: [number, number][] = [];
  for (let at = 0; u32(bytes, at) !== 0xffffffff; at += 8)
    out.push([u32(bytes, at), u32(bytes, at + 4)]);
  return out;
}

const people = (count: number, firstId = 4_000_000): [string, number][] =>
  Array.from({ length: count }, (_, i) => [`P${i}`, firstId + i]);

const withContacts = (lib: Lib, count: number): Lib => ({
  ...lib,
  contacts: [...lib.contacts, ...people(count)],
});

describe.each(PROFILES)('%s: the Contacts list order table', (profileId) => {
  it(
    'has an entry for every record of a list over 512, in one erase unit',
    async () => {
      const { pipe, open } = await radioHolding(profileId, LIB_A);
      const lib = withContacts(LIB_B, 600);
      await write(await open(), profileId, lib, { codeplug: true, contacts: true }, 'library');
      const order = orderTable(pipe);
      const records = lib.tgs.length + lib.contacts.length;
      expect(order).toHaveLength(records);
      expect(new Set(order.map(([, slot]) => slot)).size).toBe(records);
      expect(order.map(([key]) => key)).toEqual(order.map(([key]) => key).sort((a, b) => a - b));
      const sent = pipe.written.filter((a) => a >= D890_MAP.TalkgroupOrder && a < 0x4000000);
      expect(sent.every((a) => a < 0x3f40000)).toBe(true);
    },
    SLOW,
  );

  it(
    'keeps nothing of a longer list after a shorter one',
    async () => {
      const { pipe, open } = await radioHolding(profileId, withContacts(LIB_A, 600));
      pipe.erases = true;
      await write(await open(), profileId, LIB_B, { codeplug: true, contacts: true }, 'library');
      const order = orderTable(pipe);
      expect(order).toHaveLength(LIB_B.tgs.length + LIB_B.contacts.length);
      const tail = pipe.peek(D890_MAP.TalkgroupOrder + 0x40, 0x3000);
      expect(tail.every((b) => b === 0xff)).toBe(true);
    },
    SLOW,
  );
});
