import { describe, expect, it } from 'vitest';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import {
  FIXTURE_CHANNEL,
  FIXTURE_SETTINGS,
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
  makeHeader,
  putJournal,
} from './__fixtures__/syntheticImage.ts';
import { decodeSettings } from './blocks.ts';
import { powerFromPercent } from './channelDto.ts';
import { decodeMemory, tablesCrc } from './image.ts';
import { ADDRESS, TABLE_PAGE_ADDRESSES, isBlank, putUint, recordCrc } from './layout.ts';
import { buildLoad } from './loadImage.ts';
import { encodeChannel, encodeFmPreset } from './records.ts';

function dto(slotIndex: number, over: Partial<RadioChannelDto> = {}): RadioChannelDto {
  return {
    slotIndex,
    empty: false,
    wireName: `GB3AA ${slotIndex}`,
    rxHz: 145_500_000,
    txHz: 145_500_000,
    rxTone: { kind: 'none' },
    txTone: { kind: 'none' },
    powerPercent: 50,
    bandwidth: 'NFM',
    scanAdd: true,
    ...over,
  };
}
const CHANNELS = [
  dto(1),
  dto(3, {
    rxHz: 433_500_000,
    txHz: 434_500_000,
    rxTone: { kind: 'ctcss', hz: 88.5 },
    txTone: { kind: 'dcs', code: 23, polarity: 'I' },
    bandwidth: 'FM',
    scanAdd: false,
    rxOnly: true,
    powerPercent: null,
  }),
];
const ZONES = [
  { wireName: 'Local', channelNumbers: [3, 1] },
  { wireName: 'UHF', channelNumbers: [3] },
];

function load(over: Partial<Parameters<typeof buildLoad>[0]> = {}) {
  const got = buildLoad({
    channels: CHANNELS,
    zones: ZONES,
    radioImage: buildMm9pdyImage(),
    memory: 'good',
    ...over,
  });
  return { ...got, texts: got.findings.map(formatExportWarning) };
}
/** Decode a load as if the radio had finished it. */
function decoded(image: Uint8Array) {
  const done = image.slice();
  done.set(makeHeader({ sequence: 900 }), ADDRESS.HEADER_COPIES[0]);
  return decodeMemory(done);
}

