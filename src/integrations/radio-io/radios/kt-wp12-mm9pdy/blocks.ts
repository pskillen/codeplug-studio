/**
 * The blocks with a CRC-32 of memory format 1.0: header, radio page, settings, working state and journal.
 *
 * Header, radio page and settings are stored twice; the good copy with the highest sequence number counts. A copy whose
 * contents can't be used isn't a good one, so the older copy counts instead. Studio encodes settings only: the radio alone writes the rest.
 */
import { KT_WP12_MM9PDY_LIMITS as LIMITS } from '@core/radios/qyt/kt-wp12-mm9pdy/limits.ts';
import type { RadioTone } from '../../radioChannelDto.ts';
import { crc32Ieee } from '../../kit/checksums.ts';
import {
  ADDRESS,
  CHANNEL_SIZE,
  FORMAT_MAGIC,
  FORMAT_MAJOR,
  HEADER_SIZE,
  PAGE_SIZE,
  RADIO_PAGE_SIZE,
  SETTINGS_SIZE,
  TABLE_PAGE_ADDRESSES,
  WORKING_STATE_SIZE,
  decodeText,
  encodeText,
  putUint,
  u16,
  u24,
  u32,
} from './layout.ts';
import {
  FREQUENCY_UNIT_HZ,
  decodeTone,
  inBands,
  storedUnits,
  type Encoded,
  type RoundedFrequency,
} from './records.ts';

const NO_SEQUENCE = 0xffffffff;

const crcAtEndIsGood = (raw: Uint8Array): boolean =>
  crc32Ieee(raw.subarray(0, raw.length - 4)) === u32(raw, raw.length - 4);

const isOurMajor = (raw: Uint8Array): boolean => raw[1] === FORMAT_MAJOR;

/** The good copy with the highest number, or `null`. `usable` is what the kind asks for besides its CRC. */
function newestCopy(
  image: Uint8Array,
  kind: 'H' | 'R' | 'S',
  copies: readonly number[],
  size: number,
  usable: (raw: Uint8Array) => boolean,
): Uint8Array | null {
  let best: Uint8Array | null = null;
  for (const at of copies) {
    const raw = image.slice(at, at + size);
    if (raw[0] !== kind.charCodeAt(0) || !crcAtEndIsGood(raw) || !usable(raw)) continue;
    if (u32(raw, 4) === NO_SEQUENCE) continue;
    if (!best || u32(raw, 4) > u32(best, 4)) best = raw;
  }
  return best;
}

export interface MemoryHeader {
  minor: number;
  /** How many characters of a channel name count, 1 to 16. */
  nameLength: number;
  complete: boolean;
  title: string;
  /** Unix seconds, by the clock of the computer that wrote it. */
  writtenAt: number;
}

export type HeaderResult =
  | { state: 'ok'; header: MemoryHeader }
  /** Nothing Studio knows: stock memory, blank, or damaged. */
  | { state: 'none' }
  | { state: 'other-version'; major: number };

/** Of another major version only the version is ours to read. */
function headerIsUsable(raw: Uint8Array): boolean {
  if (decodeText(raw.subarray(8, 16)) !== FORMAT_MAGIC) return false;
  if (!isOurMajor(raw)) return true;
  return (
    u16(raw, 16) === LIMITS.CHANNEL_MAX &&
    raw[18] === CHANNEL_SIZE &&
    raw[19]! >= 1 &&
    raw[19]! <= LIMITS.NAME_LENGTH &&
    decodeText(raw.subarray(24, 40)) !== null
  );
}

export function decodeHeader(image: Uint8Array): HeaderResult {
  const raw = newestCopy(image, 'H', ADDRESS.HEADER_COPIES, HEADER_SIZE, headerIsUsable);
  if (!raw) return { state: 'none' };
  if (!isOurMajor(raw)) return { state: 'other-version', major: raw[1]! };
  return {
    state: 'ok',
    header: {
      minor: raw[2]!,
      nameLength: raw[19]!,
      complete: raw[3] === 0x5a,
      title: decodeText(raw.subarray(24, 40)) ?? '',
      writtenAt: u32(raw, 40),
    },
  };
}

