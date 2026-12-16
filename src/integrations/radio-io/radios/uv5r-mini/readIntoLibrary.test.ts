import { describe, expect, it, vi } from 'vitest';
import {
  crc16Xmodem,
  UV5RMINI_UNKNOWN_FORMAT_REFUSAL,
} from '@core/radios/baofeng/uv-5r-mini/radioReport.ts';
import { radioTargetIdForProfile } from '@core/radio-targets/catalog.ts';
import { needsFirmwareAnswer, withFirmwareChoice } from '../../readIntoLibrary.ts';
import { FAKE_DEVICE } from '../../transport/ble/__fixtures__/fakeGattBackend.ts';
import { openBlePipe } from '../../transport/ble/blePipe.ts';
import type { MemoryMap } from '../../types.ts';
import { createFakeMiniGatt } from './__fixtures__/fakeMiniGatt.ts';
import { createFakeOpenGatt } from './__fixtures__/fakeOpenGatt.ts';
import { UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK } from './bleLinks.ts';
import { UV5R_MINI_DESCRIPTOR } from './descriptor.ts';
import { encodeUv5rMiniZoneTable, encodeUv5rMiniZoneWrite } from './modData/index.ts';
import { encodeSyntheticRecord, SYNTHETIC_RECORDS } from './__fixtures__/realisticPriorImage.ts';
import { FakeMiniRadio } from './__fixtures__/fakeMiniRadio.ts';
import { Uv5rMiniProtocol } from './protocol.ts';
import { uv5rMiniFirmwareHint } from './firmwareDetect.ts';
import { analogModeForMiniRx, readUv5rMiniIntoLibrary } from './readIntoLibrary.ts';

const report = Uint8Array.from(
  '4d4d3952020000000040090000a0060000400900341200006d6d397064792d4c322d302e322e302d72632e31000000004e52460056302e323756312e3720dd1a'
    .match(/../g)!
    .map((byte) => parseInt(byte, 16)),
);

function populateChannels(pipe: FakeMiniRadio) {
  const records = [
    { ...SYNTHETIC_RECORDS[0]!, slot: 1, name: 'AIR', rxHz: 118_100_000, tx: 145_500_000 },
    { ...SYNTHETIC_RECORDS[1]!, slot: 3 },
    { ...SYNTHETIC_RECORDS[4]!, slot: 4 },
  ];
  for (const record of records)
    pipe.flash.set(encodeSyntheticRecord(record), (record.slot - 1) * 32);
}

async function readPipe(pipe: FakeMiniRadio) {
  const radio = new Uv5rMiniProtocol();
  await radio.connect(pipe, { handshake: 'none' });
  pipe.writes.length = 0;
  return readUv5rMiniIntoLibrary({ radio, pipe, descriptor: UV5R_MINI_DESCRIPTOR }, {});
}

