// Vectors from RadioFoundry (MIT): tests/vectors/channel-modes.txt at adfbfce7.
// Copyright (c) 2026 The RadioFoundry Authors. Licence: __fixtures__/LICENSE-RadioFoundry.txt
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  decodeP25ChannelBlock,
  decodeP25UnitIdRecord,
  encodeP25ChannelBlock,
  encodeP25UnitIdRecord,
} from './p25.ts';
const vectors = readFileSync(new URL('./__fixtures__/channel-modes.txt', import.meta.url), 'utf8');
const linesStarting = (prefix: string) =>
  vectors.split('\n').filter((line) => line.startsWith(prefix));
function hexToBytes(hex: string): Uint8Array | null {
  if (hex === '-') return null;
  return Uint8Array.from(hex.match(/../g)!.map((part) => parseInt(part, 16)));
}
const num = (s: string) => parseInt(s, 16);
const block = (rx: string, tx: string, sq: string) => ({
  rxNac: num(rx),
  txNac: num(tx),
  squelch: sq === '1' ? ('selective' as const) : ('normal' as const),
});
describe('P25 vectors', () => {
  it.each(linesStarting('p25conv '))('%s', (line) => {
    const [, bytes, rx, tx, sq] = line.split(' ');
    expect(decodeP25ChannelBlock(hexToBytes(bytes!))).toEqual(block(rx!, tx!, sq!));
  });
  it.each(linesStarting('p25enc '))('%s', (line) => {
    const [, rx, tx, sq, bytes] = line.split(' ');
    expect(encodeP25ChannelBlock(block(rx!, tx!, sq!))).toEqual(hexToBytes(bytes!));
  });
  it.each(linesStarting('p25unit '))('%s', (line) => {
    const [, bytes, dmr, unit] = line.split(' ');
    expect(decodeP25UnitIdRecord(hexToBytes(bytes!)) ?? num(dmr!)).toBe(num(unit!));
  });
  it('decode(encode(x)) = x for every p25enc line', () => {
    for (const line of linesStarting('p25enc ')) {
      const [, rx, tx, sq] = line.split(' ');
      const value = block(rx!, tx!, sq!);
      expect(decodeP25ChannelBlock(encodeP25ChannelBlock(value))).toEqual(value);
    }
  });
  it('encoder refuses RX F7F, TX F7E and F7F, and 0x1000', () => {
    for (const [rx, tx] of [
      [0xf7f, 0x293],
      [0x293, 0xf7e],
      [0x293, 0xf7f],
      [0x1000, 0x293],
      [0x293, 0x1000],
    ])
      expect(() => encodeP25ChannelBlock({ rxNac: rx!, txNac: tx!, squelch: 'normal' })).toThrow(
        RangeError,
      );
  });
  it('unit record: 1 and 0xFFFFFE encode, 0 and 0xFFFFFF give null', () => {
    expect(encodeP25UnitIdRecord(1)).toEqual(Uint8Array.of(1, 0, 0, 0));
    expect(encodeP25UnitIdRecord(0xfffffe)).toEqual(Uint8Array.of(254, 255, 255, 0));
    expect(encodeP25UnitIdRecord(0)).toBeNull();
    expect(encodeP25UnitIdRecord(0xffffff)).toBeNull();
  });
  it('line counts: 14 p25conv, 7 p25enc, 7 p25unit', () => {
    expect(
      ['p25conv ', 'p25enc ', 'p25unit '].map((prefix) => linesStarting(prefix).length),
    ).toEqual([14, 7, 7]);
  });
});
