import { describe, expect, it } from 'vitest';
import {
  decodeHeader,
  decodeRadioPage,
  decodeSettings,
  decodeWorkingState,
  encodeSettings,
} from './blocks.ts';
import {
  FIXTURE_CHANNEL,
  FIXTURE_CHANNELS,
  FIXTURE_SETTINGS,
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
  makeHeader,
  putJournal,
  sealBlock,
  storedSettings,
} from './__fixtures__/syntheticImage.ts';
import { ForeignMemoryError, decodeMemory, tablesCrc } from './image.ts';
import { ADDRESS, TABLE_PAGE_ADDRESSES, putUint, recordCrc } from './layout.ts';
import {
  decodeChannel,
  decodeDtmf,
  decodeFmPreset,
  decodeZone,
  encodeChannel,
  encodeDtmf,
  encodeFmPreset,
  encodeTone,
  encodeZone,
} from './records.ts';
import { crc32Ieee } from '../../kit/checksums.ts';

const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
const bytes = (h: string) => Uint8Array.from(h.match(/../g)!, (v) => parseInt(v, 16));

/** The worked example of the format document: channel 4. */
const EXAMPLE = 'd09323506e2300404a150105000052563538204c6f6e672056616c6c6579362e';
const EXAMPLE_CHANNEL = {
  name: 'RV58 Long Valley',
  rxHz: 145_725_000,
  txHz: 145_125_000,
  rxTone: { kind: 'none' },
  txTone: { kind: 'ctcss', hz: 118.8 },
  transmitAllowed: true,
  power: 'mid',
  narrow: true,
  busyLock: 'off',
  scan: true,
  zones: [1, 3],
} as const;

describe('channel record', () => {
  it('decodes the documented example', () => {
    expect(decodeChannel(3, bytes(EXAMPLE))).toEqual({ state: 'ok', value: EXAMPLE_CHANNEL });
  });

  it('encodes the documented example', () => {
    expect(hex(encodeChannel(3, { ...EXAMPLE_CHANNEL, zones: [1, 3] }).bytes)).toBe(EXAMPLE);
  });

  it('calls a good record in the wrong place damaged', () => {
    expect(decodeChannel(4, bytes(EXAMPLE))).toMatchObject({ state: 'damaged' });
  });

  it('writes 00 in the transmit bits for receive only, and allows transmit on exactly 01', () => {
    const rxOnly = encodeChannel(0, { ...FIXTURE_CHANNEL, transmitAllowed: false }).bytes;
    expect(rxOnly[9]! & 3).toBe(0);
    const odd = encodeChannel(0, FIXTURE_CHANNEL).bytes;
    odd[9]! |= 3;
    expect(decodeChannel(0, reseal('C', 0, odd))).toMatchObject({
      value: { transmitAllowed: false },
    });
  });

  it('reports a frequency between two steps with what is stored instead', () => {
    expect(encodeChannel(0, FIXTURE_CHANNEL).rounded).toEqual([]);
    const { bytes: raw, rounded } = encodeChannel(0, {
      ...FIXTURE_CHANNEL,
      rxHz: 145_500_020,
      txHz: 145_500_040,
    });
    expect(rounded).toEqual([
      { what: 'receive', askedHz: 145_500_020, storedHz: 145_500_000 },
      { what: 'transmit', askedHz: 145_500_040, storedHz: 145_500_062.5 },
    ]);
    expect(decodeChannel(0, raw)).toMatchObject({
      value: { rxHz: 145_500_000, txHz: 145_500_062.5 },
    });
  });

  it('reads the fourth power as low and the fourth busy lock as carrier', () => {
    const raw = encodeChannel(0, FIXTURE_CHANNEL).bytes;
    raw[9]! |= 0x6c;
    expect(decodeChannel(0, reseal('C', 0, raw))).toMatchObject({
      state: 'ok',
      value: { power: 'low', busyLock: 'carrier' },
    });
  });

  it('ends a name at the first 0, and turns down other characters before it', () => {
    const raw = encodeChannel(0, { ...FIXTURE_CHANNEL, name: 'Abc' }).bytes;
    raw[14 + 5] = 0x9c;
    expect(decodeChannel(0, reseal('C', 0, raw))).toMatchObject({ value: { name: 'Abc' } });
    raw[14 + 1] = 0x9c;
    expect(decodeChannel(0, reseal('C', 0, raw))).toMatchObject({ state: 'damaged' });
  });

  it('reads a channel without a name', () => {
    const raw = encodeChannel(0, FIXTURE_CHANNEL).bytes;
    raw.fill(0, 14, 30);
    expect(decodeChannel(0, reseal('C', 0, raw))).toMatchObject({
      state: 'ok',
      value: { name: '' },
    });
  });

  it('checks the transmit frequency of a receive-only channel too', () => {
    const raw = encodeChannel(0, { ...FIXTURE_CHANNEL, transmitAllowed: false }).bytes;
    putUint(raw, 3, 3, 0);
    expect(decodeChannel(0, reseal('C', 0, raw))).toMatchObject({ state: 'damaged' });
  });

  it.each([
    [{ ...FIXTURE_CHANNEL, name: '' }],
    [{ ...FIXTURE_CHANNEL, name: 'Seventeen letters' }],
    [{ ...FIXTURE_CHANNEL, name: 'Café' }],
    [{ ...FIXTURE_CHANNEL, rxHz: 200_000_000 }],
    [{ ...FIXTURE_CHANNEL, txHz: 27_000_000 }],
    [{ ...FIXTURE_CHANNEL, zones: [17] }],
  ])('refuses to encode %o', (channel) => {
    expect(() => encodeChannel(0, channel)).toThrow(RangeError);
  });

  it('says what is wrong with a record whose checksum is good', () => {
    const band = encodeChannel(0, FIXTURE_CHANNEL).bytes;
    putUint(band, 0, 3, 1);
    expect(decodeChannel(0, reseal('C', 0, band))).toEqual({
      state: 'damaged',
      reason: 'its receive frequency is out of range',
    });
    const tone = encodeChannel(0, FIXTURE_CHANNEL).bytes;
    putUint(tone, 6, 3, 599);
    expect(decodeChannel(0, reseal('C', 0, tone))).toMatchObject({ state: 'damaged' });
  });
});

