import { describe, expect, it } from 'vitest';
import { memoryMapFromBytes } from '../../kit/memoryMap.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import { buildSyntheticBtechImage } from './__fixtures__/syntheticImage.ts';
import {
  decodeBtechChannel,
  decodeBtechChannels,
  encodeBtechChannelFresh,
  encodeBtechChannelsIntoImage,
  encodeBtechFreq,
} from './channelCodec.ts';
import { BTECH_DTCS_CODES, decodeBtechTone, encodeBtechTone } from './dcsTable.ts';
import { KT_WP12_LAYOUT as L } from './layout.ts';

const hex = (s: string) => Uint8Array.from(s.split(' ').map((h) => parseInt(h, 16)));
const FF9 = 'FF FF FF FF FF FF FF FF FF';
const NAME = hex(`47 42 33 58 58 FF FF ${FF9}`);

const dto = (over: Partial<RadioChannelDto> = {}): RadioChannelDto => ({
  slotIndex: 1,
  empty: false,
  wireName: 'GB3XX',
  rxHz: 145_500_000,
  txHz: 145_500_000,
  rxTone: { kind: 'ctcss', hz: 88.5 },
  txTone: { kind: 'ctcss', hz: 88.5 },
  powerPercent: 100,
  bandwidth: 'FM',
  scanAdd: true,
  ...over,
});