export interface RadioPage {
  calibrationCrc: number;
  /** Trims in Hz. They belong to this one radio, never to a codeplug. */
  trimsHz: { rxVhf: number; rxUhf: number; txVhf: number; txUhf: number };
}

export function decodeRadioPage(image: Uint8Array): RadioPage | null {
  const raw = newestCopy(image, 'R', ADDRESS.RADIO_PAGE_COPIES, RADIO_PAGE_SIZE, isOurMajor);
  if (!raw) return null;
  const trim = (i: number) => ((u16(raw, 12 + i * 2) << 16) >> 16) * FREQUENCY_UNIT_HZ;
  return {
    calibrationCrc: u32(raw, 8),
    trimsHz: { rxVhf: trim(0), rxUhf: trim(1), txVhf: trim(2), txUhf: trim(3) },
  };
}

/** One-byte settings: offset, range, default. A stored value out of range counts as the default. */
const SETTING_BYTES = {
  /** 1 to 10. */
  backlight: { at: 8, min: 1, max: 10, def: 8 },
  /** Times 5 s; 0 is always on. */
  backlightTime: { at: 9, min: 0, max: 60, def: 6 },
  beep: { at: 10, min: 0, max: 1, def: 1 },
  /** Times 10 s. */
  transmitTimeout: { at: 11, min: 1, max: 60, def: 18 },
  /** 0 Timed, 1 Wait, 2 Stay. */
  scanMode: { at: 12, min: 0, max: 2, def: 1 },
  /** Times 0.1 s, for Wait. */
  scanWait: { at: 13, min: 5, max: 100, def: 30 },
  /** Times 0.1 s. */
  monitorHold: { at: 14, min: 5, max: 100, def: 20 },
  tailSquelch: { at: 15, min: 0, max: 1, def: 1 },
  /** Times 5 s; 0 is off. */
  autoKeyLock: { at: 16, min: 0, max: 60, def: 0 },
  /** 0 as it was left, 1 always start, 2 wait for the key. */
  powerOn: { at: 17, min: 0, max: 2, def: 0 },
  /** 1750, 1000, 1450, 2100 Hz. */
  toneBurst: { at: 18, min: 0, max: 3, def: 0 },
  /** Seconds, for Timed. */
  scanListen: { at: 19, min: 2, max: 60, def: 5 },
} as const;

export type SettingName = keyof typeof SETTING_BYTES;
const SETTING_NAMES = Object.keys(SETTING_BYTES) as SettingName[];
const TX_RANGES_AT = 24;
const START_LINES_AT = [48, 64] as const;

export interface TransmitRange {
  lowHz: number;
  highHz: number;
}
export interface RadioSettings {
  values: Record<SettingName, number>;
  /** Where the radio may transmit. None: it never transmits. */
  transmitRanges: TransmitRange[];
  startLines: [string, string];
}

export function defaultSettingValues(): Record<SettingName, number> {
  return Object.fromEntries(SETTING_NAMES.map((n) => [n, SETTING_BYTES[n].def])) as Record<
    SettingName,
    number
  >;
}

const startLine = (raw: Uint8Array, at: number) =>
  decodeText(raw.subarray(at, at + LIMITS.STARTUP_LINE_LENGTH));

const settingsAreUsable = (raw: Uint8Array): boolean =>
  isOurMajor(raw) && START_LINES_AT.every((at) => startLine(raw, at) !== null);

