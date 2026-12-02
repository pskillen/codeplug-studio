import { describe, expect, it } from 'vitest';
import { RadioInterlockError } from '../../kit/errors.ts';
import { KT_WP12_LAYOUT as L } from './layout.ts';
import { assertBtechUploadPlan, assertBtechWriteAllowed } from './writeFence.ts';

const refuses = (addr: number, len = 16) => {
  const err = (() => {
    try {
      assertBtechWriteAllowed(L, addr, len);
    } catch (e) {
      return e as RadioInterlockError;
    }
    return undefined;
  })();
  expect(err).toBeInstanceOf(RadioInterlockError);
  expect(err!.sent).toBe('nothing-sent');
  expect(err!.retry).toBe('none');
  return err!;
};

describe('KT-WP12 write fence', () => {
  it('refuses 0x3100 and names it', () => {
    expect(refuses(0x3100).message).toContain('0x3100');
    expect(refuses(0x3100).message).toContain('Nothing was sent');
  });
  it('refuses 0x3FF0', () => void refuses(0x3ff0));
  it('refuses a misaligned address 0x0008', () => void refuses(0x0008));
  it('refuses a 15-byte frame', () => void refuses(0x0000, 15));
  it('refuses a 17-byte frame', () => void refuses(0x0000, 17));
  it('refuses a negative address', () => void refuses(-16));
  it('refuses a fractional address', () => void refuses(1.5));
  it('allows 0x30F0', () => {
    expect(() => assertBtechWriteAllowed(L, 0x30f0, 16)).not.toThrow();
  });
  it('assertBtechUploadPlan refuses [0x0000, 0x0010, 0x3100] and names 0x3100', () => {
    expect(() => assertBtechUploadPlan(L, [0x0000, 0x0010, 0x3100])).toThrow(/0x3100/);
  });
});