describe('KT-WP12 channel codec', () => {
  it('decodes 145.500 MHz simplex, CTCSS 88.5 both ways, High, wide, scan', () => {
    const rec = hex('00 00 55 14 00 00 55 14 75 03 75 03 00 00 00 04');
    const c = decodeBtechChannel(L, rec, NAME, 3);
    expect(c).toMatchObject({
      slotIndex: 3,
      empty: false,
      wireName: 'GB3XX',
      rxHz: 145_500_000,
      txHz: 145_500_000,
      rxTone: { kind: 'ctcss', hz: 88.5 },
      txTone: { kind: 'ctcss', hz: 88.5 },
      powerPercent: 100,
      bandwidth: 'FM',
      scanAdd: true,
    });
  });

  it('decodes the inverted wide bit as NFM, Low and TX inhibit', () => {
    const base = 'FF FF FF FF';
    expect(
      decodeBtechChannel(L, hex(`00 00 55 14 00 00 55 14 00 00 00 00 00 00 00 40`), NAME, 1)
        .bandwidth,
    ).toBe('NFM');
    expect(
      decodeBtechChannel(L, hex(`00 00 55 14 00 00 55 14 00 00 00 00 00 00 01 00`), NAME, 1)
        .powerPercent,
    ).toBe(20);
    const inh = decodeBtechChannel(L, hex(`00 00 55 14 ${base} 00 00 00 00 00 00 00 00`), NAME, 1);
    expect(inh.rxOnly).toBe(true);
    expect(inh.txHz).toBe(inh.rxHz);
  });

  it('decodes DCS 023N, 023I, 645N, 754I', () => {
    expect(decodeBtechTone(0x0001)).toEqual({ kind: 'dcs', code: 23, polarity: 'N' });
    expect(decodeBtechTone(0x006a)).toEqual({ kind: 'dcs', code: 23, polarity: 'I' });
    expect(decodeBtechTone(0x005e)).toEqual({ kind: 'dcs', code: 645, polarity: 'N' });
    expect(decodeBtechTone(0x00d2)).toEqual({ kind: 'dcs', code: 754, polarity: 'I' });
    expect(BTECH_DTCS_CODES.length).toBe(105);
    expect(encodeBtechTone({ kind: 'dcs', code: 754, polarity: 'N' })).toBe(0x69);
    expect(encodeBtechTone({ kind: 'dcs', code: 645, polarity: 'I' })).toBe(0xc7);
  });

  it('frequency BCD example: 446.00625 MHz', () => {
    expect([...encodeBtechFreq(446_006_250)]).toEqual([0x25, 0x06, 0x60, 0x44]);
  });

  it('encodes a fresh record with the unmodelled bytes zero', () => {
    const { record } = encodeBtechChannelFresh(L, dto({ bandwidth: 'NFM', powerPercent: 10 }));
    expect([...record.subarray(12, 14)]).toEqual([0, 0]);
    expect(record[14]).toBe(1);
    expect(record[15]).toBe(0x44);
    expect([...record.subarray(0, 4)]).toEqual([0x00, 0x00, 0x55, 0x14]);
  });

  it('rounds frequencies to 10 Hz', () => {
    expect([...encodeBtechFreq(145_500_004)]).toEqual([0x00, 0x00, 0x55, 0x14]);
    expect([...encodeBtechFreq(145_500_005)]).toEqual([0x01, 0x00, 0x55, 0x14]);
  });

  it('name: 7 chars, 0xFF padded, non-ASCII to space, cut at 7', () => {
    const { name } = encodeBtechChannelFresh(L, dto({ wireName: 'ABCDEFGHIJ' }));
    expect([...name.subarray(0, 8)]).toEqual([...Buffer.from('ABCDEFG'), 0xff]);
    const n2 = encodeBtechChannelFresh(L, dto({ wireName: 'Aé B' })).name;
    expect(String.fromCharCode(...n2.subarray(0, 4))).toBe('A  B');
    expect(n2[4]).toBe(0xff);
  });

  it('name decode turns an inner 0xFF into a space', () => {
    const name = hex(`41 FF 42 FF FF FF FF ${FF9}`);
    expect(
      decodeBtechChannel(L, hex('00 00 55 14 00 00 55 14 00 00 00 00 00 00 00 00'), name, 1)
        .wireName,
    ).toBe('A B');
  });

  it('refuses DCS 999 and CTCSS 6600 Hz', () => {
    expect(() => encodeBtechTone({ kind: 'dcs', code: 999 })).toThrow(RangeError);
    expect(() => encodeBtechTone({ kind: 'ctcss', hz: 6600 })).toThrow(RangeError);
  });

  const priorRecord = hex('00 00 55 14 00 00 55 14 75 03 75 03 05 30 00 0F');
  const priorName = hex('47 42 33 58 58 FF FF 01 02 03 04 05 06 07 08 09');

  function imageWithPrior(): Uint8Array {
    const img = buildSyntheticBtechImage(L);
    img.set(priorRecord, 16);
    img.set(priorName, L.namesOffset + 16);
    return img;
  }

  it('keeps both records byte for byte for an unchanged channel', () => {
    const img = imageWithPrior();
    const c = decodeBtechChannels(L, img)[0];
    expect(c.empty).toBe(false);
    encodeBtechChannelsIntoImage(L, img, [c]);
    expect([...img.subarray(16, 32)]).toEqual([...priorRecord]);
    expect([...img.subarray(L.namesOffset + 16, L.namesOffset + 32)]).toEqual([...priorName]);
  });

  it('writes a fresh record when one field changes', () => {
    const img = imageWithPrior();
    const c = decodeBtechChannels(L, img)[0];
    encodeBtechChannelsIntoImage(L, img, [{ ...c, powerPercent: 20 }]);
    expect(img[16 + 12]).toBe(0);
    expect(img[16 + 14]).toBe(1);
    expect(img[16 + 15] & 0x0b).toBe(0);
    expect(img[L.namesOffset + 16 + 8]).toBe(0xff);
  });

  it('empties an unlisted slot and keeps an already-empty slot bytes', () => {
    const img = imageWithPrior();
    img[L.namesOffset + 16 * 4 + 9] = 0x00;
    encodeBtechChannelsIntoImage(L, img, []);
    expect([...img.subarray(16, 32)]).toEqual(new Array(16).fill(0xff));
    expect([...img.subarray(L.namesOffset + 16, L.namesOffset + 32)]).toEqual(
      new Array(16).fill(0xff),
    );
    expect(img[L.namesOffset + 16 * 4 + 9]).toBe(0x00);
  });

  it('an unchanged channel list leaves the image byte for byte', () => {
    const img = buildSyntheticBtechImage(L);
    for (let i = 0; i < 5; i++) {
      const { record, name } = encodeBtechChannelFresh(
        L,
        dto({
          slotIndex: i + 1,
          rxHz: 145_000_000 + i * 12_500,
          txHz: 145_000_000 + i * 12_500,
          wireName: `CH${i}`,
        }),
      );
      img.set(record, (i + 1) * 16);
      img.set(name, L.namesOffset + (i + 1) * 16);
    }
    const before = img.slice();
    const decoded = decodeBtechChannels(L, img).filter((c) => !c.empty);
    expect(decoded.length).toBe(5);
    encodeBtechChannelsIntoImage(L, img, decoded);
    expect([...img]).toEqual([...before]);
  });

  it('slot N is record N: Read skips record 0 and Write leaves it byte for byte', () => {
    const img = buildSyntheticBtechImage(L);
    const rec0 = hex('00 00 55 14 00 00 55 14 75 03 75 03 00 00 00 04');
    const name0 = hex(`47 42 30 58 58 FF FF ${FF9}`);
    img.set(rec0, 0);
    img.set(name0, L.namesOffset);
    img.set(hex('00 00 45 14 00 00 45 14 00 00 00 00 00 00 00 04'), 16);
    img.set(hex(`41 42 FF FF FF FF FF ${FF9}`), L.namesOffset + 16);
    const decoded = decodeBtechChannels(L, img);
    expect(decoded).toHaveLength(199);
    expect(decoded[0]).toMatchObject({ slotIndex: 1, empty: false, wireName: 'AB' });
    expect(decoded.filter((c) => !c.empty)).toHaveLength(1);
    const before = img.slice();
    encodeBtechChannelsIntoImage(L, img, [dto({ slotIndex: 1, wireName: 'ZZ' })]);
    expect([...img.subarray(0, 16)]).toEqual([...before.subarray(0, 16)]);
    expect([...img.subarray(L.namesOffset, L.namesOffset + 16)]).toEqual([
      ...before.subarray(L.namesOffset, L.namesOffset + 16),
    ]);
    expect(img.subarray(16, 32)).not.toEqual(before.subarray(16, 32));
    encodeBtechChannelsIntoImage(L, img, []);
    expect([...img.subarray(0, 16)]).toEqual([...rec0]);
    expect([...img.subarray(L.namesOffset, L.namesOffset + 16)]).toEqual([...name0]);
  });

  it('never changes bytes outside the record and name areas', () => {
    const img = buildSyntheticBtechImage(L);
    const before = img.slice();
    encodeBtechChannelsIntoImage(L, memoryMapFromBytes(img), [dto({ slotIndex: 199 })]);
    const map = memoryMapFromBytes(img);
    encodeBtechChannelsIntoImage(L, map, [
      dto({ slotIndex: 199 }),
      dto({ slotIndex: 1, wireName: 'X' }),
    ]);
    expect([...map.bytes.subarray(0x0c80, 0x1000)]).toEqual([...before.subarray(0x0c80, 0x1000)]);
    expect([...map.bytes.subarray(0x1c80)]).toEqual([...before.subarray(0x1c80)]);
    expect(() => encodeBtechChannelsIntoImage(L, img, [dto({ slotIndex: 200 })])).toThrow(
      RangeError,
    );
  });
});