describe('Mini library read', () => {
  it.each([
    [107999999, 'fm'],
    [108000000, 'am'],
    [118100000, 'am'],
    [135999999, 'am'],
    [136000000, 'fm'],
    [145500000, 'fm'],
  ] as const)('infers %s Hz as %s', (hz, mode) => {
    expect(analogModeForMiniRx(hz)).toBe(mode);
  });
  it('reads in session order and passes occupied channels through', async () => {
    const radio = new Uv5rMiniProtocol();
    const order: string[] = [];
    const image = {} as MemoryMap;
    vi.spyOn(radio, 'download').mockImplementation(async () => {
      order.push('download');
      return image;
    });
    vi.spyOn(radio, 'detectFirmware').mockImplementation(async () => {
      order.push('detect');
      return { kind: 'mm9pdy', evidence: 'zone-table' };
    });
    vi.spyOn(radio, 'readZones').mockImplementation(async () => {
      order.push('zones');
      return { kind: 'zones', zones: [], memberOrderFromRadio: false, scanSetsFromRadio: false };
    });
    vi.spyOn(radio, 'decodeChannels').mockImplementation(() => {
      order.push('decode');
      return [
        {
          slotIndex: 1,
          empty: false,
          wireName: 'AIR',
          rxHz: 118100000,
          txHz: 145500000,
          rxTone: { kind: 'none' },
          txTone: { kind: 'none' },
          powerPercent: 100,
          bandwidth: 'FM',
        },
      ];
    });
    const session = { radio, pipe: new FakeMiniRadio(), descriptor: UV5R_MINI_DESCRIPTOR };
    const result = await readUv5rMiniIntoLibrary(session, {});
    expect(order).toEqual(['download', 'detect', 'zones', 'decode']);
    expect(result.channels[0].analogMode).toBe('am');
    expect(result.notes).toHaveLength(2);
  });
  it('reads stock over the fake pipe without write frames', async () => {
    const pipe = new FakeMiniRadio();
    const radio = new Uv5rMiniProtocol();
    await radio.connect(pipe, { handshake: 'none' });
    pipe.writes.length = 0;
    const result = await readUv5rMiniIntoLibrary(
      { radio, pipe, descriptor: UV5R_MINI_DESCRIPTOR },
      {},
    );
    expect(result.profileId).toBe('radio-io-uv5r-mini');
    expect(result.firmwareLabel).toBe('Stock firmware');
    expect(result.zones).toEqual([]);
    expect(result.notes).toEqual([]);
    expect(pipe.rAddresses().slice(-2)).toEqual([0xc000, 0xefc0]);
    expect(pipe.wAddresses()).toEqual([]);
  });
  it('reads MM9PDY zone order and scan set over the fake pipe', async () => {
    const pipe = new FakeMiniRadio();
    pipe.flash.set(
      encodeUv5rMiniZoneWrite({
        zones: [{ name: 'Test', slotIndexes: [40, 3, 7], scanSlotIndexes: [40, 7] }],
      }).sector,
      0xc000,
    );
    const radio = new Uv5rMiniProtocol();
    await radio.connect(pipe, { handshake: 'none' });
    pipe.writes.length = 0;
    const result = await readUv5rMiniIntoLibrary(
      { radio, pipe, descriptor: UV5R_MINI_DESCRIPTOR },
      {},
    );
    expect(result.profileId).toBe('radio-io-uv5r-mini-mm9pdy');
    expect(result.zones).toEqual([
      { wireName: 'Test', channelNumbers: [41, 4, 8], scanChannelNumbers: [41, 8] },
    ]);
    expect(result.notes).toEqual([]);
    expect(pipe.rAddresses().slice(-66, -64)).toEqual([0xc000, 0xefc0]);
    expect(pipe.wAddresses()).toEqual([]);
  });
  it('reports an unreadable MM9PDY zone table', async () => {
    const radio = new Uv5rMiniProtocol();
    vi.spyOn(radio, 'download').mockResolvedValue({} as MemoryMap);
    vi.spyOn(radio, 'detectFirmware').mockResolvedValue({ kind: 'mm9pdy', evidence: 'zone-table' });
    vi.spyOn(radio, 'readZones').mockResolvedValue({ kind: 'none', reason: 'invalid' });
    vi.spyOn(radio, 'decodeChannels').mockReturnValue([]);
    const result = await readUv5rMiniIntoLibrary(
      { radio, pipe: new FakeMiniRadio(), descriptor: UV5R_MINI_DESCRIPTOR },
      {},
    );
    expect(result.zones).toEqual([]);
    expect(result.notes).toEqual([
      'The radio reports MM9PDY firmware but has no readable zone table: no zones were read.',
    ]);
  });
  it('refuses unsupported firmware before decoding', async () => {
    const radio = new Uv5rMiniProtocol();
    vi.spyOn(radio, 'download').mockResolvedValue({} as MemoryMap);
    vi.spyOn(radio, 'detectFirmware').mockResolvedValue({
      kind: 'unsupported',
      reason: 'unsupported',
    });
    await expect(
      readUv5rMiniIntoLibrary(
        { radio, pipe: new FakeMiniRadio(), descriptor: UV5R_MINI_DESCRIPTOR },
        {},
      ),
    ).rejects.toThrow('unsupported');
  });
  it('decodes populated stock clone slots, including air band and receive-only', async () => {
    const pipe = new FakeMiniRadio();
    populateChannels(pipe);
    const result = await readPipe(pipe);
    expect(result.channels).toEqual([
      {
        slotIndex: 1,
        empty: false,
        wireName: 'AIR',
        rxHz: 118_100_000,
        txHz: 145_500_000,
        rxTone: { kind: 'none' },
        txTone: { kind: 'none' },
        powerPercent: 100,
        bandwidth: 'FM',
        scanAdd: true,
        analogMode: 'am',
      },
      {
        slotIndex: 3,
        empty: false,
        wireName: 'RPT ALPHA',
        rxHz: 145_600_000,
        txHz: 145_000_000,
        rxTone: { kind: 'ctcss', hz: 88.5 },
        txTone: { kind: 'ctcss', hz: 88.5 },
        powerPercent: 20,
        bandwidth: 'NFM',
        scanAdd: true,
        analogMode: 'fm',
      },
      {
        slotIndex: 4,
        empty: false,
        wireName: 'WX RX ONLY',
        rxHz: 162_550_000,
        txHz: 162_550_000,
        rxTone: { kind: 'none' },
        txTone: { kind: 'none' },
        powerPercent: 100,
        bandwidth: 'FM',
        scanAdd: false,
        rxOnly: true,
        analogMode: 'fm',
      },
    ]);
    expect(result.droppedFields).toContain('Busy channel lockout');
    expect(pipe.wAddresses()).toEqual([]);
  });

  it('reads older MM9PDY zones and explains missing order and scan sets', async () => {
    const pipe = new FakeMiniRadio();
    pipe.flash.set(
      encodeUv5rMiniZoneTable({
        zones: [{ name: 'Old', slotIndexes: [3, 0] }],
        writeScanSets: false,
      }).sector,
      0xc000,
    );
    const result = await readPipe(pipe);
    expect(result.profileId).toBe('radio-io-uv5r-mini-mm9pdy');
    expect(result.zones).toEqual([{ wireName: 'Old', channelNumbers: [1, 4] }]);
    expect(result.notes).toEqual([
      'This firmware does not report the order of channels inside zones, so they are listed by channel number.',
      "This firmware does not report per-zone scan sets, so the build's zone scan settings were left as they were.",
    ]);
    expect(pipe.wAddresses()).toEqual([]);
  });

  it('reports a corrupt zone table when a valid report identifies MM9PDY', async () => {
    const pipe = new FakeMiniRadio();
    pipe.flash.set(report, 0xefc0);
    const result = await readPipe(pipe);
    expect(result.profileId).toBe('radio-io-uv5r-mini-mm9pdy');
    expect(result.zones).toEqual([]);
    expect(result.notes).toEqual([
      'The radio reports MM9PDY firmware but has no readable zone table: no zones were read.',
    ]);
    expect(pipe.wAddresses()).toEqual([]);
  });

  it('refuses an unsupported report over the pipe', async () => {
    const pipe = new FakeMiniRadio();
    const unsupported = report.slice();
    unsupported[4] = 3;
    const crc = crc16Xmodem(unsupported.subarray(0, 62));
    unsupported[62] = crc & 255;
    unsupported[63] = crc >> 8;
    pipe.flash.set(unsupported, 0xefc0);
    await expect(readPipe(pipe)).rejects.toThrow(UV5RMINI_UNKNOWN_FORMAT_REFUSAL(3));
    expect(pipe.rAddresses().slice(-2)).toEqual([0xc000, 0xefc0]);
    expect(pipe.wAddresses()).toEqual([]);
  });

  it('keeps AM channels and zone membership on MM9PDY', async () => {
    const pipe = new FakeMiniRadio();
    populateChannels(pipe);
    pipe.flash.set(
      encodeUv5rMiniZoneWrite({
        zones: [{ name: 'Mixed', slotIndexes: [2, 0], scanSlotIndexes: [0] }],
      }).sector,
      0xc000,
    );
    const result = await readPipe(pipe);
    expect(result.channels.map(({ slotIndex, analogMode }) => [slotIndex, analogMode])).toEqual([
      [1, 'am'],
      [3, 'fm'],
      [4, 'fm'],
    ]);
    expect(result.zones).toEqual([
      { wireName: 'Mixed', channelNumbers: [3, 1], scanChannelNumbers: [1] },
    ]);
    expect(pipe.wAddresses()).toEqual([]);
  });

  describe('firmware by link', () => {
    const zoneSector = () =>
      encodeUv5rMiniZoneWrite({
        zones: [{ name: 'Z', slotIndexes: [2], scanSlotIndexes: [2] }],
      }).sector;
    const ZONES = [{ wireName: 'Z', channelNumbers: [3], scanChannelNumbers: [3] }];

    async function readOver(
      link: 'cable' | 'ffe0' | 'nus',
      setup: (radio: FakeMiniRadio) => void,
      radioOpts?: ConstructorParameters<typeof FakeMiniRadio>[1],
    ) {
      const radio = new FakeMiniRadio(undefined, radioOpts);
      setup(radio);
      const pipe =
        link === 'cable'
          ? radio
          : await openBlePipe(
              link === 'nus'
                ? createFakeOpenGatt(radio, { paired: true })
                : createFakeMiniGatt(radio),
              FAKE_DEVICE,
              [UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK],
              { interChunkDelayMs: 0 },
            );
      const proto = new Uv5rMiniProtocol();
      await proto.connect(pipe, link === 'cable' ? { handshake: 'none' } : { settleScale: 0 });
      return readUv5rMiniIntoLibrary({ radio: proto, pipe, descriptor: UV5R_MINI_DESCRIPTOR }, {});
    }

    it('over NUS an Open radio without zones is Open and asks nothing', async () => {
      const result = await readOver('nus', () => {}, { firmware: 'open' });
      expect(result.profileId).toBe('radio-io-uv5r-mini-open');
      expect(result.firmwareLabel).toBe('Open-UV5R-Mini firmware');
      expect(result.firmwareChoice).toBeUndefined();
      expect(result.zones).toEqual([]);
      expect(radioTargetIdForProfile(result.profileId)).toBe('baofeng-uv5r-mini-open');
    });
    it('over NUS an Open radio with a zone table reads the zones', async () => {
      const result = await readOver('nus', (r) => r.flash.set(zoneSector(), 0xc000), {
        firmware: 'open',
      });
      expect(result.profileId).toBe('radio-io-uv5r-mini-open');
      expect(result.firmwareChoice).toBeUndefined();
      expect(result.zones).toEqual(ZONES);
    });
    it('over FFE0 a report is MM9PDY, with no choice', async () => {
      const result = await readOver('ffe0', (r) => r.flash.set(report, 0xefc0));
      expect(result.profileId).toBe('radio-io-uv5r-mini-mm9pdy');
      expect(result.firmwareChoice).toBeUndefined();
    });
    it('over FFE0 a zone table is MM9PDY, with no choice, and its zones are read', async () => {
      const result = await readOver('ffe0', (r) => r.flash.set(zoneSector(), 0xc000));
      expect(result.profileId).toBe('radio-io-uv5r-mini-mm9pdy');
      expect(result.firmwareChoice).toBeUndefined();
      expect(result.zones).toEqual(ZONES);
    });
    it('over FFE0 with no evidence asks stock or MM9PDY, recommending stock', async () => {
      const result = await readOver('ffe0', () => {});
      expect(result.firmwareChoice).toEqual({
        prompt: "Studio can't tell which firmware this radio runs over Bluetooth. Which is it?",
        options: [
          {
            profileId: 'radio-io-uv5r-mini',
            firmwareLabel: 'Stock firmware',
            description: uv5rMiniFirmwareHint('stock'),
          },
          {
            profileId: 'radio-io-uv5r-mini-mm9pdy',
            firmwareLabel: 'MM9PDY modded firmware',
            description: uv5rMiniFirmwareHint('mm9pdy'),
          },
        ],
        recommendedProfileId: 'radio-io-uv5r-mini',
      });
      expect(result.profileId).toBe('radio-io-uv5r-mini');
      expect(result.firmwareLabel).toBe('Stock firmware');
      expect(result.zones).toEqual([]);
      expect(
        radioTargetIdForProfile(withFirmwareChoice(result, 'radio-io-uv5r-mini').profileId),
      ).toBe('baofeng-uv5r-mini');
      const mm9pdy = withFirmwareChoice(result, 'radio-io-uv5r-mini-mm9pdy');
      expect(mm9pdy.firmwareChoice).toBeUndefined();
      expect(mm9pdy.firmwareLabel).toBe('MM9PDY modded firmware');
      expect(radioTargetIdForProfile(mm9pdy.profileId)).toBe('baofeng-uv5r-mini-mm9pdy');
      expect(() => withFirmwareChoice(result, 'radio-io-uv5r-mini-open')).toThrow(/not offered/);
    });
    it('over the cable a zone table asks MM9PDY or Open, recommending MM9PDY, and reads the zones', async () => {
      const result = await readOver('cable', (r) => r.flash.set(zoneSector(), 0xc000));
      expect(result.firmwareChoice).toEqual({
        prompt: "Studio can't tell which firmware this radio runs over the cable. Which is it?",
        options: [
          {
            profileId: 'radio-io-uv5r-mini-mm9pdy',
            firmwareLabel: 'MM9PDY modded firmware',
            description: uv5rMiniFirmwareHint('mm9pdy'),
          },
          {
            profileId: 'radio-io-uv5r-mini-open',
            firmwareLabel: 'Open-UV5R-Mini firmware',
            description: uv5rMiniFirmwareHint('open'),
          },
        ],
        recommendedProfileId: 'radio-io-uv5r-mini-mm9pdy',
      });
      expect(result.profileId).toBe('radio-io-uv5r-mini-mm9pdy');
      expect(result.zones).toEqual(ZONES);
      expect(
        radioTargetIdForProfile(withFirmwareChoice(result, 'radio-io-uv5r-mini-open').profileId),
      ).toBe('baofeng-uv5r-mini-open');
    });
    it('over the cable with no evidence asks stock or Open, recommending neither (D75)', async () => {
      const result = await readOver('cable', () => {});
      expect(result.firmwareChoice?.options.map((o) => o.profileId)).toEqual([
        'radio-io-uv5r-mini',
        'radio-io-uv5r-mini-open',
      ]);
      expect(result.firmwareChoice).not.toHaveProperty('recommendedProfileId');
      expect(result.firmwareChoice?.options.map((o) => o.description)).toEqual([
        uv5rMiniFirmwareHint('stock'),
        uv5rMiniFirmwareHint('open'),
      ]);
      expect(needsFirmwareAnswer(result)).toBe(true);
      expect(needsFirmwareAnswer(withFirmwareChoice(result, 'radio-io-uv5r-mini-open'))).toBe(
        false,
      );
      expect(result.zones).toEqual([]);
      expect(result.notes).toEqual([]);
    });
  });
});
