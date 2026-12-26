// Expected values from RadioFoundry (MIT): the ysfchan, ysfenc and ysfcall lines of
// tests/vectors/channel-modes.txt and docs/spec/ysf-codeplug.md, at 9fe59ad11.
// Copyright (c) 2026 The RadioFoundry Authors. Licence: __fixtures__/LICENSE-RadioFoundry.txt
import { describe, expect, it } from 'vitest';
import {
  decodeYsfCallsignRecord,
  decodeYsfChannelBlock,
  describeYsfSettingsEntry,
  encodeYsfCallsignRecord,
  encodeYsfChannelBlock,
} from './ysf.ts';

function bytes(hex: string): Uint8Array | null {
  return hex === '-' ? null : Uint8Array.from(hex.match(/../g)!, (pair) => parseInt(pair, 16));
}

describe('YSF channel block', () => {
  it.each([
    ['-', 0, 0, false],
    ['0000', 0, 0, false],
    ['0C', 12, 0, false],
    ['0C0C', 12, 12, false],
    ['0700', 7, 0, false],
    ['6363', 99, 99, false],
    ['6400', 0, 0, false],
    ['FF05', 0, 5, false],
    ['0102AABBCC', 1, 2, false],
    ['010201', 1, 2, true],
    ['010200', 1, 2, false],
    ['0102FF', 1, 2, true],
  ])('reads %s', (hex, txDgId, rxDgId, txVw) => {
    expect(decodeYsfChannelBlock(bytes(hex))).toEqual({ txDgId, rxDgId, txVw });
  });

  it.each([
    [0, 0, false, '000000'],
    [12, 0, false, '0c0000'],
    [99, 99, false, '636300'],
    [1, 2, false, '010200'],
    [0, 99, true, '006301'],
  ])('writes TX %i, RX %i, VW %s', (txDgId, rxDgId, txVw, hex) => {
    expect(encodeYsfChannelBlock({ txDgId, rxDgId, txVw })).toEqual(bytes(hex));
  });

  it('refuses a DG-ID above 99', () => {
    expect(() => encodeYsfChannelBlock({ txDgId: 100, rxDgId: 0, txVw: false })).toThrow();
  });
});

describe('YSF callsign record', () => {
  it.each([
    ['-', null],
    ['4E3043414C4C', 'N0CALL'],
    ['4E3043414C00000000', 'N0CAL'],
    ['4E3043414C4C2020202020', 'N0CALL'],
    ['5350352F50', 'SP5/P'],
    ['6E3063616C6C', null],
    ['4E3043414C4C21', null],
    // Ten characters are read, the eleventh is not.
    ['4E3043414C4C2D313233', 'N0CALL-123'],
    ['4E3043414C4C2D31323334', 'N0CALL-123'],
    ['4E3043414C4CFFFFFFFF', null],
  ])('reads %s', (hex, callsign) => {
    expect(decodeYsfCallsignRecord(bytes(hex))).toBe(callsign);
  });

  it('writes ten bytes, zero padded', () => {
    expect(encodeYsfCallsignRecord('N0CALL')).toEqual(bytes('4E3043414C4C00000000'));
    expect(encodeYsfCallsignRecord(' n0call ')).toEqual(bytes('4E3043414C4C00000000'));
    expect(encodeYsfCallsignRecord('N0CALL-123')).toEqual(bytes('4E3043414C4C2D313233'));
  });

  it.each(['', 'N0 CALL', 'N0CALL!', 'N0CALL-1234', 'N0.CALL'])('refuses "%s"', (text) => {
    expect(encodeYsfCallsignRecord(text)).toBeNull();
  });
});

describe('YSF settings labels', () => {
  it('names the tag, past a fallback when it has one, and the callsign', () => {
    expect(describeYsfSettingsEntry(0x0400, Uint8Array.of(103, 0xff, 0, 0, 1, 12, 0, 0))).toBe(
      'Channel 1: YSF, sends DG-ID 12, hears every DG-ID, DN',
    );
    expect(
      describeYsfSettingsEntry(0x0401, Uint8Array.of(103, 0xff, 0, 0, 5, 9, 9, 9, 9, 1, 2, 1)),
    ).toBe('Channel 2: YSF, sends DG-ID 1, hears DG-ID 2, VW');
    expect(describeYsfSettingsEntry(0x0a67, bytes('4E3043414C4C')!)).toBe('YSF callsign: N0CALL');
    expect(describeYsfSettingsEntry(0x0a67, bytes('6E30')!)).toBe('YSF callsign');
    expect(describeYsfSettingsEntry(0x0a06, bytes('4E30')!)).toBeNull();
    expect(describeYsfSettingsEntry(0x0400, Uint8Array.of(6, 0xff, 0, 0, 1, 0))).toBeNull();
  });
});
