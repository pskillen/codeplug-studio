import { describe, expect, it } from 'vitest';
import {
  crc16Xmodem,
  UV5RMINI_UNKNOWN_FORMAT_REFUSAL,
  UV5RMINI_UNKNOWN_LAYOUT_REFUSAL,
} from '@core/radios/baofeng/uv-5r-mini/radioReport.ts';
import { FakeMiniRadio } from './__fixtures__/fakeMiniRadio.ts';
import type { RadioLink } from '../../types.ts';
import { UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK } from './bleLinks.ts';
import {
  classifyUv5rMiniFirmware,
  uv5rMiniFirmwareLabel,
  uv5rMiniLinkKind,
  uv5rMiniProfileIdForDetection,
  uv5rMiniProfileIdForFirmware,
} from './firmwareDetect.ts';
import { encodeUv5rMiniZoneTable } from './modData/index.ts';
import { Uv5rMiniProtocol } from './protocol.ts';
import { UV5R_MINI_MM9PDY_PROFILE_ID, UV5R_MINI_OPEN_PROFILE_ID } from './zoneBackup.ts';

const EXAMPLE = Uint8Array.from(
  '4d4d3952020000000040090000a0060000400900341200006d6d397064792d4c322d302e322e302d72632e31000000004e52460056302e323756312e3720dd1a'
    .match(/../g)!
    .map((x) => parseInt(x, 16)),
);
const blank = () => new Uint8Array(64).fill(0xff);
const header = () => {
  const b = blank();
  b.set([0x4d, 0x4d, 0x5a, 0x31, 1]);
  return b;
};
function changed(offset: number, value: number) {
  const b = EXAMPLE.slice();
  b[offset] = value;
  const crc = crc16Xmodem(b.subarray(0, 62));
  b[62] = crc & 255;
  b[63] = crc >> 8;
  return b;
}

const CABLE: RadioLink = { kind: 'serial' };
const FFE0: RadioLink = { kind: 'ble', spec: UV5R_MINI_FFE0_LINK };
const NUS: RadioLink = { kind: 'ble', spec: UV5R_MINI_NUS_LINK };

describe('firmware detection by link', () => {
  it('names the link kind and throws for an unknown Bluetooth link', () => {
    expect(uv5rMiniLinkKind()).toBe('cable');
    expect(uv5rMiniLinkKind(CABLE)).toBe('cable');
    expect(uv5rMiniLinkKind(FFE0)).toBe('ffe0');
    expect(uv5rMiniLinkKind(NUS)).toBe('nus');
    expect(() =>
      uv5rMiniLinkKind({ kind: 'ble', spec: { ...UV5R_MINI_FFE0_LINK, id: 'other' } }),
    ).toThrow(/unknown Bluetooth link/);
  });
  it.each([
    [
      'nus',
      'no zone table',
      NUS,
      blank(),
      blank(),
      { kind: 'open', evidence: 'link', zoneTable: false },
    ],
    [
      'nus',
      'zone table',
      NUS,
      header(),
      blank(),
      { kind: 'open', evidence: 'link', zoneTable: true },
    ],
    ['ffe0', 'report', FFE0, blank(), EXAMPLE, { kind: 'mm9pdy', evidence: 'report' }],
    ['cable', 'report', CABLE, blank(), EXAMPLE, { kind: 'mm9pdy', evidence: 'report' }],
    ['ffe0', 'zone table', FFE0, header(), blank(), { kind: 'mm9pdy', evidence: 'zone-table' }],
    [
      'ffe0',
      'neither',
      FFE0,
      blank(),
      blank(),
      { kind: 'ambiguous', candidates: ['stock', 'mm9pdy'], likely: 'stock', zoneTable: false },
    ],
    [
      'cable',
      'zone table',
      CABLE,
      header(),
      blank(),
      { kind: 'ambiguous', candidates: ['mm9pdy', 'open'], likely: 'mm9pdy', zoneTable: true },
    ],
    [
      'cable',
      'neither',
      CABLE,
      blank(),
      blank(),
      { kind: 'ambiguous', candidates: ['stock', 'open'], likely: 'stock', zoneTable: false },
    ],
    [
      'unset (cable)',
      'neither',
      undefined,
      blank(),
      blank(),
      { kind: 'ambiguous', candidates: ['stock', 'open'], likely: 'stock', zoneTable: false },
    ],
  ] as const)('%s with %s', (_link, _evidence, link, hdr, rep, expected) => {
    expect(classifyUv5rMiniFirmware({ header: hdr, report: rep, link })).toMatchObject(expected);
  });
  it('ignores a version-2 zone header', () => {
    const v2 = header();
    v2[4] = 2;
    expect(classifyUv5rMiniFirmware({ header: v2, report: blank(), link: FFE0 })).toMatchObject({
      kind: 'ambiguous',
      zoneTable: false,
    });
  });
  it('carries the report on the MM9PDY report result', () => {
    expect(
      classifyUv5rMiniFirmware({ header: blank(), report: EXAMPLE, link: CABLE }),
    ).toMatchObject({ report: { layout: 'L2' } });
  });
  it.each([CABLE, FFE0, NUS])('refuses a report it cannot interpret on every link', (link) => {
    expect(classifyUv5rMiniFirmware({ header: header(), report: changed(4, 3), link })).toEqual({
      kind: 'unsupported',
      reason: UV5RMINI_UNKNOWN_FORMAT_REFUSAL(3),
    });
    expect(classifyUv5rMiniFirmware({ header: header(), report: changed(8, 1), link })).toEqual({
      kind: 'unsupported',
      reason: UV5RMINI_UNKNOWN_LAYOUT_REFUSAL,
    });
  });
  it('maps kinds to profiles and labels', () => {
    expect(uv5rMiniProfileIdForFirmware('open')).toBe(UV5R_MINI_OPEN_PROFILE_ID);
    expect(uv5rMiniFirmwareLabel('stock')).toBe('Stock firmware');
    expect(uv5rMiniFirmwareLabel('mm9pdy')).toBe('MM9PDY modded firmware');
    expect(uv5rMiniFirmwareLabel('open')).toBe('Open-UV5R-Mini firmware');
  });
});

