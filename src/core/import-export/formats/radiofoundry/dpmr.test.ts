import { describe, expect, it } from 'vitest';
import { dpmrDialedToAddress } from '@core/domain/dpmrAddress.ts';
import { decodeDpmrChannelBlock, encodeDpmrChannelBlock, RADIOFOUNDRY_KIND_DPMR } from './dpmr.ts';

describe('dPMR channel block (dpmr-codeplug.md 2)', () => {
  it('is kind 7', () => {
    expect(RADIOFOUNDRY_KIND_DPMR).toBe(7);
  });

  it('encodes initial addressing with the Common ID and nothing else', () => {
    const block = encodeDpmrChannelBlock({
      addressing: 'initial',
      channelCode: null,
      commonId: 255,
      calledAddress: 0x123456,
      ownAddress: 0x654321,
      squelch: 'address',
    });
    expect([...block]).toEqual([0, 0, 255, 0, 0, 0, 0, 0, 0]);
  });

  it('encodes configured addressing, an explicit code and squelch on every call', () => {
    const block = encodeDpmrChannelBlock({
      addressing: 'configured',
      channelCode: 63,
      commonId: 7,
      calledAddress: dpmrDialedToAddress('1234567')!,
      ownAddress: dpmrDialedToAddress('0000042')!,
      squelch: 'all',
    });
    expect([...block]).toEqual([0b111, 63, 0, 0xfd, 0x91, 0x1b, 46, 0, 0]);
  });

  it('writes the address little endian', () => {
    const block = encodeDpmrChannelBlock({
      addressing: 'configured',
      channelCode: null,
      commonId: 1,
      calledAddress: 0xf833a6,
      ownAddress: 0,
      squelch: 'address',
    });
    expect([...block.subarray(3, 6)]).toEqual([0xa6, 0x33, 0xf8]);
    expect(block[0]).toBe(0x01);
  });

  it('reads an absent or zero block as initial, Common ID 1, code from the frequency', () => {
    const zero = {
      addressing: 'initial',
      channelCode: null,
      commonId: 1,
      calledAddress: 0,
      ownAddress: 0,
      squelch: 'address',
    };
    expect(decodeDpmrChannelBlock(null)).toEqual(zero);
    expect(decodeDpmrChannelBlock(new Uint8Array(9))).toEqual(zero);
  });

  it('reads a short block with its missing bytes as 0', () => {
    expect(decodeDpmrChannelBlock(Uint8Array.of(0x03, 5))).toMatchObject({
      addressing: 'configured',
      channelCode: 5,
      calledAddress: 0,
    });
  });

  it('reads a channel code above 63 as following the frequency', () => {
    expect(decodeDpmrChannelBlock(Uint8Array.of(0x02, 64)).channelCode).toBeNull();
  });

  it('round-trips', () => {
    const block = {
      addressing: 'configured' as const,
      channelCode: 12,
      commonId: 1,
      calledAddress: 0xdf6767,
      ownAddress: 0x1b91fd,
      squelch: 'all' as const,
    };
    expect(decodeDpmrChannelBlock(encodeDpmrChannelBlock(block))).toEqual(block);
  });
});
