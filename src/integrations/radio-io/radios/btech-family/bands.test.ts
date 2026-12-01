import { describe, expect, it } from 'vitest';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import { buildSyntheticBtechImage } from './__fixtures__/syntheticImage.ts';
import {
  decodeBtechBandBlock,
  isInBtechBand,
  readBtechBandLimits,
  splitChannelsByBand,
} from './bands.ts';
import { KT_WP12_LAYOUT as L } from './layout.ts';

const ch = (rxHz: number, txHz: number, rxOnly = false): RadioChannelDto => ({
  slotIndex: 1,
  empty: false,
  wireName: 'X',
  rxHz,
  txHz,
  rxTone: { kind: 'none' },
  txTone: { kind: 'none' },
  powerPercent: null,
  bandwidth: 'FM',
  ...(rxOnly ? { rxOnly: true } : {}),
});

describe('KT-WP12 bands', () => {
  it('reads 136-174 / 400-480 and the second pairs', () => {
    const img = buildSyntheticBtechImage(L);
    const b = decodeBtechBandBlock(L, img);
    expect(b).toMatchObject({
      vhf: { low: 136, high: 174 },
      vhf2: { low: 136, high: 174 },
      uhf: { low: 400, high: 480 },
      uhf2: { low: 400, high: 520 },
      asciiModel: 'KT-WP1',
    });
    expect(readBtechBandLimits(L, img)).toEqual({
      vhf: { low: 136, high: 174 },
      uhf: { low: 400, high: 480 },
      fromRadio: true,
    });
  });

  it('falls back on garbage digits', () => {
    const r = readBtechBandLimits(L, buildSyntheticBtechImage(L, { bands: 'garbage' }));
    expect(r.fromRadio).toBe(false);
    expect(r.vhf).toEqual({ low: 136, high: 174 });
  });

  it('falls back when VHF low >= high', () => {
    const img = buildSyntheticBtechImage(L, { bands: { vhf: [174, 136], uhf: [400, 480] } });
    expect(readBtechBandLimits(L, img).fromRadio).toBe(false);
  });

  it('applies the band edges', () => {
    const lim = readBtechBandLimits(L, buildSyntheticBtechImage(L));
    expect(isInBtechBand(lim, 174_000_000)).toBe(false);
    expect(isInBtechBand(lim, 173_995_000)).toBe(true);
    expect(isInBtechBand(lim, 480_050_000)).toBe(true);
    expect(isInBtechBand(lim, 480_062_500)).toBe(false);
  });

  it('splitChannelsByBand', () => {
    const lim = readBtechBandLimits(L, buildSyntheticBtechImage(L));
    const out = ch(485_000_000, 485_000_000);
    const rxOnly = ch(145_500_000, 485_000_000, true);
    const r = splitChannelsByBand(lim, [out, rxOnly, ch(145_500_000, 145_500_000)]);
    expect(r.outOfBand).toEqual([out]);
    expect(r.inBand.length).toBe(2);
  });
});
