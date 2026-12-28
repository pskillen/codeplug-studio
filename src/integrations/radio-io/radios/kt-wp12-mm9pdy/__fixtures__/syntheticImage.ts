/** Memory images made up in Studio. Nothing here comes from a radio, the calibration included. */
import {
  defaultSettingValues,
  type RadioSettings,
} from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import { KT_WP12_MM9PDY_LIMITS as LIMITS } from '@core/radios/qyt/kt-wp12-mm9pdy/limits.ts';
import { crc32Ieee } from '../../../kit/checksums.ts';
import { encodeSettings } from '../blocks.ts';
import {
  ADDRESS,
  CHANNEL_SIZE,
  DTMF_SIZE,
  FM_PRESET_SIZE,
  HEADER_SIZE,
  IMAGE_SIZE,
  RADIO_PAGE_SIZE,
  SETTINGS_SIZE,
  ZONE_SIZE,
  encodeText,
  putUint,
  u32,
} from '../layout.ts';
import {
  encodeChannel,
  encodeDtmf,
  encodeFmPreset,
  encodeZone,
  type ChannelRecord,
} from '../records.ts';

/** Where the calibration check looks. The bytes these images have there are made up. */
export const MADE_UP_CALIBRATION = { start: 0x3c00, end: 0x3e00 };

/** Put the CRC-32 at the end of a block. */
export function sealBlock(block: Uint8Array): Uint8Array {
  putUint(block, block.length - 4, 4, crc32Ieee(block.subarray(0, block.length - 4)));
  return block;
}

export function makeHeader(opts: {
  sequence: number;
  complete?: boolean;
  major?: number;
  minor?: number;
  nameLength?: number;
  title?: string;
  writtenAt?: number;
}): Uint8Array {
  const h = new Uint8Array(HEADER_SIZE);
  h.set([0x48, opts.major ?? 1, opts.minor ?? 0, (opts.complete ?? true) ? 0x5a : 0xa5]);
  putUint(h, 4, 4, opts.sequence);
  h.set(encodeText('KT12-MEM', 8), 8);
  putUint(h, 16, 2, LIMITS.CHANNEL_MAX);
  h.set(
    [
      CHANNEL_SIZE,
      opts.nameLength ?? LIMITS.NAME_LENGTH,
      LIMITS.ZONE_MAX,
      LIMITS.FM_PRESET_MAX,
      LIMITS.DTMF_MEMORY_MAX,
    ],
    18,
  );
  h.set(encodeText(opts.title ?? 'Made up', 16), 24);
  putUint(h, 40, 4, opts.writtenAt ?? 1_800_000_000);
  return sealBlock(h);
}

export const FIXTURE_CHANNEL: ChannelRecord = {
  name: 'Calling',
  rxHz: 145_500_000,
  txHz: 145_500_000,
  rxTone: { kind: 'none' },
  txTone: { kind: 'none' },
  transmitAllowed: true,
  power: 'high',
  narrow: true,
  busyLock: 'off',
  scan: true,
  zones: [2],
};

export const FIXTURE_CHANNELS: Record<number, ChannelRecord> = {
  1: FIXTURE_CHANNEL,
  2: {
    ...FIXTURE_CHANNEL,
    name: 'Hill repeater',
    rxHz: 145_725_000,
    txHz: 145_125_000,
    rxTone: { kind: 'ctcss', hz: 88.5 },
    txTone: { kind: 'dcs', code: 23, polarity: 'I' },
    power: 'mid',
    zones: [1, 2],
  },
  7: {
    ...FIXTURE_CHANNEL,
    name: 'Listen only',
    rxHz: 433_500_000,
    txHz: 433_500_000,
    transmitAllowed: false,
    power: 'low',
    narrow: false,
    busyLock: 'carrier',
    scan: false,
    zones: [],
  },
  256: { ...FIXTURE_CHANNEL, name: 'The last one', zones: [16] },
};

export const FIXTURE_SETTINGS: RadioSettings = {
  values: { ...defaultSettingValues(), backlight: 3 },
  transmitRanges: [{ lowHz: 144_000_000, highHz: 146_000_000 }],
  startLines: ['TEST RADIO', ''],
};

/** Settings as stored: the block for the cable, with the radio's own number and CRC. */
export function storedSettings(settings: RadioSettings, sequence: number): Uint8Array {
  const block = encodeSettings(settings).bytes;
  putUint(block, 4, 4, sequence);
  return sealBlock(block);
}

