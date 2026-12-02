/**
 * KT-WP12 band block at `rangesOffset`. Cite: CHIRP btech.py `_decode_ranges` l. 587, `valid_bands` l. 690-693.
 */
import type { MemoryMap } from '../../types.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import type { BtechLayout } from './layout.ts';

export interface BtechBandPairMhz {
  low: number;
  high: number;
}
export interface BtechBandBlock {
  vhf: BtechBandPairMhz;
  vhf2: BtechBandPairMhz;
  uhf: BtechBandPairMhz;
  uhf2: BtechBandPairMhz;
  asciiModel: string;
}
export interface BtechBandLimits {
  vhf: BtechBandPairMhz;
  uhf: BtechBandPairMhz;
  fromRadio: boolean;
}

/** UHF's upper edge is inclusive of one more 50 kHz step (CHIRP `lo <= f < hi` over `high + 0.05`). */
const UHF_HIGH_SLACK_HZ = 50_000;

function bytesOf(image: MemoryMap | Uint8Array): Uint8Array {
  return image instanceof Uint8Array ? image : image.bytes;
}

function readLimit(bytes: Uint8Array, at: number): number | null {
  let v = 0;
  for (let i = 0; i < 3; i++) {
    if (bytes[at + i] > 9) return null;
    v = v * 10 + bytes[at + i];
  }
  return v;
}

export function decodeBtechBandBlock(
  layout: BtechLayout,
  image: MemoryMap | Uint8Array,
): BtechBandBlock | null {
  const bytes = bytesOf(image);
  const base = layout.rangesOffset;
  const offsets = [0x00, 0x03, 0x10, 0x13, 0x20, 0x23, 0x30, 0x33];
  const v = offsets.map((o) => readLimit(bytes, base + o));
  if (v.some((x) => x === null)) return null;
  const n = v as number[];
  let asciiModel = '';
  for (let i = 0; i < 6; i++) {
    const b = bytes[base + 0x0a + i];
    if (b >= 0x20 && b <= 0x7e) asciiModel += String.fromCharCode(b);
  }
  return {
    vhf: { low: n[0], high: n[1] },
    vhf2: { low: n[2], high: n[3] },
    uhf: { low: n[4], high: n[5] },
    uhf2: { low: n[6], high: n[7] },
    asciiModel,
  };
}

export function readBtechBandLimits(
  layout: BtechLayout,
  image: MemoryMap | Uint8Array,
): BtechBandLimits {
  const block = decodeBtechBandBlock(layout, image);
  if (
    block &&
    block.vhf.low >= 100 &&
    block.vhf.high <= 200 &&
    block.vhf.low < block.vhf.high &&
    block.uhf.low >= 300 &&
    block.uhf.high <= 600 &&
    block.uhf.low < block.uhf.high
  ) {
    return { vhf: { ...block.vhf }, uhf: { ...block.uhf }, fromRadio: true };
  }
  return {
    vhf: { low: layout.defaultBandsMhz.vhf.min, high: layout.defaultBandsMhz.vhf.max },
    uhf: { low: layout.defaultBandsMhz.uhf.min, high: layout.defaultBandsMhz.uhf.max },
    fromRadio: false,
  };
}

export function isInBtechBand(limits: BtechBandLimits, hz: number): boolean {
  const vhf = hz >= limits.vhf.low * 1e6 && hz < limits.vhf.high * 1e6;
  const uhf = hz >= limits.uhf.low * 1e6 && hz <= limits.uhf.high * 1e6 + UHF_HIGH_SLACK_HZ;
  return vhf || uhf;
}

export function splitChannelsByBand(
  limits: BtechBandLimits,
  channels: readonly RadioChannelDto[],
): { inBand: RadioChannelDto[]; outOfBand: RadioChannelDto[] } {
  const inBand: RadioChannelDto[] = [];
  const outOfBand: RadioChannelDto[] = [];
  for (const ch of channels) {
    const ok =
      ch.empty ||
      (isInBtechBand(limits, ch.rxHz) && (ch.rxOnly === true || isInBtechBand(limits, ch.txHz)));
    (ok ? inBand : outOfBand).push(ch);
  }
  return { inBand, outOfBand };
}
