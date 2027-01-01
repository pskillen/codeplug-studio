/**
 * What an OpenGD77-layout radio would dial: every channel with the contact and RX list its slot numbers
 * reach, read from radio memory. OpenGD77 and RadioFoundry radios share these addresses.
 */
import type { Chunks } from './singlePartWrite.ts';

const CONTACTS = 0xa7620;
const RX_LENGTHS = 0xad620;
const RX_LISTS = 0xad6a0;
export const VFO_A = 0x7590;
export const VFO_B = 0x75c8;

export function byteReader(chunks: Chunks): (address: number) => number {
  const size = 0x1000;
  return (address) => chunks.get(address - (address % size))?.[address % size] ?? 0xff;
}

/** A stored contact: name, BCD number, call type, no forced timeslot. */
export const contactRecord = (name: string, id: number, type = 1): number[] => [
  ...Array.from({ length: 16 }, (_, i) => name.charCodeAt(i) || 0xff),
  ...Array.from({ length: 4 }, (_, i) =>
    Number.parseInt(
      String(id)
        .padStart(8, '0')
        .slice(i * 2, i * 2 + 2),
      16,
    ),
  ),
  type,
  0xff,
  0xff,
  0x01,
];

export const contactAddress = (slot: number) => CONTACTS + (slot - 1) * 24;

export interface ContactRow {
  slot: number;
  name: string;
  /** 0 talk group, 1 private, 2 all call, others a kind Studio may not know. */
  type: number;
  id: number;
}

function text(read: (a: number) => number, at: number, length = 16): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    const c = read(at + i);
    if (c === 0xff || c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

export function contactAt(chunks: Chunks, slot: number): ContactRow | null {
  const read = byteReader(chunks);
  const at = CONTACTS + (slot - 1) * 24;
  if (slot < 1 || read(at) === 0xff) return null;
  let id = '';
  for (let i = 0; i < 4; i += 1)
    id += read(at + 16 + i)
      .toString(16)
      .padStart(2, '0');
  return { slot, name: text(read, at), type: read(at + 20), id: Number(id) };
}

export function contactTable(chunks: Chunks): ContactRow[] {
  return Array.from({ length: 1024 }, (_, i) => contactAt(chunks, i + 1)).filter(
    (row): row is ContactRow => row !== null,
  );
}

const say = (row: ContactRow | null) =>
  row
    ? `${row.type === 0 ? 'TG' : row.type === 1 ? 'private' : `type ${row.type}`} ${row.id}`
    : 'EMPTY SLOT';

/** `name calls X, hears [Y, Z]` for the channel-format record at `at`. */
export function channelView(chunks: Chunks, at: number): string {
  const read = byteReader(chunks);
  const call = read(at + 0x2e) | (read(at + 0x2f) << 8);
  const list = read(at + 0x2b);
  const members: string[] = [];
  if (list > 0) {
    const base = RX_LISTS + (list - 1) * 80;
    const count = read(RX_LENGTHS + list - 1);
    for (let m = 0; m < 32 && m < count - 1; m += 1) {
      const slot = read(base + 16 + m * 2) | (read(base + 17 + m * 2) << 8);
      if (slot === 0) break;
      members.push(say(contactAt(chunks, slot)));
    }
  }
  return `${text(read, at)} calls ${call === 0 ? 'nobody' : say(contactAt(chunks, call))}, hears [${members.join(', ')}]`;
}

/** The first channel bank, as the radio would use it. */
export function channelViews(chunks: Chunks): string[] {
  const read = byteReader(chunks);
  const out: string[] = [];
  for (let i = 0; i < 128; i += 1) {
    if (((read(0x3780 + (i >> 3)) >> (i & 7)) & 1) === 0) continue;
    out.push(channelView(chunks, 0x3790 + i * 56));
  }
  return out;
}