describe('tones', () => {
  it.each([
    [{ kind: 'none' as const }, 0],
    [{ kind: 'ctcss' as const, hz: 118.8 }, 0x4a4],
    [{ kind: 'dcs' as const, code: 23 }, 0xc13],
    [{ kind: 'dcs' as const, code: 23, polarity: 'I' as const }, 0xe13],
  ])('%o', (tone, wire) => expect(encodeTone(tone)).toBe(wire));

  it('refuses a DCS code that is not octal', () => {
    expect(() => encodeTone({ kind: 'dcs', code: 89 })).toThrow(RangeError);
  });
});

describe('zone, FM and DTMF records', () => {
  it('goes both ways', () => {
    expect(decodeZone(2, encodeZone(2, { name: 'Twelve chars' }))).toMatchObject({
      value: { name: 'Twelve chars' },
    });
    expect(decodeFmPreset(3, encodeFmPreset(3, { name: '', hz: 98_800_000 }))).toMatchObject({
      value: { name: '', hz: 98_800_000 },
    });
    expect(decodeDtmf(1, encodeDtmf(1, { name: 'x', digits: '0D*#9' }))).toMatchObject({
      value: { digits: '0D*#9' },
    });
  });

  it('puts the first DTMF digit in the low half', () => {
    expect(encodeDtmf(0, { name: '', digits: '1#' })[14]).toBe(0xf1);
  });

  it('reads an FM preset outside the band, and does not write one', () => {
    const raw = encodeFmPreset(0, { name: 'Odd', hz: 98_800_000 });
    putUint(raw, 12, 2, 12_005);
    putUint(raw, 14, 2, recordCrc('F', 0, raw));
    expect(decodeFmPreset(0, raw)).toEqual({
      state: 'ok',
      value: { name: 'Odd', hz: 120_050_000 },
    });
    expect(() => encodeFmPreset(0, { name: 'Odd', hz: 120_050_000 })).toThrow(RangeError);
  });

  it('refuses what the radio cannot hold', () => {
    expect(() => encodeFmPreset(0, { name: '', hz: 98_850_000 })).toThrow(RangeError);
    expect(() => encodeDtmf(0, { name: '', digits: '' })).toThrow(RangeError);
    expect(() => encodeZone(0, { name: 'Thirteen char' })).toThrow(RangeError);
  });
});

