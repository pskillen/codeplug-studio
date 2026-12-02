import { describe, expect, it } from 'vitest';
import { memoryMapFromBytes } from '../../kit/memoryMap.ts';
import { buildSyntheticBtechImage } from './__fixtures__/syntheticImage.ts';
import {
  extractBtechHydration,
  memoryMapFromBtechHydration,
  mergeChannelsIntoBtechHydration,
} from './hydration.ts';
import { KT_WP12_LAYOUT as L } from './layout.ts';

describe('KT-WP12 hydration', () => {
  it('extract then memoryMapFrom gives the same 0x4000 bytes', () => {
    const img = buildSyntheticBtechImage(L);
    const bag = extractBtechHydration(L, memoryMapFromBytes(img));
    const back = memoryMapFromBtechHydration(bag);
    expect(back.size).toBe(0x4000);
    expect([...back.bytes]).toEqual([...img]);
  });

  it('merge leaves the factory span 0x3100-0x3FFF unchanged', () => {
    const img = buildSyntheticBtechImage(L);
    const bag = extractBtechHydration(L, memoryMapFromBytes(img));
    const merged = mergeChannelsIntoBtechHydration(L, bag, [
      {
        slotIndex: 2,
        empty: false,
        wireName: 'ABC',
        rxHz: 433_500_000,
        txHz: 433_500_000,
        rxTone: { kind: 'none' },
        txTone: { kind: 'none' },
        powerPercent: 100,
        bandwidth: 'FM',
      },
    ]);
    expect([...merged.bytes.subarray(0x3100)]).toEqual([...img.subarray(0x3100)]);
  });
});
