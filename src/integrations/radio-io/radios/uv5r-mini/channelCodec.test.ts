import { describe, expect, it } from 'vitest';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import {
  createBlankSyntheticImage,
  createSyntheticImageBase,
} from './__fixtures__/syntheticImage.ts';
import {
  decodeChannelRecord,
  decodeChannelsFromImage,
  decodeTone,
  encodeBcdFreq,
  encodeChannelRecord,
  encodeChannelsIntoImage,
  encodeTone,
  readFirmwareFromImage,
  UV5R_MINI_SCAN_BIT,
} from './channelCodec.ts';
import { UV5R_MINI_CHANNEL_SIZE, UV5R_MINI_CHANNEL_SPAN } from './constants.ts';

function sampleDto(overrides: Partial<RadioChannelDto> = {}): RadioChannelDto {
  return {
    slotIndex: 1,
    empty: false,
    wireName: 'TEST',
    rxHz: 145_500_000,
    txHz: 145_500_000,
    rxTone: { kind: 'none' },
    txTone: { kind: 'none' },
    powerPercent: 100,
    bandwidth: 'FM',
    ...overrides,
  };
}

describe('channelCodec BCD / tone', () => {
  it('round-trips BCD frequency', () => {
    const encoded = encodeBcdFreq(145_500_000);
    expect(encoded.length).toBe(4);
    // decode via full record
    const rec = encodeChannelRecord(sampleDto({ rxHz: 433_000_000, txHz: 433_000_000 }));
    const decoded = decodeChannelRecord(rec, 1);
    expect(decoded.rxHz).toBe(433_000_000);
  });

  it('encodes CTCSS tone', () => {
    const bytes = encodeTone({ kind: 'ctcss', hz: 88.5 });
    expect(bytes[0]! | (bytes[1]! << 8)).toBe(885);
  });

  it('round-trips DTCS normal and reverse polarity', () => {
    const normal = { kind: 'dcs' as const, code: 23, polarity: 'N' as const };
    const reverse = { kind: 'dcs' as const, code: 23, polarity: 'I' as const };
    expect(decodeTone(encodeTone(normal))).toEqual(normal);
    expect(decodeTone(encodeTone(reverse))).toEqual(reverse);
    const reverseWire = encodeTone(reverse);
    expect(reverseWire[0]! | (reverseWire[1]! << 8)).toBeGreaterThan(0x69);
  });
});

describe('channelCodec record', () => {
  it('encodes empty as 0xFF fill', () => {
    const rec = encodeChannelRecord(sampleDto({ empty: true, rxHz: 0 }));
    expect(rec.every((b) => b === 0xff)).toBe(true);
    expect(decodeChannelRecord(rec, 3).empty).toBe(true);
  });

  it('round-trips name, power Low, NFM', () => {
    const dto = sampleDto({
      wireName: 'GB3XX',
      powerPercent: 20,
      bandwidth: 'NFM',
      rxTone: { kind: 'ctcss', hz: 77.0 },
    });
    const decoded = decodeChannelRecord(encodeChannelRecord(dto), 1);
    expect(decoded.wireName).toBe('GB3XX');
    expect(decoded.powerPercent).toBe(20);
    expect(decoded.bandwidth).toBe('NFM');
    expect(decoded.rxTone).toEqual({ kind: 'ctcss', hz: 77 });
  });

  it('writes into image without clobbering settings region', () => {
    const image = createSyntheticImageBase();
    const settingsMarker = 0xaa;
    image[0x8040] = settingsMarker;
    encodeChannelsIntoImage(image, [sampleDto({ slotIndex: 1, wireName: 'A1' })]);
    expect(image[0x8040]).toBe(settingsMarker);
    const channels = decodeChannelsFromImage(image);
    expect(channels[0]?.wireName).toBe('A1');
    expect(channels[0]?.empty).toBe(false);
  });

  it('clears unlisted slots on sparse encode', () => {
    const image = createSyntheticImageBase();
    encodeChannelsIntoImage(image, [sampleDto({ slotIndex: 2, wireName: 'ONLY' })]);
    encodeChannelsIntoImage(image, [sampleDto({ slotIndex: 1, wireName: 'ONE' })]);
    const channels = decodeChannelsFromImage(image);
    expect(channels[0]?.wireName).toBe('ONE');
    expect(channels[0]?.empty).toBe(false);
    expect(channels[1]?.empty).toBe(true);
    expect(channels.slice(2).every((c) => c.empty)).toBe(true);
    expect(image.subarray(0, UV5R_MINI_CHANNEL_SPAN).every((b) => b === 0xff)).toBe(false);
    expect(image[UV5R_MINI_CHANNEL_SPAN - 1]).toBe(0xff);
  });

  it('an empty build clears live slots 248 and 249 across 0x1EE0-0x1F1F (#1577)', () => {
    const image = createSyntheticImageBase();
    encodeChannelsIntoImage(image, [
      sampleDto({ slotIndex: 248, wireName: 'TWO48', rxHz: 446_006_250, txHz: 446_006_250 }),
      sampleDto({ slotIndex: 249, wireName: 'TWO49', rxHz: 145_500_000, txHz: 145_500_000 }),
    ]);
    const start = (248 - 1) * UV5R_MINI_CHANNEL_SIZE;
    const end = 249 * UV5R_MINI_CHANNEL_SIZE;
    expect(start).toBe(0x1ee0);
    expect(image.subarray(start, end).some((b) => b !== 0xff)).toBe(true);
    encodeChannelsIntoImage(image, []);
    expect(image.subarray(start, end).every((b) => b === 0xff)).toBe(true);
    expect(decodeChannelsFromImage(image).every((c) => c.empty)).toBe(true);
    expect(readFirmwareFromImage(image)).toBeUndefined();
  });

  it('reads empty slots from blank image', () => {
    const image = createBlankSyntheticImage();
    const channels = decodeChannelsFromImage(image);
    expect(channels).toHaveLength(999);
    expect(channels.every((c) => c.empty)).toBe(true);
  });

  it('record size is 32 bytes', () => {
    expect(encodeChannelRecord(sampleDto()).length).toBe(UV5R_MINI_CHANNEL_SIZE);
  });

  it('encodes rxOnly as TX FF×4 and round-trips', () => {
    const dto = sampleDto({ rxOnly: true, txHz: 145_500_000 });
    const encoded = encodeChannelRecord(dto);
    expect(encoded.subarray(4, 8).every((b) => b === 0xff)).toBe(true);
    const decoded = decodeChannelRecord(encoded, 1);
    expect(decoded.rxOnly).toBe(true);
    expect(decoded.rxHz).toBe(145_500_000);
  });

  it('encodes scanAdd on byte 15 bit 2 and round-trips', () => {
    const inScan = encodeChannelRecord(sampleDto({ scanAdd: true }));
    const skipped = encodeChannelRecord(sampleDto({ scanAdd: false }));
    expect(inScan[15]! & UV5R_MINI_SCAN_BIT).toBe(UV5R_MINI_SCAN_BIT);
    expect(skipped[15]! & UV5R_MINI_SCAN_BIT).toBe(0);
    expect(decodeChannelRecord(inScan, 1).scanAdd).toBe(true);
    expect(decodeChannelRecord(skipped, 1).scanAdd).toBe(false);
  });

  it('clears scan bit on omitted scanAdd (full-record default)', () => {
    const encoded = encodeChannelRecord(sampleDto());
    expect(encoded[15]! & UV5R_MINI_SCAN_BIT).toBe(0);
  });
});