describe('settings', () => {
  it('goes both ways and takes the copy with the highest number', () => {
    expect(decodeSettings(buildMm9pdyImage())?.settings).toEqual(FIXTURE_SETTINGS);
  });

  it('reads a value out of range as its default', () => {
    const image = buildMm9pdyImage();
    const block = storedSettings(FIXTURE_SETTINGS, 9);
    block[8] = 200;
    image.set(sealBlock(block), ADDRESS.SETTINGS_COPIES[1]);
    expect(decodeSettings(image)?.settings.values.backlight).toBe(8);
    expect(decodeSettings(image)?.unknown).toEqual({
      values: [{ name: 'backlight', stored: 200 }],
      ranges: [],
      spare: [],
    });
  });

  it.each([
    ['backlight', 8, 1, 10],
    ['backlightTime', 9, 0, 60],
    ['beep', 10, 0, 1],
    ['transmitTimeout', 11, 1, 60],
    ['scanMode', 12, 0, 2],
    ['scanWait', 13, 5, 100],
    ['monitorHold', 14, 5, 100],
    ['tailSquelch', 15, 0, 1],
    ['autoKeyLock', 16, 0, 60],
    ['powerOn', 17, 0, 2],
    ['toneBurst', 18, 0, 3],
    ['scanListen', 19, 2, 60],
  ] as const)('keeps %s at byte %i, %i to %i, both ways', (name, at, min, max) => {
    const plain = encodeSettings(FIXTURE_SETTINGS).bytes;
    const withValue = (value: number) => ({
      ...FIXTURE_SETTINGS,
      values: { ...FIXTURE_SETTINGS.values, [name]: value },
    });
    for (const value of [min, max]) {
      const { bytes } = encodeSettings(withValue(value));
      expect(bytes[at]).toBe(value);
      // Nothing else moves but the CRC.
      const rest = bytes.slice(0, 124);
      rest[at] = plain[at]!;
      expect(rest).toEqual(plain.slice(0, 124));
      const image = buildMm9pdyImage();
      image.set(storedSettings(withValue(value), 9), ADDRESS.SETTINGS_COPIES[1]);
      expect(decodeSettings(image)).toMatchObject({
        settings: withValue(value),
        unknown: { values: [], ranges: [], spare: [] },
      });
    }
    for (const value of [min - 1, max + 1, min + 0.5, NaN]) {
      expect(() => encodeSettings(withValue(value))).toThrow(RangeError);
    }
  });

  it('puts the ranges and the start-up lines where the format has them', () => {
    const { bytes } = encodeSettings({
      ...FIXTURE_SETTINGS,
      transmitRanges: [
        { lowHz: 144e6, highHz: 146e6 },
        { lowHz: 430e6, highHz: 440e6 },
        { lowHz: 134e6, highHz: 134_000_062.5 },
        { lowHz: 450e6, highHz: 500e6 },
      ],
      startLines: ['MM9PDY', '1234567890123456'],
    });
    const u24At = (at: number) => bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16);
    expect([24, 27, 30, 33, 36, 39, 42, 45].map((at) => u24At(at) * 62.5)).toEqual([
      144e6, 146e6, 430e6, 440e6, 134e6, 134_000_062.5, 450e6, 500e6,
    ]);
    expect(String.fromCharCode(...bytes.subarray(48, 54))).toBe('MM9PDY');
    expect([...bytes.subarray(54, 64)]).toEqual(Array(10).fill(0));
    expect(String.fromCharCode(...bytes.subarray(64, 80))).toBe('1234567890123456');
    expect(() =>
      encodeSettings({
        ...FIXTURE_SETTINGS,
        transmitRanges: Array(5).fill({ lowHz: 144e6, highHz: 146e6 }),
      }),
    ).toThrow(/holds 4/);
    expect([
      ...encodeSettings({ ...FIXTURE_SETTINGS, transmitRanges: [] }).bytes.slice(24, 48),
    ]).toEqual(Array(24).fill(0));
  });

  it('reports ranges that are none and spare bytes that aren’t 0', () => {
    const image = buildMm9pdyImage();
    const block = storedSettings(FIXTURE_SETTINGS, 9);
    putUint(block, 30, 3, 146e6 / 62.5);
    putUint(block, 33, 3, 144e6 / 62.5);
    block[3] = 1;
    block[21] = 2;
    block[123] = 3;
    image.set(sealBlock(block), ADDRESS.SETTINGS_COPIES[1]);
    expect(decodeSettings(image)).toMatchObject({
      settings: FIXTURE_SETTINGS,
      unknown: {
        values: [],
        ranges: [{ lowHz: 146e6, highHz: 144e6 }],
        spare: [
          { at: 3, stored: 1 },
          { at: 21, stored: 2 },
          { at: 123, stored: 3 },
        ],
      },
    });
  });

  it('ignores a damaged copy and one with no number', () => {
    const image = buildMm9pdyImage();
    image[ADDRESS.SETTINGS_COPIES[0] + 60]! ^= 1;
    expect(decodeSettings(image)?.settings.startLines[0]).toBe('OLDER');
    image.set(storedSettings(FIXTURE_SETTINGS, 0xffffffff), ADDRESS.SETTINGS_COPIES[0]);
    expect(decodeSettings(image)?.settings.startLines[0]).toBe('OLDER');
  });

  it('takes the older copy when the newer is of another major version or has a bad line', () => {
    const other = storedSettings(FIXTURE_SETTINGS, 99);
    other[1] = 2;
    const badLine = storedSettings(FIXTURE_SETTINGS, 99);
    badLine[48] = 0x9c;
    for (const newer of [other, badLine]) {
      const image = buildMm9pdyImage();
      image.set(sealBlock(newer), ADDRESS.SETTINGS_COPIES[0]);
      expect(decodeSettings(image)?.settings.startLines[0]).toBe('OLDER');
      image.set(newer, ADDRESS.SETTINGS_COPIES[1]);
      expect(decodeSettings(image)).toBeNull();
    }
  });

  it('keeps spare bytes of a good block, and leaves the number to the radio', () => {
    const base = storedSettings(FIXTURE_SETTINGS, 7);
    base[90] = 0x55;
    const out = encodeSettings(FIXTURE_SETTINGS, sealBlock(base)).bytes;
    expect(out[90]).toBe(0x55);
    expect([...out.subarray(2, 8)]).toEqual([0, 0, 0, 0, 0, 0]);
    base[91] = 1;
    for (const bad of [base, new Uint8Array(128).fill(0xa5), new Uint8Array(128).fill(0xff)]) {
      expect(encodeSettings(FIXTURE_SETTINGS, bad)).toEqual(encodeSettings(FIXTURE_SETTINGS));
    }
  });

  it('writes back a transmit range that reaches outside the bands', () => {
    const transmitRanges = [{ lowHz: 100e6, highHz: 500e6 }];
    const block = storedSettings({ ...FIXTURE_SETTINGS, transmitRanges }, 9);
    const image = buildMm9pdyImage();
    image.set(block, ADDRESS.SETTINGS_COPIES[1]);
    const { settings } = decodeSettings(image)!;
    expect(settings.transmitRanges).toEqual(transmitRanges);
    expect(encodeSettings(settings).bytes.subarray(24, 48)).toEqual(block.subarray(24, 48));
  });

  it('refuses a transmit range that is none', () => {
    for (const range of [
      { lowHz: 146e6, highHz: 144e6 },
      { lowHz: 0, highHz: 146e6 },
      { lowHz: 144e6, highHz: 2 ** 24 * 62.5 },
      { lowHz: 144_000_010, highHz: 144_000_020 },
    ]) {
      expect(() => encodeSettings({ ...FIXTURE_SETTINGS, transmitRanges: [range] })).toThrow(
        RangeError,
      );
    }
  });

  it('does not take float noise for a frequency between two steps', () => {
    const noisy = { lowHz: 145_012_500.00000003, highHz: 145_999_999.99999997 };
    const halfHz = { lowHz: 144_000_062.5, highHz: 144_000_187.5 };
    const { bytes: raw, rounded } = encodeSettings({
      ...FIXTURE_SETTINGS,
      transmitRanges: [noisy, halfHz],
    });
    expect(rounded).toEqual([]);
    const image = buildMm9pdyImage();
    putUint(raw, 4, 4, 9);
    image.set(sealBlock(raw), ADDRESS.SETTINGS_COPIES[1]);
    expect(decodeSettings(image)?.settings.transmitRanges).toEqual([
      { lowHz: 145_012_500, highHz: 146_000_000 },
      halfHz,
    ]);
  });

  it('never widens a transmit range between two steps, and reports it', () => {
    const range = { lowHz: 144_000_010, highHz: 146_000_050 };
    const { rounded } = encodeSettings({ ...FIXTURE_SETTINGS, transmitRanges: [range] });
    expect(rounded).toEqual([
      { what: 'transmit-range-low', askedHz: range.lowHz, storedHz: 144_000_062.5 },
      { what: 'transmit-range-high', askedHz: range.highHz, storedHz: 146_000_000 },
    ]);
  });
});