describe('buildLoad', () => {
  it('makes every page of the tables and nothing else, with their CRC', () => {
    const before = buildMm9pdyImage();
    const { pages, image, tablesCrc: crc } = load({ radioImage: before });
    expect(pages.map((p) => p.address)).toEqual([...TABLE_PAGE_ADDRESSES]);
    expect(pages).toHaveLength(140);
    expect(crc).toBe(tablesCrc(image));
    const changed = [...image.keys()].filter((i) => image[i] !== before[i]);
    expect(changed.every((i) => (i >= 0x300 && i < 0x600) || (i >= 0x1000 && i < 0x3000))).toBe(
      true,
    );
    for (const { address, bytes } of pages) {
      expect(bytes).toEqual(image.slice(address, address + 64));
    }
  });

  it('writes the channels and zones of the build, and no others', () => {
    const memory = decoded(load().image);
    expect([...memory.channels.records.keys()]).toEqual([1, 3]);
    expect(memory.channels.records.get(1)).toMatchObject({
      name: 'GB3AA 1',
      power: 'mid',
      narrow: true,
      scan: true,
      transmitAllowed: true,
      zones: [1],
    });
    expect(memory.channels.records.get(3)).toMatchObject({
      txHz: 434_500_000,
      rxTone: { kind: 'ctcss', hz: 88.5 },
      txTone: { kind: 'dcs', code: 23, polarity: 'I' },
      power: 'high',
      narrow: false,
      scan: false,
      transmitAllowed: false,
      zones: [1, 2],
    });
    expect([...memory.zones.records.values()].map((z) => z.name)).toEqual(['Local', 'UHF']);
  });

  it.each([
    [100, 'high'],
    [50, 'mid'],
    [20, 'low'],
    [null, 'high'],
    [1, 'low'],
  ])('sends %s percent as %s', (percent, power) => {
    expect(powerFromPercent(percent)).toBe(power);
  });

  describe('FM presets and DTMF memories', () => {
    const memories = (image: Uint8Array) => {
      const { fmPresets, dtmf } = decoded(image);
      return [[...fmPresets.records], [...dtmf.records]];
    };
    const KEPT = [
      [[2, { name: 'Music', hz: 98_800_000 }]],
      [[8, { name: 'Link', digits: '12A#0' }]],
    ];

    it('are kept from a good memory, spare bytes included', () => {
      const radioImage = buildMm9pdyImage();
      const record = radioImage.subarray(ADDRESS.DTMF + 7 * 32, ADDRESS.DTMF + 8 * 32);
      record[13] = 0x5c;
      putUint(record, 30, 2, recordCrc('D', 7, record));
      const got = load({ radioImage });
      expect(memories(got.image)).toEqual(KEPT);
      expect(got.image.slice(0x400, 0x600)).toEqual(radioImage.slice(0x400, 0x600));
    });

    it('are kept from a half-loaded memory when their own checksum is good, and named when not', () => {
      const radioImage = buildMm9pdyImage({ header: { complete: false } });
      radioImage[ADDRESS.DTMF + 7 * 32]! ^= 1;
      const got = load({ radioImage, memory: 'half-loaded' });
      expect(memories(got.image)).toEqual([KEPT[0], []]);
      expect(got.texts).toContainEqual(
        expect.stringMatching(/^Damaged DTMF memories in the radio are left out: 8 \(its checksum/),
      );
    });

    it.each(['blank', 'unknown', 'other-version'] as const)(
      'are empty over a memory that is %s, whatever its bytes look like',
      (memory) => {
        const got = load({ memory });
        expect(isBlank(got.image.subarray(0x400, 0x600))).toBe(true);
      },
    );
  });

  describe('settings', () => {
    it.each([
      ['good', {}],
      ['half-loaded', { complete: false }],
    ] as const)('stay the radio’s own when its memory is %s', (memory, header) => {
      const radioImage = buildMm9pdyImage({ header });
      const { settings, texts } = load({ memory, radioImage });
      const slot = new Uint8Array(0x4000).fill(0xff);
      slot.set(settings, ADDRESS.SETTINGS_COPIES[0]);
      expect(decodeSettings(slot)?.settings).toEqual(FIXTURE_SETTINGS);
      expect(texts).toContainEqual(expect.stringMatching(/keeps its own settings.*144 to 146 MHz/));
    });

    it.each([
      [
        'damaged',
        'good',
        () => {
          const image = buildMm9pdyImage();
          image[ADDRESS.SETTINGS_COPIES[0] + 9]! ^= 1;
          image[ADDRESS.SETTINGS_COPIES[1] + 9]! ^= 1;
          return image;
        },
      ],
      ['in a memory that isn’t ours', 'unknown', () => buildMm9pdyImage()],
      ['blank', 'blank', buildBlankImage],
    ] as const)('are the defaults when the radio’s are %s', (_, memory, make) => {
      const { settings, texts } = load({ memory, radioImage: make() });
      const slot = new Uint8Array(0x4000).fill(0xff);
      slot.set(settings, ADDRESS.SETTINGS_COPIES[0]);
      expect(decodeSettings(slot)?.settings).toMatchObject({
        transmitRanges: [
          { lowHz: 144_000_000, highHz: 146_000_000 },
          { lowHz: 430_000_000, highHz: 440_000_000 },
        ],
        startLines: ['', ''],
      });
      expect(texts).toContainEqual(
        expect.stringMatching(/no good settings.*144 to 146 MHz and 430/),
      );
    });
  });

  it('writes spare bits as 0, whatever the record at that number had', () => {
    const radioImage = buildMm9pdyImage();
    const channel = radioImage.subarray(ADDRESS.CHANNELS, ADDRESS.CHANNELS + 32);
    channel[9]! |= 0x80;
    channel[10]! |= 0xf0;
    channel[13] = 0x5c;
    putUint(channel, 30, 2, recordCrc('C', 0, channel));
    const zone = radioImage.subarray(ADDRESS.ZONES, ADDRESS.ZONES + 16);
    zone[12] = 0x5c;
    putUint(zone, 14, 2, recordCrc('Z', 0, zone));
    expect(decodeMemory(radioImage).channels.records.has(1)).toBe(true);
    const { image } = load({ radioImage });
    expect(image[ADDRESS.CHANNELS + 9]! & 0x80).toBe(0);
    expect(image[ADDRESS.CHANNELS + 10]! & 0xfe).toBe(0);
    expect(image[ADDRESS.CHANNELS + 13]).toBe(0);
    expect(image[ADDRESS.ZONES + 12]).toBe(0);
  });

  it('takes an edit still in the journal', () => {
    const radioImage = buildMm9pdyImage();
    const page = radioImage.slice(ADDRESS.FM_PRESETS, ADDRESS.FM_PRESETS + 64);
    page.set(encodeFmPreset(1, { name: 'Newer', hz: 90_000_000 }), 16);
    putJournal(radioImage, ADDRESS.FM_PRESETS, page);
    const sent = load({ radioImage }).image.slice(ADDRESS.FM_PRESETS, ADDRESS.FM_PRESETS + 64);
    // The page itself: decoding a whole memory would apply the journal by itself.
    expect(sent).toEqual(page);
  });

  it('names what will only receive, what is rounded, and what is left out', () => {
    const { texts, image } = load({
      channels: [
        dto(1, { txHz: 147_000_000 }),
        dto(2, { txHz: 180_000_000 }),
        dto(3, { rxHz: 145_500_020 }),
        dto(4, { rxHz: 200_000_000 }),
        dto(5, { rxTone: { kind: 'ctcss', hz: 300 } }),
        dto(6, { txHz: 147_000_000, rxOnly: true }),
        dto(300),
      ],
      zones: [{ wireName: 'All', channelNumbers: [1, 2, 3, 4, 5, 6] }],
    });
    const { records } = decoded(image).channels;
    expect([...records.keys()]).toEqual([1, 2, 3, 6]);
    // The channel keeps its transmit frequency: a wider range set on the radio makes it work.
    expect(records.get(1)).toMatchObject({ transmitAllowed: true, txHz: 147_000_000 });
    expect(records.get(2)).toMatchObject({ transmitAllowed: false });
    const problems = texts.join('\n');
    expect(problems).toMatch(/only receive.*transmit ranges: Channel 1 "GB3AA 1"\./);
    expect(problems).toMatch(/outside the radio’s bands: Channel 2 "GB3AA 2"\./);
    expect(problems).toMatch(/Channel 3 .*145\.50002 MHz is stored as 145\.500 MHz/);
    expect(problems).toMatch(/Channel 4 .*left out: its receive frequency/);
    expect(problems).toMatch(/Channel 5 .*left out: CTCSS/);
    expect(problems).toMatch(/Channel 300 .*left out: the radio holds/);
    expect(problems).toMatch(
      /Zone "All" loses channels that aren’t written: 4 "GB3AA 4", 5 "GB3AA 5"\./,
    );
  });

  it('sends busy lock as a lock on a busy channel, never on tone', () => {
    const { records } = decoded(
      load({ channels: [dto(1, { busyLock: true }), dto(2, { busyLock: false }), dto(3)] }).image,
    ).channels;
    expect([1, 2, 3].map((n) => records.get(n)?.busyLock)).toEqual(['carrier', 'off', 'off']);
  });

  it('names the radio’s channels that lose busy lock by tone, and only those', () => {
    const radioImage = buildMm9pdyImage();
    // Channel 7 has busy lock on a busy channel, which a build can say.
    expect(load({ radioImage }).texts.join()).not.toMatch(/busy lock/i);
    for (const [index, name] of [
      [6, 'Listen only'],
      [8, 'Other'],
    ] as const) {
      const record = encodeChannel(index, { ...FIXTURE_CHANNEL, name, busyLock: 'tone' }).bytes;
      radioImage.set(record, ADDRESS.CHANNELS + index * 32);
    }
    expect(load({ radioImage }).texts).toContainEqual(
      expect.stringMatching(/Busy lock by tone.*have it now: 7 "Listen only", 9 "Other"\./),
    );
  });

  it('stops when the radio and Studio disagree about the memory', () => {
    expect(() => load({ radioImage: buildForeignImage() })).toThrow(/Studio can’t read it/);
  });
});
