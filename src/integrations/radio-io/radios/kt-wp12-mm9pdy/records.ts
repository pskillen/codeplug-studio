/**
 * Channel, zone, FM preset and DTMF records of memory format 1.0, both ways.
 *
 * Decoding is per record: an all-FF record is empty, a bad one is reported with a reason and its neighbours are kept.
 * Encoding takes the record being replaced as `base` and keeps its spare bits, which a later minor version may use, but
 * only when that is a good record of the same kind and place.
 */
import {
  KT_WP12_MM9PDY_BANDS_MHZ as BANDS,
  KT_WP12_MM9PDY_LIMITS as LIMITS,
} from '@core/radios/qyt/kt-wp12-mm9pdy/limits.ts';
import type { RadioTone } from '../../radioChannelDto.ts';
import {
  CHANNEL_SIZE,
  DTMF_SIZE,
  FM_PRESET_SIZE,
  ZONE_SIZE,
  decodeText,
  encodeText,
  isBlank,
  putUint,
  recordCrc,
  u16,
  u24,
  type RecordKind,
} from './layout.ts';

export const FREQUENCY_UNIT_HZ = 62.5;
const POWERS = ['low', 'mid', 'high'] as const;
const BUSY_LOCKS = ['off', 'carrier', 'tone'] as const;
const DTMF_ALPHABET = '0123456789ABCD*#';

export type ChannelPower = (typeof POWERS)[number];
export type BusyLock = (typeof BUSY_LOCKS)[number];

export interface ChannelRecord {
  name: string;
  rxHz: number;
  txHz: number;
  rxTone: RadioTone;
  txTone: RadioTone;
  transmitAllowed: boolean;
  power: ChannelPower;
  narrow: boolean;
  busyLock: BusyLock;
  scan: boolean;
  /** 1-based zone numbers, ascending. */
  zones: number[];
}
export interface ZoneRecord {
  name: string;
}
export interface FmPresetRecord {
  name: string;
  hz: number;
}
export interface DtmfRecord {
  name: string;
  digits: string;
}

export type DecodedRecord<T> =
  { state: 'empty' } | { state: 'ok'; value: T } | { state: 'damaged'; reason: string };

/** A frequency between two of the radio's 62.5 Hz steps, and what is stored instead. For Review to show. */
export interface RoundedFrequency {
  what: 'receive' | 'transmit' | 'transmit-range-low' | 'transmit-range-high';
  askedHz: number;
  storedHz: number;
}
export interface Encoded {
  bytes: Uint8Array;
  /** Empty when every frequency is stored as asked. */
  rounded: RoundedFrequency[];
}

/**
 * Hz to stored units. Every step is a whole or half Hz, so `askedHz` counts to the nearest half: what a sum in MHz leaves
 * behind the decimal point is no reason to round to another step. Adds to `rounded` when the frequency isn't one the radio can store. */
export function storedUnits(
  askedHz: number,
  what: RoundedFrequency['what'],
  rounded: RoundedFrequency[],
  round: (units: number) => number = Math.round,
): number {
  const hz = Math.round(askedHz * 2) / 2;
  const units = round(hz / FREQUENCY_UNIT_HZ);
  const storedHz = units * FREQUENCY_UNIT_HZ;
  if (storedHz !== hz) rounded.push({ what, askedHz: hz, storedHz });
  return units;
}

export function inBands(hz: number): boolean {
  return Object.values(BANDS).some((b) => hz >= b.min * 1e6 && hz <= b.max * 1e6);
}

export function decodeTone(bits: number): RadioTone | null {
  if (bits === 0) return { kind: 'none' };
  if (bits >= 600 && bits <= 2600) return { kind: 'ctcss', hz: bits / 10 };
  if (bits >= 0xc00) {
    return {
      kind: 'dcs',
      code: Number((bits & 0x1ff).toString(8)),
      polarity: bits >= 0xe00 ? 'I' : 'N',
    };
  }
  return null;
}

export function encodeTone(tone: RadioTone): number {
  if (tone.kind === 'none') return 0;
  if (tone.kind === 'ctcss') {
    const bits = Math.round(tone.hz * 10);
    if (!(bits >= 600 && bits <= 2600)) throw new RangeError(`CTCSS ${tone.hz} Hz is out of range`);
    return bits;
  }
  const digits = String(tone.code);
  if (!/^[0-7]{1,3}$/.test(digits)) throw new RangeError(`DCS ${digits} is not a code`);
  return (tone.polarity === 'I' ? 0xe00 : 0xc00) + parseInt(digits, 8);
}

