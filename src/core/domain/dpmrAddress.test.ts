import { describe, expect, it } from 'vitest';
import {
  dpmrAddressToDialed,
  dpmrDialedToAddress,
  isDpmrDialedNumber,
  isDpmrOwnNumber,
} from './dpmrAddress.ts';

describe('dPMR dialed numbers (dpmr-codeplug.md 3)', () => {
  it('maps the spec examples', () => {
    expect(dpmrDialedToAddress('1234567')).toBe(0x1b91fd);
    expect(dpmrDialedToAddress('999****')).toBe(0xdf6767);
    expect(dpmrDialedToAddress('9999999')).toBe(0xdf61af);
    expect(dpmrDialedToAddress('0000001')).toBe(1);
  });

  it('maps the all-station addresses', () => {
    expect(dpmrDialedToAddress('*******')).toBe(0xf833a6);
    expect(dpmrDialedToAddress('0******')).toBe(0xf8339c);
    expect(dpmrDialedToAddress('9******')).toBe(0xf833a5);
  });

  it('round-trips an address and its number', () => {
    for (const text of ['1234567', '999****', '0000001', '*******', '5******']) {
      expect(dpmrAddressToDialed(dpmrDialedToAddress(text)!)).toBe(text);
    }
  });

  it('has no dialed number for an address beyond the seven-character space', () => {
    expect(dpmrAddressToDialed(0xffffff)).toBeNull();
    expect(dpmrAddressToDialed(-1)).toBeNull();
  });

  it('refuses text that is not seven valid characters', () => {
    for (const text of ['', '123456', '12345678', '12*4567', 'abcdefg', '**34567']) {
      expect(isDpmrDialedNumber(text)).toBe(false);
      expect(dpmrDialedToAddress(text)).toBeNull();
    }
  });

  it('refuses the number whose address is 0, which would call every station', () => {
    expect(dpmrDialedToAddress('0000000')).toBe(0);
    expect(isDpmrDialedNumber('0000000')).toBe(false);
    expect(isDpmrOwnNumber('0000000')).toBe(false);
    expect(isDpmrDialedNumber('0000001')).toBe(true);
  });

  it('allows * only in a called number, and 0000001-9999999 as an own ID', () => {
    expect(isDpmrDialedNumber('123456*')).toBe(true);
    expect(isDpmrOwnNumber('123456*')).toBe(false);
    expect(isDpmrOwnNumber('0000000')).toBe(false);
    expect(isDpmrOwnNumber('9999999')).toBe(true);
  });
});
