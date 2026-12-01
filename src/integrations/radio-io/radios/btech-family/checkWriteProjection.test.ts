import { describe, expect, it } from 'vitest';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import { checkBtechWriteProjection } from './checkWriteProjection.ts';
import { KT_WP12_LAYOUT as L } from './layout.ts';

const ch = (over: Partial<RadioChannelDto>): RadioChannelDto => ({
  slotIndex: 12,
  empty: false,
  wireName: 'GB3XX',
  rxHz: 145_500_000,
  txHz: 145_500_000,
  rxTone: { kind: 'none' },
  txTone: { kind: 'none' },
  powerPercent: 100,
  bandwidth: 'FM',
  scanAdd: true,
  ...over,
});
const check = (c: RadioChannelDto) =>
  checkBtechWriteProjection(L, { channels: [c], organisation: {} });

describe('checkBtechWriteProjection', () => {
  it('refuses DCS 999 naming the slot', () => {
    const r = check(ch({ rxTone: { kind: 'dcs', code: 999, polarity: 'N' } }));
    expect(r).toHaveLength(1);
    expect(r[0]!.message).toContain('Slot 12 GB3XX');
    expect(r[0]!.message).toContain('DCS 999');
    expect(r[0]!.retry).toBe('none');
    expect(r[0]!.channelIndex).toBe(0);
  });
  it('refuses CTCSS 6600 Hz', () => {
    expect(check(ch({ txTone: { kind: 'ctcss', hz: 6600 } }))).toHaveLength(1);
  });
  it('accepts D645N', () => {
    expect(check(ch({ rxTone: { kind: 'dcs', code: 645, polarity: 'N' } }))).toEqual([]);
  });
  it('refuses a slot outside 1 to 200', () => {
    expect(check(ch({ slotIndex: 201 }))).toHaveLength(1);
  });
});