/** The settings that count, or `null` when neither copy is good. `raw` is what {@link encodeSettings} takes as base. */
export function decodeSettings(
  image: Uint8Array,
): { settings: RadioSettings; raw: Uint8Array } | null {
  const raw = newestCopy(image, 'S', ADDRESS.SETTINGS_COPIES, SETTINGS_SIZE, settingsAreUsable);
  if (!raw) return null;
  const values = defaultSettingValues();
  for (const name of SETTING_NAMES) {
    const { at, min, max } = SETTING_BYTES[name];
    if (raw[at]! >= min && raw[at]! <= max) values[name] = raw[at]!;
  }
  const transmitRanges: TransmitRange[] = [];
  for (let i = 0; i < LIMITS.TX_RANGE_MAX; i++) {
    const lowHz = u24(raw, TX_RANGES_AT + i * 6) * FREQUENCY_UNIT_HZ;
    const highHz = u24(raw, TX_RANGES_AT + i * 6 + 3) * FREQUENCY_UNIT_HZ;
    if (lowHz > 0 && highHz >= lowHz) transmitRanges.push({ lowHz, highHz });
  }
  return {
    settings: {
      values,
      transmitRanges,
      startLines: [startLine(raw, START_LINES_AT[0])!, startLine(raw, START_LINES_AT[1])!],
    },
    raw,
  };
}

/** The part of a settings block the radio keeps as sent: it numbers the copy itself, and seals it again. */
export const SETTINGS_BODY = { start: 8, end: SETTINGS_SIZE - 4 } as const;

/**
 * A block for the SETTINGS command. The radio puts in its own sequence number, so this one is 0. A `base` that is a good
 * settings block keeps its spare bytes. A transmit range between two steps is stored narrower, never wider.
 */
export function encodeSettings(settings: RadioSettings, base?: Uint8Array): Encoded {
  const keepSpare =
    base?.length === SETTINGS_SIZE &&
    base[0] === 'S'.charCodeAt(0) &&
    crcAtEndIsGood(base) &&
    settingsAreUsable(base);
  const out = keepSpare ? base.slice() : new Uint8Array(SETTINGS_SIZE);
  const rounded: RoundedFrequency[] = [];
  out[0] = 'S'.charCodeAt(0);
  out[1] = FORMAT_MAJOR;
  out.fill(0, 2, 8);
  for (const name of SETTING_NAMES) {
    const { at, min, max } = SETTING_BYTES[name];
    const value = settings.values[name];
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new RangeError(`Setting ${name} cannot be ${value}`);
    }
    out[at] = value;
  }
  if (settings.transmitRanges.length > LIMITS.TX_RANGE_MAX) {
    throw new RangeError(`The radio holds ${LIMITS.TX_RANGE_MAX} transmit ranges`);
  }
  out.fill(0, TX_RANGES_AT, TX_RANGES_AT + LIMITS.TX_RANGE_MAX * 6);
  settings.transmitRanges.forEach(({ lowHz, highHz }, i) => {
    // It may reach outside the bands: the radio keeps to its bands as well.
    const low = storedUnits(lowHz, 'transmit-range-low', rounded, Math.ceil);
    const high = storedUnits(highHz, 'transmit-range-high', rounded, Math.floor);
    if (!(low > 0 && low <= high && high <= 0xffffff)) {
      throw new RangeError(`${lowHz} to ${highHz} Hz is not a transmit range`);
    }
    putUint(out, TX_RANGES_AT + i * 6, 3, low);
    putUint(out, TX_RANGES_AT + i * 6 + 3, 3, high);
  });
  settings.startLines.forEach((text, i) => {
    out.set(encodeText(text, LIMITS.STARTUP_LINE_LENGTH), START_LINES_AT[i]!);
  });
  putUint(out, SETTINGS_SIZE - 4, 4, crc32Ieee(out.subarray(0, SETTINGS_SIZE - 4)));
  return { bytes: out, rounded };
}

const STEPS_KHZ = [2.5, 5, 6.25, 10, 12.5, 20, 25, 50, 100, 1000] as const;

export interface VfoState {
  hz: number;
  channelMode: boolean;
  shiftHz: number;
  rxTone: RadioTone;
  txTone: RadioTone;
  /** 1-based. */
  channel: number;
  /** 1-based; 0 is all channels. */
  zone: number;
  stepKHz: number;
  multiMonitor: boolean;
}
/** How the radio was left. For looking at a backup; the computer can't write it. */
export interface WorkingState {
  sequence: number;
  vfoCount: number;
  /** 1-based. */
  pickedVfo: number;
  keyLock: boolean;
  fmReceiver: boolean;
  multiMonitor: boolean;
  volume: number;
  squelch: number;
  fmHz: number;
  vfos: VfoState[];
}

