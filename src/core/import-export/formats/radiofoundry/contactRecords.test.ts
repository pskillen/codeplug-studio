import { describe, expect, it } from 'vitest';
import {
  decodeM17ContactAddress,
  encodeM17ContactAddress,
  isKindContactRecord,
  mergeRadioKindContacts,
} from './contactRecords.ts';
import { CONTACT_RECORD_SIZE } from './layout.ts';

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join('');
}

function unhex(text: string): Uint8Array {
  return Uint8Array.from(text.match(/../g)!.map((pair) => Number.parseInt(pair, 16)));
}

/**
 * RadioFoundry tests/vectors/channel-modes.txt, `m17contact` (m17-codeplug.md 5): bytes 0x10-0x17
 * of the record, then the callsign, or null when the record is not an M17 contact. The ECHO line
 * is the Talk to row of m17.md 10.2 (address 00 00 00 0E D8 7D). Written out here, not derived
 * from this codec.
 */
const VECTORS: ReadonlyArray<readonly [string, string | null]> = [
  ['0000994386431501', 'MM9PDY'],
  ['0616FACE86CAED01', 'M17-M17 A'],
  ['00000000860C8101', 'A B'],
  ['EE6B27FF86FFFF01', '.........'],
  ['0000000E86D87D01', 'ECHO'],
  ['0000000086000001', null], // address 0
  ['0000000086002801', null], // a leading space
  ['EE6B280086000001', null], // the reserved range
  ['FFFFFFFF86FFFF01', null], // broadcast
  ['0000994385431501', null], // another kind
  ['0000994306431501', null], // bit 7 clear
];

describe('M17 contact record', () => {
  it.each(VECTORS.filter(([, callsign]) => callsign != null))(
    'encodes %s from %s',
    (bytes, callsign) => {
      expect(hex(encodeM17ContactAddress(callsign!)!)).toBe(bytes);
    },
  );

  it.each(VECTORS)('decodes %s as %s', (bytes, callsign) => {
    expect(decodeM17ContactAddress(unhex(bytes))).toBe(callsign);
  });

  it('takes a callsign in any case and refuses what is not a contact', () => {
    expect(hex(encodeM17ContactAddress(' mm9pdy ')!)).toBe('0000994386431501');
    for (const text of ['', 'ALL', '@ALL', 'ABCDEFGHIJ', 'A*B']) {
      expect(encodeM17ContactAddress(text)).toBeNull();
    }
  });
});

function record(name: string, type: number, fill = 0x11): Uint8Array {
  const out = new Uint8Array(CONTACT_RECORD_SIZE).fill(0xff);
  out.set(new TextEncoder().encode(name), 0);
  out.fill(fill, 0x10, 0x18);
  out[0x14] = type;
  return out;
}

function table(slots: ReadonlyArray<Uint8Array | null>): Uint8Array {
  const out = new Uint8Array(slots.length * CONTACT_RECORD_SIZE).fill(0xff);
  slots.forEach((slot, index) => {
    if (slot) out.set(slot, index * CONTACT_RECORD_SIZE);
  });
  return out;
}

function names(bytes: Uint8Array): string[] {
  const out: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += CONTACT_RECORD_SIZE) {
    const slot = bytes.subarray(offset, offset + 16);
    const end = slot.indexOf(0xff);
    out.push(new TextDecoder().decode(slot.subarray(0, end < 0 ? 16 : end)));
  }
  return out;
}

const dmr = (name: string) => record(name, 0x00);
const m17 = (name: string, fill = 0x22) => record(name, 0x86, fill);
const other = (name: string) => record(name, 0x85);
const all = (count: number) => Array.from({ length: count }, () => true);

describe('isKindContactRecord', () => {
  it('is a named record with type bit 7, other than 0x80 and 0xFF', () => {
    expect(isKindContactRecord(m17('M'))).toBe(true);
    expect(isKindContactRecord(other('O'))).toBe(true);
    expect(isKindContactRecord(dmr('D'))).toBe(false);
    expect(isKindContactRecord(record('E', 0x80))).toBe(false);
    expect(isKindContactRecord(record('E', 0xff))).toBe(false);
    expect(isKindContactRecord(new Uint8Array(CONTACT_RECORD_SIZE).fill(0xff))).toBe(false);
  });
});

describe('mergeRadioKindContacts', () => {
  it('keeps a kind this write does not know, byte for byte, in the slot it leaves empty', () => {
    const kept = other('Other');
    const radio = table([dmr('Old'), null, kept, dmr('Stale')]);
    const merge = mergeRadioKindContacts(table([dmr('New'), null, null, null]), all(4), radio);
    expect(names(merge.table)).toEqual(['New', '', 'Other', '']);
    expect([...merge.table.subarray(2 * CONTACT_RECORD_SIZE, 3 * CONTACT_RECORD_SIZE)]).toEqual([
      ...kept,
    ]);
    expect(merge).toMatchObject({ kept: 1, moved: 0, lost: 0 });
  });

  it('moves a kept record to the next empty slot when this write fills its own', () => {
    const radio = table([other('Other'), null, null, null]);
    const merge = mergeRadioKindContacts(table([dmr('A'), dmr('B'), null, null]), all(4), radio);
    expect(names(merge.table)).toEqual(['A', 'B', 'Other', '']);
    expect(merge).toMatchObject({ kept: 0, moved: 1, lost: 0 });
  });

  it('counts a kept record as lost when no slot is empty', () => {
    const merge = mergeRadioKindContacts(
      table([dmr('A'), dmr('B')]),
      all(2),
      table([other('Other'), null]),
    );
    expect(names(merge.table)).toEqual(['A', 'B']);
    expect(merge).toMatchObject({ kept: 0, moved: 0, lost: 1 });
  });

  it("keeps the radio's M17 contacts when this write stores none", () => {
    const radio = table([m17('On radio'), null, m17('Also')]);
    const merge = mergeRadioKindContacts(table([dmr('A'), null, null]), all(3), radio);
    expect(names(merge.table)).toEqual(['A', 'On radio', 'Also']);
    expect(merge).toMatchObject({ kept: 1, moved: 1, lost: 0 });
  });

  it("replaces the radio's M17 contacts when this write stores its own, and still keeps other kinds", () => {
    const radio = table([null, m17('Deleted'), other('Other'), m17('Old')]);
    const merge = mergeRadioKindContacts(
      table([m17('Mine', 0x33), null, null, null]),
      all(4),
      radio,
    );
    expect(names(merge.table)).toEqual(['Mine', '', 'Other', '']);
    expect(merge).toMatchObject({ kept: 1, moved: 0, lost: 0 });
  });

  it('never writes into a slot this write does not own', () => {
    const radio = table([other('Other'), dmr('Theirs'), null]);
    const ours = table([dmr('A'), null, null]);
    const merge = mergeRadioKindContacts(ours, [true, false, true], radio);
    // Slot 2 is not ours, so the displaced record goes to slot 3.
    expect(names(merge.table)).toEqual(['A', '', 'Other']);
  });
});
