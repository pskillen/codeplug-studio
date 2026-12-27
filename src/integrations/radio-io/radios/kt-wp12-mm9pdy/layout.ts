/**
 * QYT KT-WP12 MM9PDY firmware: memory format 1.0 addresses and byte helpers.
 * Human doc: docs/reference/radios/qyt/kt-wp12-mm9pdy/memory-layout.md. Numbers in the memory have the low byte first.
 */
import { crc16CcittFalse } from '../../kit/checksums.ts';
import { KT_WP12_MM9PDY_LIMITS as LIMITS } from '@core/radios/qyt/kt-wp12-mm9pdy/limits.ts';

export const KT_WP12_MM9PDY_MODEL_ID = 'QYT KT-WP12 MM9PDY';
export const IMAGE_SIZE = 0x4000;
export const PAGE_SIZE = 64;
export const FORMAT_MAJOR = 1;
export const FORMAT_MAGIC = 'KT12-MEM';

export const CHANNEL_SIZE = 32;
export const ZONE_SIZE = 16;
export const FM_PRESET_SIZE = 16;
export const DTMF_SIZE = 32;
export const HEADER_SIZE = 64;
export const RADIO_PAGE_SIZE = 64;
export const JOURNAL_RECORD_SIZE = 16;
export const SETTINGS_SIZE = 128;
export const WORKING_STATE_SIZE = 64;

/** Byte addresses. `*_COPIES` blocks are stored twice; the good copy with the highest number counts. */
export const ADDRESS = {
  HEADER_COPIES: [0x0000, 0x0040],
  RADIO_PAGE_COPIES: [0x0080, 0x00c0],
  JOURNAL_PAGE: 0x0100,
  JOURNAL_RECORD: 0x0140,
  SETTINGS_COPIES: [0x0200, 0x0280],
  ZONES: 0x0300,
  FM_PRESETS: 0x0400,
  DTMF: 0x0500,
  WORKING_STATE: 0x0600,
  WORKING_STATE_COPIES: 16,
  CHANNELS: 0x1000,
  CHANNELS_END: 0x1000 + LIMITS.CHANNEL_MAX * CHANNEL_SIZE,
} as const;

/** The two spans a load replaces, in the order its CRC-32 covers them. End is exclusive. */
export const TABLE_SPANS = [
  { start: 0x0300, end: 0x0600 },
  { start: 0x1000, end: 0x3000 },
] as const;

/** Every page address a load sends: 140 of them. */
export const TABLE_PAGE_ADDRESSES: readonly number[] = TABLE_SPANS.flatMap(({ start, end }) =>
  Array.from({ length: (end - start) / PAGE_SIZE }, (_, i) => start + i * PAGE_SIZE),
);

/** Calibration, identity and factory data start here. Studio never writes from this address on. */
export const OWN_AREA = { start: 0x3100, end: IMAGE_SIZE } as const;

/** The part the calibration check covers. */
export const CALIBRATION = { start: 0x3c00, end: 0x3e00 } as const;

/** Every page address a restore sends, in the order the radio wants them: 30C0 first, down to 0000. 196 of them. */
export const RESTORE_PAGE_ADDRESSES: readonly number[] = Array.from(
  { length: OWN_AREA.start / PAGE_SIZE },
  (_, i) => OWN_AREA.start - (i + 1) * PAGE_SIZE,
);

export type RecordKind = 'C' | 'Z' | 'F' | 'D';

export const u16 = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8);
export const u24 = (b: Uint8Array, at: number): number => u16(b, at) | (b[at + 2]! << 16);
export const u32 = (b: Uint8Array, at: number): number => (u24(b, at) | (b[at + 3]! << 24)) >>> 0;

/** Store `value` in `size` bytes, low byte first. */
export function putUint(b: Uint8Array, at: number, size: 2 | 3 | 4, value: number): void {
  for (let i = 0; i < size; i++) b[at + i] = Math.floor(value / 2 ** (8 * i)) & 0xff;
}

export const isBlank = (b: Uint8Array): boolean => b.every((v) => v === 0xff);
/** One value all through, whichever it is: nothing was ever stored there. */
export const isOneValue = (b: Uint8Array): boolean => b.every((v) => v === b[0]);
export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** The radio writes this by itself while it is on. */
export const WORKING_STATE = {
  start: ADDRESS.WORKING_STATE,
  end: ADDRESS.WORKING_STATE + ADDRESS.WORKING_STATE_COPIES * WORKING_STATE_SIZE,
} as const;

export function sameButWorkingState(a: Uint8Array, b: Uint8Array): boolean {
  const { start, end } = WORKING_STATE;
  return a.length === b.length && a.every((v, i) => v === b[i] || (i >= start && i < end));
}

/** A record's check covers its kind letter, its index and its bytes, so a good record in the wrong place fails. */
export function recordCrc(kind: RecordKind, index: number, record: Uint8Array): number {
  const covered = new Uint8Array(3 + record.length - 2);
  covered[0] = kind.charCodeAt(0);
  putUint(covered, 1, 2, index);
  covered.set(record.subarray(0, record.length - 2), 3);
  return crc16CcittFalse(covered);
}

/** Fixed-width text: up to the first 0, and what follows doesn't count. `null` when it isn't printable ASCII. */
export function decodeText(b: Uint8Array): string | null {
  const end = b.indexOf(0);
  const used = end < 0 ? b : b.subarray(0, end);
  if (used.some((v) => v < 0x20 || v > 0x7e)) return null;
  return String.fromCharCode(...used);
}

export function encodeText(text: string, length: number): Uint8Array {
  if (text.length > length) throw new RangeError(`"${text}" is longer than ${length} characters`);
  const out = new Uint8Array(length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code > 0x7e)
      throw new RangeError(`"${text}" has a character the radio lacks`);
    out[i] = code;
  }
  return out;
}
