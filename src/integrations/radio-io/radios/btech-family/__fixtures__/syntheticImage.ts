import type { BtechLayout } from '../layout.ts';

type Range = [number, number];
export interface SyntheticBandOpts {
  vhf: Range;
  uhf: Range;
  vhf2?: Range;
  uhf2?: Range;
}

/** Recipe: docs/reference/radios/qyt/kt-wp12/fixtures.md. */
export function buildSyntheticBtechImage(
  layout: BtechLayout,
  opts: {
    bands?: SyntheticBandOpts | 'garbage';
    fingerprint?: string;
    patches?: { offset: number; bytes: Uint8Array }[];
  } = {},
): Uint8Array {
  const img = new Uint8Array(layout.imageSize).fill(0xff);
  for (let o = 0x0c80; o <= 0x0fff; o++) img[o] = (o * 7) & 0xff;
  for (let o = 0x1c80; o <= 0x30ff; o++) img[o] = (o * 7) & 0xff;
  for (let o = 0x3100; o <= 0x3d7f; o++) img[o] = (o * 13) & 0xff;

  const writeLimit = (at: number, mhz: number, garbage: boolean): void => {
    const s = String(mhz).padStart(3, '0');
    for (let i = 0; i < 3; i++) img[at + i] = garbage ? 0x0a : s.charCodeAt(i) - 0x30;
  };
  const b = opts.bands ?? {
    vhf: [136, 174] as Range,
    uhf: [400, 480] as Range,
    vhf2: [136, 174] as Range,
    uhf2: [400, 520] as Range,
  };
  const base = layout.rangesOffset;
  if (b === 'garbage') {
    for (const off of [0x00, 0x03, 0x10, 0x13, 0x20, 0x23, 0x30, 0x33])
      writeLimit(base + off, 0, true);
  } else {
    const vhf2 = b.vhf2 ?? b.vhf;
    const uhf2 = b.uhf2 ?? b.uhf;
    writeLimit(base + 0x00, b.vhf[0], false);
    writeLimit(base + 0x03, b.vhf[1], false);
    writeLimit(base + 0x10, vhf2[0], false);
    writeLimit(base + 0x13, vhf2[1], false);
    writeLimit(base + 0x20, b.uhf[0], false);
    writeLimit(base + 0x23, b.uhf[1], false);
    writeLimit(base + 0x30, uhf2[0], false);
    writeLimit(base + 0x33, uhf2[1], false);
  }
  img.set(
    Uint8Array.from('KT-WP1', (c) => c.charCodeAt(0)),
    0x3d8a,
  );
  img.set(
    Uint8Array.from(opts.fingerprint ?? 'WP3094', (c) => c.charCodeAt(0)),
    layout.fingerprintOffset,
  );
  for (const p of opts.patches ?? []) img.set(p.bytes, p.offset);
  return img;
}