/** The page that belongs to one radio, with a calibration check over `calibrationCrc`. */
export function makeRadioPage(calibrationCrc: number, sequence = 1): Uint8Array {
  const radioPage = new Uint8Array(RADIO_PAGE_SIZE);
  radioPage.set([0x52, 1]);
  putUint(radioPage, 4, 4, sequence);
  putUint(radioPage, 8, 4, calibrationCrc);
  putUint(radioPage, 12, 2, 0x10000 - 4);
  putUint(radioPage, 18, 2, 48);
  return sealBlock(radioPage);
}

export function buildMm9pdyImage(opts?: {
  header?: Partial<Parameters<typeof makeHeader>[0]>;
  /** Default `good`. */
  check?: 'good' | 'none' | 'differs';
}): Uint8Array {
  const image = new Uint8Array(IMAGE_SIZE).fill(0xff);
  image.set(makeHeader({ sequence: 3, title: 'Older' }), ADDRESS.HEADER_COPIES[0]);
  image.set(makeHeader({ sequence: 4, ...opts?.header }), ADDRESS.HEADER_COPIES[1]);

  const calibration = image.subarray(MADE_UP_CALIBRATION.start, MADE_UP_CALIBRATION.end);
  for (let i = 0; i < calibration.length; i++) calibration[i] = (i * 7) & 0xff;
  if (opts?.check !== 'none') {
    const crc = opts?.check === 'differs' ? 1 : crc32Ieee(calibration);
    image.set(makeRadioPage(crc), ADDRESS.RADIO_PAGE_COPIES[0]);
  }

  image.set(storedSettings(FIXTURE_SETTINGS, 2), ADDRESS.SETTINGS_COPIES[0]);
  image.set(
    storedSettings({ ...FIXTURE_SETTINGS, startLines: ['OLDER', ''] }, 1),
    ADDRESS.SETTINGS_COPIES[1],
  );
  image.set(encodeZone(0, { name: 'Local' }), ADDRESS.ZONES);
  image.set(encodeZone(1, { name: '' }), ADDRESS.ZONES + ZONE_SIZE);
  image.set(encodeZone(4, { name: 'Unused' }), ADDRESS.ZONES + 4 * ZONE_SIZE);
  image.set(
    encodeFmPreset(1, { name: 'Music', hz: 98_800_000 }),
    ADDRESS.FM_PRESETS + FM_PRESET_SIZE,
  );
  image.set(encodeDtmf(7, { name: 'Link', digits: '12A#0' }), ADDRESS.DTMF + 7 * DTMF_SIZE);
  for (const [number, channel] of Object.entries(FIXTURE_CHANNELS)) {
    const index = Number(number) - 1;
    image.set(encodeChannel(index, channel).bytes, ADDRESS.CHANNELS + index * CHANNEL_SIZE);
  }
  return image;
}

/** A memory in some other firmware's layout: bytes that mean nothing here. */
export function buildForeignImage(): Uint8Array {
  return Uint8Array.from({ length: IMAGE_SIZE }, (_, i) => (i * 31 + (i >> 8)) & 0xff);
}

/** The same radio with something else in its memory: `image` up to 30FF, and `radio` from 3100 on. */
export function onRadio(image: Uint8Array, radio: Uint8Array): Uint8Array {
  const both = image.slice();
  both.set(radio.subarray(0x3100), 0x3100);
  return both;
}

export function buildBlankImage(): Uint8Array {
  return new Uint8Array(IMAGE_SIZE).fill(0xff);
}

/** Leave an unfinished edit of the page at `address` in the journal. */
export function putJournal(image: Uint8Array, address: number, page: Uint8Array): void {
  image.set(page, ADDRESS.JOURNAL_PAGE);
  const record = new Uint8Array(16);
  record.set(encodeText('KTJ1', 4));
  putUint(record, 4, 2, address);
  putUint(record, 8, 4, crc32Ieee(page));
  image.set(sealBlock(record), ADDRESS.JOURNAL_RECORD);
}

export const settingsNumber = (image: Uint8Array): number =>
  Math.max(
    ...ADDRESS.SETTINGS_COPIES.map((at) => {
      const block = image.subarray(at, at + SETTINGS_SIZE);
      const number = u32(block, 4);
      return block[0] === 0x53 && number !== 0xffffffff ? number : 0;
    }),
  );