class Damaged extends Error {}

const checksumIsGood = (kind: RecordKind, index: number, raw: Uint8Array): boolean =>
  u16(raw, raw.length - 2) === recordCrc(kind, index, raw);

function decodeRecord<T>(
  kind: RecordKind,
  index: number,
  raw: Uint8Array,
  read: () => T,
): DecodedRecord<T> {
  if (isBlank(raw)) return { state: 'empty' };
  if (!checksumIsGood(kind, index, raw)) {
    return { state: 'damaged', reason: 'its checksum is wrong' };
  }
  try {
    return { state: 'ok', value: read() };
  } catch (err) {
    if (err instanceof Damaged) return { state: 'damaged', reason: err.message };
    throw err;
  }
}

function seal(kind: RecordKind, index: number, record: Uint8Array): Uint8Array {
  putUint(record, record.length - 2, 2, recordCrc(kind, index, record));
  return record;
}

/** The record to start from: a good one of this kind and place keeps its spare bits, anything else starts at 0. */
function startFrom(
  kind: RecordKind,
  index: number,
  base: Uint8Array | undefined,
  size: number,
): Uint8Array {
  const usable = base?.length === size && !isBlank(base) && checksumIsGood(kind, index, base);
  return usable ? base.slice() : new Uint8Array(size);
}

function requireText(raw: Uint8Array): string {
  const text = decodeText(raw);
  if (text === null) throw new Damaged('its name has characters the radio lacks');
  return text;
}

/** `nameLength` is the header's: how many characters of a name count. */
export function decodeChannel(
  index: number,
  raw: Uint8Array,
  nameLength: number = LIMITS.NAME_LENGTH,
): DecodedRecord<ChannelRecord> {
  return decodeRecord('C', index, raw, () => {
    const mode = raw[9]!;
    const rxHz = u24(raw, 0) * FREQUENCY_UNIT_HZ;
    const txHz = u24(raw, 3) * FREQUENCY_UNIT_HZ;
    if (!inBands(rxHz)) throw new Damaged('its receive frequency is out of range');
    // On a receive-only channel too.
    if (!inBands(txHz)) throw new Damaged('its transmit frequency is out of range');
    const tones = u24(raw, 6);
    const rxTone = decodeTone(tones & 0xfff);
    const txTone = decodeTone(tones >>> 12);
    if (!rxTone || !txTone) throw new Damaged('its tone is not one the radio has');
    const zoneBits = u16(raw, 11);
    return {
      name: requireText(raw.subarray(14, 14 + nameLength)),
      rxHz,
      txHz,
      rxTone,
      txTone,
      transmitAllowed: (mode & 3) === 1,
      // The fourth value of these two has no meaning of its own: it counts as low, and as carrier.
      power: POWERS[(mode >> 2) & 3] ?? 'low',
      narrow: (mode & 0x10) !== 0,
      busyLock: BUSY_LOCKS[(mode >> 5) & 3] ?? 'carrier',
      scan: (raw[10]! & 1) !== 0,
      zones: Array.from({ length: LIMITS.ZONE_MAX }, (_, i) => i + 1).filter(
        (z) => zoneBits & (1 << (z - 1)),
      ),
    };
  });
}