const stepOf = (raw: Uint8Array, vfo: number) => STEPS_KHZ[(u16(raw, 8) >> (vfo * 4)) & 0xf];

/** One value out of range spoils the copy. */
function workingStateIsUsable(raw: Uint8Array): boolean {
  const fm = u16(raw, 10);
  if (((raw[4]! >> 2) & 3) > (raw[4]! & 3)) return false;
  if (raw[5]! > 50 || raw[6]! > 9 || fm < 6400 || fm > 10800) return false;
  return [0, 1, 2, 3].every((i) => {
    const v = raw.subarray(12 + i * 12, 24 + i * 12);
    const tones = u24(v, 6);
    return (
      inBands((u24(v, 0) & 0x7fffff) * FREQUENCY_UNIT_HZ) &&
      decodeTone(tones & 0xfff) !== null &&
      decodeTone(tones >>> 12) !== null &&
      (v[11]! & 0x1f) <= LIMITS.ZONE_MAX &&
      stepOf(raw, i) !== undefined
    );
  });
}

export function decodeWorkingState(image: Uint8Array): WorkingState | null {
  let best: Uint8Array | null = null;
  const covered = new Uint8Array(2 + WORKING_STATE_SIZE - 4);
  covered.set(['V'.charCodeAt(0), FORMAT_MAJOR]);
  for (let i = 0; i < ADDRESS.WORKING_STATE_COPIES; i++) {
    const at = ADDRESS.WORKING_STATE + i * WORKING_STATE_SIZE;
    const raw = image.slice(at, at + WORKING_STATE_SIZE);
    covered.set(raw.subarray(0, 60), 2);
    if (u32(raw, 0) === NO_SEQUENCE || crc32Ieee(covered) !== u32(raw, 60)) continue;
    if (!workingStateIsUsable(raw)) continue;
    if (!best || u32(raw, 0) > u32(best, 0)) best = raw;
  }
  if (!best) return null;
  const raw = best;
  const bits = raw[4]!;
  return {
    sequence: u32(raw, 0),
    vfoCount: (bits & 3) + 1,
    pickedVfo: ((bits >> 2) & 3) + 1,
    keyLock: (bits & 0x20) !== 0,
    fmReceiver: (bits & 0x40) !== 0,
    multiMonitor: (bits & 0x80) !== 0,
    volume: raw[5]!,
    squelch: raw[6]!,
    fmHz: u16(raw, 10) * 10_000,
    vfos: Array.from({ length: 4 }, (_, i) => {
      const v = raw.subarray(12 + i * 12, 24 + i * 12);
      const tones = u24(v, 6);
      return {
        hz: (u24(v, 0) & 0x7fffff) * FREQUENCY_UNIT_HZ,
        channelMode: (v[2]! & 0x80) !== 0,
        shiftHz: ((u24(v, 3) << 8) >> 8) * FREQUENCY_UNIT_HZ,
        rxTone: decodeTone(tones & 0xfff)!,
        txTone: decodeTone(tones >>> 12)!,
        channel: v[10]! + 1,
        zone: v[11]! & 0x1f,
        stepKHz: stepOf(raw, i)!,
        multiMonitor: (v[9]! & 0x80) !== 0,
      };
    }),
  };
}

/**
 * An edit made on the radio that had not reached its place when the memory was read: the page address and its new
 * bytes, or `null`. Only pages of the tables count.
 */
export function decodeJournal(image: Uint8Array): { address: number; page: Uint8Array } | null {
  const record = image.slice(ADDRESS.JOURNAL_RECORD, ADDRESS.JOURNAL_RECORD + 16);
  if (decodeText(record.subarray(0, 4)) !== 'KTJ1' || !crcAtEndIsGood(record)) return null;
  const page = image.slice(ADDRESS.JOURNAL_PAGE, ADDRESS.JOURNAL_PAGE + PAGE_SIZE);
  if (crc32Ieee(page) !== u32(record, 8)) return null;
  const address = u16(record, 4);
  return TABLE_PAGE_ADDRESSES.includes(address) ? { address, page } : null;
}
