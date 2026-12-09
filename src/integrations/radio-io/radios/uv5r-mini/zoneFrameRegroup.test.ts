import { describe, expect, it } from 'vitest';
import { RadioProtocolError } from '../../kit/errors.ts';
import { encodeUv5rMiniZoneWrite, type Uv5rMiniZoneTableInput } from './modData/index.ts';
import { regroupUv5rMiniZoneFrames } from './zoneFrameRegroup.ts';

function zones(n: number): Uv5rMiniZoneTableInput {
  return {
    writeScanSets: true,
    zones: Array.from({ length: n }, (_, i) => ({
      name: `Zone ${String(i + 1).padStart(2, '0')}`,
      slotIndexes: [i, i + 100, 998 - i],
    })),
  };
}

/** The sector a radio holds after the frames are written over an erased sector. */
function applied(frames: readonly { address: number; bytes: Uint8Array }[]): Uint8Array {
  const sector = new Uint8Array(0x1000).fill(0xff);
  for (const f of frames) sector.set(f.bytes, f.address - 0xc000);
  return sector;
}

describe('regroupUv5rMiniZoneFrames', () => {
  it('returns the 64-byte frames unchanged at 0x40', () => {
    const { frames, sector } = encodeUv5rMiniZoneWrite(zones(5));
    expect(regroupUv5rMiniZoneFrames(frames, sector, 0x40)).toEqual(frames);
  });

  it.each([0, 1, 5, 24])(
    '%i zones at 0x80: header first, aligned, unique, at most 32, the same sector',
    (n) => {
      const { frames, sector } = encodeUv5rMiniZoneWrite(zones(n));
      const out = regroupUv5rMiniZoneFrames(frames, sector, 0x80);
      expect(out[0]!.address).toBe(0xc000);
      expect(out.length).toBeLessThanOrEqual(32);
      expect(new Set(out.map((f) => f.address)).size).toBe(out.length);
      for (const f of out) {
        expect(f.address % 0x80).toBe(0);
        expect(f.bytes).toHaveLength(0x80);
        expect(f.address).toBeGreaterThanOrEqual(0xc000);
        expect(f.address + 0x80).toBeLessThanOrEqual(0xd000);
      }
      expect(applied(out)).toEqual(sector);
    },
  );

  it('keeps each target frame at its first touch, in input order', () => {
    const sector = new Uint8Array(0x1000).map((_, i) => i & 0xff);
    const frames = [0xc000, 0xc240, 0xc200, 0xc040, 0xc380].map((address) => ({
      address,
      bytes: sector.slice(address - 0xc000, address - 0xc000 + 0x40),
    }));
    const out = regroupUv5rMiniZoneFrames(frames, sector, 0x80);
    expect(out.map((f) => f.address)).toEqual([0xc000, 0xc200, 0xc380]);
    expect(out[0]!.bytes).toEqual(sector.slice(0, 0x80));
  });

  it('refuses a plan whose first frame is not the header, or a frame outside the sector', () => {
    const sector = new Uint8Array(0x1000).fill(0xff);
    const frame = (address: number) => ({ address, bytes: new Uint8Array(0x40) });
    for (const size of [0x40, 0x80]) {
      expect(() => regroupUv5rMiniZoneFrames([frame(0xc040)], sector, size)).toThrow(
        RadioProtocolError,
      );
      for (const bad of [0xbfc0, 0xd000, 0xe000]) {
        expect(() => regroupUv5rMiniZoneFrames([frame(0xc000), frame(bad)], sector, size)).toThrow(
          RadioProtocolError,
        );
      }
    }
    expect(() => regroupUv5rMiniZoneFrames([frame(0xc000)], sector, 0x60)).toThrow(
      RadioProtocolError,
    );
  });
});