describe('firmware detection', () => {
  it('refuses reports it cannot interpret even when a table is present', () => {
    expect(classifyUv5rMiniFirmware({ header: header(), report: changed(4, 3) })).toEqual({
      kind: 'unsupported',
      reason: UV5RMINI_UNKNOWN_FORMAT_REFUSAL(3),
    });
    expect(classifyUv5rMiniFirmware({ header: header(), report: changed(8, 1) })).toEqual({
      kind: 'unsupported',
      reason: UV5RMINI_UNKNOWN_LAYOUT_REFUSAL,
    });
    expect(classifyUv5rMiniFirmware({ header: header(), report: changed(5, 2) })).toMatchObject({
      kind: 'unsupported',
      reason: expect.stringContaining('reserved flags'),
    });
    expect(
      classifyUv5rMiniFirmware({ header: new Uint8Array(), report: new Uint8Array() }),
    ).toMatchObject({ kind: 'unsupported' });
  });
  it('selects profiles only for supported detections', () => {
    expect(uv5rMiniProfileIdForDetection({ kind: 'stock' })).toBe('radio-io-uv5r-mini');
    expect(uv5rMiniProfileIdForDetection({ kind: 'mm9pdy', evidence: 'zone-table' })).toBe(
      UV5R_MINI_MM9PDY_PROFILE_ID,
    );
    expect(
      uv5rMiniProfileIdForDetection({ kind: 'open', evidence: 'link', zoneTable: false }),
    ).toBe(UV5R_MINI_OPEN_PROFILE_ID);
    expect(
      uv5rMiniProfileIdForDetection({
        kind: 'ambiguous',
        candidates: ['stock', 'open'],
        likely: 'stock',
        zoneTable: false,
      }),
    ).toBe('radio-io-uv5r-mini');
    expect(uv5rMiniProfileIdForDetection({ kind: 'unsupported', reason: 'x' })).toBeUndefined();
  });
  it.each(['stock', 'report', 'zone-table'] as const)(
    'reads only the two detection frames for %s',
    async (kind) => {
      const pipe = new FakeMiniRadio();
      if (kind === 'report') pipe.flash.set(EXAMPLE, 0xefc0);
      if (kind === 'zone-table')
        pipe.flash.set(encodeUv5rMiniZoneTable({ zones: [] }).sector, 0xc000);
      const proto = new Uv5rMiniProtocol();
      await proto.connect(pipe, { handshake: 'none' });
      pipe.writes.length = 0;
      expect(await proto.detectFirmware()).toMatchObject(
        kind === 'stock'
          ? { kind: 'ambiguous', likely: 'stock' }
          : kind === 'report'
            ? { kind: 'mm9pdy', evidence: 'report' }
            : { kind: 'ambiguous', likely: 'mm9pdy' },
      );
      expect(pipe.rAddresses()).toEqual([0xc000, 0xefc0]);
      expect(pipe.wAddresses()).toEqual([]);
    },
  );
  it('reads detection immediately after the stock clone plan', async () => {
    const pipe = new FakeMiniRadio();
    const proto = new Uv5rMiniProtocol();
    await proto.connect(pipe, { handshake: 'none' });
    pipe.writes.length = 0;
    await proto.download();
    const clone = pipe.rAddresses();
    const range = (start: number, size: number) =>
      Array.from({ length: size / 64 }, (_, i) => start + i * 64);
    expect(clone).toEqual([...range(0, 0x8040), ...range(0x9000, 0x40), ...range(0xa000, 0x1c0)]);
    expect(clone).not.toContain(0xc000);
    await proto.detectFirmware();
    expect(pipe.rAddresses()).toEqual([...clone, 0xc000, 0xefc0]);
    expect(pipe.wAddresses()).toEqual([]);
  });
});
