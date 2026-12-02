/**
 * KT-WP12 tone table. Cite: CHIRP btech.py `DTCS = sorted(chirp_common.DTCS_CODES + (645,))` l. 48 and
 * `_decode_tone` / `_encode_tone` l. 723-770. This radio's own table: do not share it with other radios.
 */
import type { RadioTone } from '../../radioChannelDto.ts';

export const BTECH_DTCS_CODES: readonly number[] = [
  23, 25, 26, 31, 32, 36, 43, 47, 51, 53, 54, 65, 71, 72, 73, 74, 114, 115, 116, 122, 125, 131, 132,
  134, 143, 145, 152, 155, 156, 162, 165, 172, 174, 205, 212, 223, 225, 226, 243, 244, 245, 246,
  251, 252, 255, 261, 263, 265, 266, 271, 274, 306, 311, 315, 325, 331, 332, 343, 346, 351, 356,
  364, 365, 371, 411, 412, 413, 423, 431, 432, 445, 446, 452, 454, 455, 462, 464, 465, 466, 503,
  506, 516, 523, 526, 532, 546, 565, 606, 612, 624, 627, 631, 632, 645, 654, 662, 664, 703, 712,
  723, 731, 732, 734, 743, 754,
];

const CTCSS_BOUNDARY = 0x0258;
const DCS_INVERTED_BASE = 0x6a;

export function decodeBtechTone(value: number): RadioTone {
  if (value === 0 || value === 0xffff) return { kind: 'none' };
  if (value > CTCSS_BOUNDARY) return { kind: 'ctcss', hz: value / 10 };
  const inverted = value >= DCS_INVERTED_BASE;
  const index = inverted ? value - DCS_INVERTED_BASE : value - 1;
  const code = BTECH_DTCS_CODES[index];
  if (code === undefined) return { kind: 'none' };
  return { kind: 'dcs', code, polarity: inverted ? 'I' : 'N' };
}

export function isBtechToneEncodable(tone: RadioTone | null | undefined): boolean {
  if (!tone || tone.kind === 'none') return true;
  if (tone.kind === 'ctcss') {
    const v = Math.round(tone.hz * 10);
    return v > CTCSS_BOUNDARY && v <= 0xfffe;
  }
  return BTECH_DTCS_CODES.includes(tone.code);
}

export function encodeBtechTone(tone: RadioTone | null | undefined): number {
  if (!tone || tone.kind === 'none') return 0;
  if (!isBtechToneEncodable(tone)) {
    const what = tone.kind === 'ctcss' ? `CTCSS ${tone.hz} Hz` : `DCS ${tone.code}`;
    throw new RangeError(`The KT-WP12 cannot store ${what}`);
  }
  if (tone.kind === 'ctcss') return Math.round(tone.hz * 10);
  const index = BTECH_DTCS_CODES.indexOf(tone.code);
  return tone.polarity === 'I' ? index + DCS_INVERTED_BASE : index + 1;
}