export function encodeChannel(index: number, ch: ChannelRecord, base?: Uint8Array): Encoded {
  if (!ch.name) throw new RangeError('A channel needs a name');
  const rounded: RoundedFrequency[] = [];
  const frequency = (hz: number, what: 'receive' | 'transmit') => {
    if (!inBands(hz)) throw new RangeError(`The ${what} frequency ${hz} Hz is out of range`);
    return storedUnits(hz, what, rounded);
  };
  const out = startFrom('C', index, base, CHANNEL_SIZE);
  putUint(out, 0, 3, frequency(ch.rxHz, 'receive'));
  // A receive-only channel may carry a transmit frequency the radio would never use.
  const txHz = ch.transmitAllowed || inBands(ch.txHz) ? ch.txHz : ch.rxHz;
  putUint(out, 3, 3, frequency(txHz, 'transmit'));
  putUint(out, 6, 3, encodeTone(ch.rxTone) + encodeTone(ch.txTone) * 0x1000);
  out[9] =
    (out[9]! & 0x80) |
    (ch.transmitAllowed ? 1 : 0) |
    (POWERS.indexOf(ch.power) << 2) |
    (ch.narrow ? 0x10 : 0) |
    (BUSY_LOCKS.indexOf(ch.busyLock) << 5);
  out[10] = (out[10]! & 0xfe) | (ch.scan ? 1 : 0);
  let zoneBits = 0;
  for (const z of ch.zones) {
    if (!Number.isInteger(z) || z < 1 || z > LIMITS.ZONE_MAX) {
      throw new RangeError(`There is no zone ${z}`);
    }
    zoneBits |= 1 << (z - 1);
  }
  putUint(out, 11, 2, zoneBits);
  out.set(encodeText(ch.name, LIMITS.NAME_LENGTH), 14);
  return { bytes: seal('C', index, out), rounded };
}

export function decodeZone(index: number, raw: Uint8Array): DecodedRecord<ZoneRecord> {
  return decodeRecord('Z', index, raw, () => ({ name: requireText(raw.subarray(0, 12)) }));
}

export function encodeZone(index: number, zone: ZoneRecord, base?: Uint8Array): Uint8Array {
  const out = startFrom('Z', index, base, ZONE_SIZE);
  out.set(encodeText(zone.name, LIMITS.ZONE_NAME_LENGTH), 0);
  return seal('Z', index, out);
}

const FM_UNIT_HZ = 10_000;
const isFmPreset = (v: number): boolean => v >= 6400 && v <= 10800 && v % 10 === 0;

/** The frequency comes back as stored: a preset outside 64 to 108 MHz is not a damaged one. */
export function decodeFmPreset(index: number, raw: Uint8Array): DecodedRecord<FmPresetRecord> {
  return decodeRecord('F', index, raw, () => ({
    name: requireText(raw.subarray(0, 12)),
    hz: u16(raw, 12) * FM_UNIT_HZ,
  }));
}

export function encodeFmPreset(index: number, preset: FmPresetRecord): Uint8Array {
  const units = preset.hz / FM_UNIT_HZ;
  if (!isFmPreset(units)) throw new RangeError(`FM ${preset.hz} Hz is out of range`);
  const out = new Uint8Array(FM_PRESET_SIZE);
  out.set(encodeText(preset.name, LIMITS.FM_PRESET_NAME_LENGTH), 0);
  putUint(out, 12, 2, units);
  return seal('F', index, out);
}

export function decodeDtmf(index: number, raw: Uint8Array): DecodedRecord<DtmfRecord> {
  return decodeRecord('D', index, raw, () => {
    const length = raw[12]!;
    if (length < 1 || length > LIMITS.DTMF_DIGITS_MAX) throw new Damaged('its length is wrong');
    let digits = '';
    for (let i = 0; i < length; i++) {
      digits += DTMF_ALPHABET[(raw[14 + (i >> 1)]! >> (i % 2 ? 4 : 0)) & 0xf];
    }
    return { name: requireText(raw.subarray(0, 12)), digits };
  });
}

export function encodeDtmf(index: number, memory: DtmfRecord, base?: Uint8Array): Uint8Array {
  const { digits } = memory;
  if (digits.length < 1 || digits.length > LIMITS.DTMF_DIGITS_MAX) {
    throw new RangeError(`A DTMF memory holds 1 to ${LIMITS.DTMF_DIGITS_MAX} digits`);
  }
  const out = startFrom('D', index, base, DTMF_SIZE);
  out.set(encodeText(memory.name, LIMITS.DTMF_NAME_LENGTH), 0);
  out[12] = digits.length;
  out.fill(0, 14, 30);
  for (let i = 0; i < digits.length; i++) {
    const value = DTMF_ALPHABET.indexOf(digits[i]!);
    if (value < 0) throw new RangeError(`"${digits[i]}" is not a DTMF digit`);
    out[14 + (i >> 1)]! |= value << (i % 2 ? 4 : 0);
  }
  return seal('D', index, out);
}