/**
 * Open-UV5R-Mini cross-check (`src/store/channels.h`, its web CPS `cps.js` decodeChannel / encodeChannel at ae447df):
 * bytes 16-19 hold Open's per-channel extras only when byte 19 is `0x5A ^ (b16 + b17 + b18)`. Studio does not model
 * them: an unchanged channel keeps them as read, a new or edited one gets none (AUTO, the side's step and squelch).
 */
describe('UV-5R Mini channel record against Open-UV5R-Mini', () => {
  const openHasExt = (rec: Uint8Array) =>
    ((0x5a ^ ((rec[16]! + rec[17]! + rec[18]!) & 0xff)) & 0xff) === rec[19];

  it('a new record carries no extras, and the fields Open reads sit where it reads them', () => {
    const rec = encodeChannelRecord(
      sampleDto({
        wireName: 'GB3XX',
        rxHz: 145_725_000,
        txHz: 145_125_000,
        rxTone: { kind: 'ctcss', hz: 88.5 },
        txTone: { kind: 'dcs', code: 23, polarity: 'I' },
        powerPercent: 20,
        bandwidth: 'NFM',
        scanAdd: true,
      }),
    );
    expect(openHasExt(rec)).toBe(false);
    expect([...rec.subarray(0, 4)]).toEqual([0x00, 0x25, 0x57, 0x14]);
    expect([...rec.subarray(4, 8)]).toEqual([0x00, 0x25, 0x51, 0x14]);
    expect(rec[8]! | (rec[9]! << 8)).toBe(885);
    expect(rec[10]! | (rec[11]! << 8)).toBe(106);
    expect(rec[13]! & 3).toBe(0);
    expect(rec[14]! & 3).not.toBe(0);
    expect(rec[15]! & 0x44).toBe(0x44);
    expect(String.fromCharCode(...rec.subarray(20, 25))).toBe('GB3XX');
    expect([...rec.subarray(25, 32)].every((b) => b === 0)).toBe(true);
  });

  it('an unchanged channel keeps its extras as read; an edited one drops them', () => {
    const prior = encodeChannelRecord(sampleDto());
    prior.set([3, 0x31, 5], 16);
    prior[19] = (0x5a ^ ((3 + 0x31 + 5) & 0xff)) & 0xff;
    const image = createBlankSyntheticImage();
    image.set(prior, 0);
    encodeChannelsIntoImage(image, [sampleDto()]);
    expect(openHasExt(image.subarray(0, 32))).toBe(true);
    expect([...image.subarray(16, 20)]).toEqual([...prior.subarray(16, 20)]);
    image.set(prior, 0);
    encodeChannelsIntoImage(image, [sampleDto({ wireName: 'EDITED' })]);
    expect(openHasExt(image.subarray(0, 32))).toBe(false);
  });

  it('an empty slot is FF from byte 0, as Open treats it', () => {
    const rec = encodeChannelRecord(sampleDto({ empty: true }));
    expect(rec.every((b) => b === 0xff)).toBe(true);
  });
});
