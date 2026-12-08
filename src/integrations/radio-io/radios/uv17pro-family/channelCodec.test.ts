/**
 * Open-UV5R-Mini keeps per-channel extras in record bytes 16-19 and trusts them only when the check byte matches:
 * `b19 == 0x5A ^ ((b16 + b17 + b18) & 0xFF)` (fork commit 89a21f5, `src/store/channels.c`). A record Studio
 * encodes fresh must never pass that check, or an edited channel would switch an Open extension on by accident.
 */

import { describe, expect, it } from 'vitest';
import type { RadioChannelDto, RadioTone } from '../../radioChannelDto.ts';
import { encodeChannelRecord, encodeChannelRecordOverPrior } from './channelCodec.ts';
import { UV21_PRO_V2_LAYOUT, UV5R_MINI_LAYOUT } from './layout.ts';

/** Open's own test of a record (its `channels.c`). */
function openHasExtras(rec: Uint8Array): boolean {
  return (0x5a ^ ((rec[16]! + rec[17]! + rec[18]!) & 0xff)) === rec[19];
}

function tone(i: number): RadioTone {
  if (i % 3 === 0) return { kind: 'none' };
  if (i % 3 === 1) return { kind: 'ctcss', hz: 67 + (i % 40) };
  return { kind: 'dcs', code: 23 + (i % 50), polarity: i % 2 === 0 ? 'N' : 'I' };
}

function channel(i: number): RadioChannelDto {
  const rxHz = 136_000_000 + i * 12_500;
  return {
    slotIndex: i + 1,
    empty: false,
    wireName: `CH${i}`.slice(0, 12),
    rxHz,
    txHz: i % 3 === 0 ? rxHz : rxHz + 600_000,
    rxOnly: i % 7 === 0,
    rxTone: tone(i),
    txTone: tone(i + 1),
    powerPercent: i % 2 === 0 ? 100 : 20,
    bandwidth: i % 4 === 0 ? 'NFM' : 'FM',
    scanAdd: i % 3 !== 0,
  };
}

describe('a fresh channel record and the Open-UV5R-Mini extras', () => {
  it('keeps bytes 16-19 at zero, which fails Open check byte, across a spread of channels', () => {
    for (let i = 0; i < 400; i++) {
      const rec = encodeChannelRecord(UV5R_MINI_LAYOUT, channel(i));
      expect(rec[0]).not.toBe(0xff);
      expect(Array.from(rec.subarray(16, 20))).toEqual([0, 0, 0, 0]);
      expect(openHasExtras(rec)).toBe(false);
    }
  });

  it('holds for the shared UV-17Pro family layouts too', () => {
    for (let i = 0; i < 50; i++) {
      expect(openHasExtras(encodeChannelRecord(UV21_PRO_V2_LAYOUT, channel(i)))).toBe(false);
    }
  });

  it('the check does accept a record that carries Open extras', () => {
    const rec = encodeChannelRecord(UV5R_MINI_LAYOUT, channel(1));
    rec[16] = 3;
    rec[17] = 0x15;
    rec[18] = 7;
    rec[19] = 0x5a ^ (3 + 0x15 + 7);
    expect(openHasExtras(rec)).toBe(true);
  });
});

describe('a record written over a prior record that carries Open extras', () => {
  /** What Read returns for `channel(i)` on a radio running Open with extras set. */
  function priorWithExtras(i: number): Uint8Array {
    const rec = encodeChannelRecord(UV5R_MINI_LAYOUT, channel(i));
    rec[16] = 3;
    rec[17] = 0x15;
    rec[18] = 7;
    rec[19] = 0x5a ^ (3 + 0x15 + 7);
    return rec;
  }

  it('keeps the extras byte for byte when the channel is unchanged', () => {
    for (let i = 0; i < 100; i++) {
      const prior = priorWithExtras(i);
      const out = encodeChannelRecordOverPrior(UV5R_MINI_LAYOUT, channel(i), prior);
      expect(Array.from(out)).toEqual(Array.from(prior));
      expect(openHasExtras(out)).toBe(true);
    }
  });

  it('never passes the check when a modelled field was edited', () => {
    const edits: ((c: RadioChannelDto) => RadioChannelDto)[] = [
      (c) => ({ ...c, rxHz: c.rxHz + 12_500 }),
      (c) => ({ ...c, wireName: `${c.wireName}X`.slice(0, 12) }),
      (c) => ({ ...c, rxTone: { kind: 'ctcss', hz: 88.5 } }),
      (c) => ({ ...c, powerPercent: c.powerPercent === 100 ? 20 : 100 }),
      (c) => ({ ...c, scanAdd: !c.scanAdd }),
    ];
    for (let i = 0; i < 40; i++) {
      for (const edit of edits) {
        const out = encodeChannelRecordOverPrior(
          UV5R_MINI_LAYOUT,
          edit(channel(i)),
          priorWithExtras(i),
        );
        expect(Array.from(out.subarray(16, 20))).toEqual([0, 0, 0, 0]);
        expect(openHasExtras(out)).toBe(false);
      }
    }
  });

  it('never passes the check when a different channel lands in the slot', () => {
    for (let i = 0; i < 40; i++) {
      const moved = { ...channel(i + 1), slotIndex: channel(i).slotIndex };
      const out = encodeChannelRecordOverPrior(UV5R_MINI_LAYOUT, moved, priorWithExtras(i));
      expect(openHasExtras(out)).toBe(false);
    }
  });
});