describe('whole image', () => {
  it('decodes every table', () => {
    const memory = decodeMemory(buildMm9pdyImage());
    expect(memory.header).toMatchObject({ title: 'Made up', complete: true, minor: 0 });
    expect(Object.fromEntries(memory.channels.records)).toEqual(FIXTURE_CHANNELS);
    expect([...memory.zones.records.keys()]).toEqual([1, 2, 5]);
    expect(memory.fmPresets.records.get(2)).toEqual({ name: 'Music', hz: 98_800_000 });
    expect(memory.dtmf.records.get(8)).toEqual({ name: 'Link', digits: '12A#0' });
    expect(memory.radioPage?.trimsHz).toEqual({ rxVhf: -250, rxUhf: 0, txVhf: 0, txUhf: 3000 });
    expect(memory.journalApplied).toBe(false);
  });

  it('skips a damaged channel and keeps the rest', () => {
    const image = buildMm9pdyImage();
    image[ADDRESS.CHANNELS + 32 + 14]! ^= 1;
    const { channels } = decodeMemory(image);
    expect([...channels.records.keys()]).toEqual([1, 7, 256]);
    expect(channels.damaged).toEqual([{ number: 2, reason: 'its checksum is wrong' }]);
  });

  it('applies an unfinished edit from the journal without touching the image', () => {
    const image = buildMm9pdyImage();
    const page = image.slice(ADDRESS.CHANNELS, ADDRESS.CHANNELS + 64);
    page.set(encodeChannel(0, { ...FIXTURE_CHANNEL, name: 'Edited' }).bytes);
    putJournal(image, ADDRESS.CHANNELS, page);
    const before = image.slice();
    const memory = decodeMemory(image);
    expect(memory.journalApplied).toBe(true);
    expect(memory.channels.records.get(1)?.name).toBe('Edited');
    expect(image).toEqual(before);

    image[ADDRESS.JOURNAL_PAGE]! ^= 1;
    expect(decodeMemory(image).channels.records.get(1)?.name).toBe('Calling');
  });

  it.each([
    ['blank', buildBlankImage(), 'not-ours'],
    ['another firmware’s', buildForeignImage(), 'not-ours'],
    ['half loaded', buildMm9pdyImage({ header: { complete: false } }), 'half-loaded'],
    ['another major version', buildMm9pdyImage({ header: { major: 2 } }), 'other-version'],
  ])('refuses a memory that is %s', (_, image, reason) => {
    let caught: unknown;
    try {
      decodeMemory(image);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ForeignMemoryError);
    expect((caught as ForeignMemoryError).reason).toBe(reason);
  });

  it('takes the older radio page when the newer is of another major version', () => {
    const image = buildMm9pdyImage();
    const at = ADDRESS.RADIO_PAGE_COPIES[0];
    const newer = image.slice(at, at + 64);
    newer[1] = 2;
    putUint(newer, 4, 4, 99);
    putUint(newer, 12, 2, 1);
    image.set(sealBlock(newer), ADDRESS.RADIO_PAGE_COPIES[1]);
    expect(decodeRadioPage(image)?.trimsHz.rxVhf).toBe(-250);
  });

  it('checks a header’s channel table and title, not its other counts', () => {
    const newest = (change: (raw: Uint8Array) => void) => {
      const image = buildMm9pdyImage();
      image.set(makeHeader({ sequence: 1, title: 'Older' }), ADDRESS.HEADER_COPIES[0]);
      const raw = makeHeader({ sequence: 9, title: 'Newer' });
      change(raw);
      image.set(sealBlock(raw), ADDRESS.HEADER_COPIES[1]);
      const head = decodeHeader(image);
      return head.state === 'ok' ? head.header.title : head.state;
    };
    expect(newest(() => {})).toBe('Newer');
    expect(newest((raw) => raw.set([1, 2, 3], 20))).toBe('Newer');
    for (const [at, value] of [
      [16, 1],
      [18, 16],
      [19, 0],
      [19, 17],
      [24, 0x9c],
    ] as const) {
      expect(newest((raw) => (raw[at] = value))).toBe('Older');
    }
  });

  it('reads as many characters of a channel name as the header says', () => {
    const { channels } = decodeMemory(buildMm9pdyImage({ header: { nameLength: 4 } }));
    expect(channels.records.get(1)?.name).toBe('Call');
  });

  it('reads a higher minor version', () => {
    expect(decodeMemory(buildMm9pdyImage({ header: { minor: 3 } })).header.minor).toBe(3);
  });

  it('reads no radio page or working state where there is none', () => {
    expect(decodeRadioPage(buildBlankImage())).toBeNull();
    expect(decodeWorkingState(buildBlankImage())).toBeNull();
    expect(decodeHeader(buildBlankImage())).toEqual({ state: 'none' });
  });

  function workingState(sequence: number, volume: number): Uint8Array {
    const s = new Uint8Array(64);
    putUint(s, 0, 4, sequence);
    s.set([0x25, volume, 3], 4);
    s[8] = 0x24;
    putUint(s, 10, 2, 9880);
    for (let vfo = 0; vfo < 4; vfo++) putUint(s, 12 + vfo * 12, 3, 145_500_000 / 62.5);
    putUint(s, 12, 3, (145_500_000 / 62.5) | 0x800000);
    putUint(s, 15, 3, 0x1000000 - 9600);
    s[22] = 6;
    s[23] = 2;
    return sealState(s);
  }
  function sealState(s: Uint8Array): Uint8Array {
    putUint(s, 60, 4, crc32Ieee(Uint8Array.of(0x56, 1, ...s.subarray(0, 60))));
    return s;
  }

  it.each([
    ['volume', 5, 51],
    ['squelch', 6, 10],
    ['picked VFO', 4, 0x08],
    ['FM frequency', 11, 0xff],
    ['tuning step', 8, 0x2a],
    ['frequency of an unused VFO', 12 + 36, 0xff],
    ['zone', 23, 17],
    ['receive tone', 18, 1],
    ['transmit tone', 19, 0x10],
  ])('takes the older working state when the newer has a bad %s', (what, at, value) => {
    const image = buildMm9pdyImage();
    const newer = workingState(9, 13);
    newer[at] = value;
    if (what.startsWith('frequency')) newer.fill(0xff, at, at + 3);
    image.set(workingState(8, 12), ADDRESS.WORKING_STATE);
    image.set(sealState(newer), ADDRESS.WORKING_STATE + 64);
    expect(decodeWorkingState(image)?.sequence).toBe(8);
  });

  it('decodes the newest working state', () => {
    const image = buildMm9pdyImage();
    image.set(workingState(8, 12), ADDRESS.WORKING_STATE);
    image.set(workingState(9, 13), ADDRESS.WORKING_STATE + 64);
    expect(decodeWorkingState(image)).toMatchObject({
      sequence: 9,
      vfoCount: 2,
      pickedVfo: 2,
      keyLock: true,
      volume: 13,
      squelch: 3,
      fmHz: 98_800_000,
      vfos: [
        {
          hz: 145_500_000,
          channelMode: true,
          shiftHz: -600_000,
          channel: 7,
          zone: 2,
          stepKHz: 12.5,
        },
        { stepKHz: 6.25 },
        {},
        {},
      ],
    });
  });

  it('has 140 pages in a load and one CRC over them', () => {
    expect(TABLE_PAGE_ADDRESSES).toHaveLength(140);
    const image = buildMm9pdyImage();
    const joined = Uint8Array.of(
      ...image.subarray(0x300, 0x600),
      ...image.subarray(0x1000, 0x3000),
    );
    expect(tablesCrc(image)).toBe(crc32Ieee(joined));
    expect(makeHeader({ sequence: 1 })).toHaveLength(64);
  });
});

function reseal(kind: 'C', index: number, record: Uint8Array): Uint8Array {
  putUint(record, record.length - 2, 2, recordCrc(kind, index, record));
  return record;
}
