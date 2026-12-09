import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RadioProtocolError } from '../../kit/errors.ts';
import {
  assertUv5rMiniWriteAllowed,
  UV5R_MINI_OVERHANG_FRAMES,
  UV5R_MINI_WIRELESS_CPS_BYTE,
  Uv5rMiniWriteRefusedError,
  type Uv5rMiniWriteContext,
} from './writeInterlock.ts';

const ctx: Uv5rMiniWriteContext = {
  profile: 'stock',
  operation: 'write',
  frameBytes: 0x40,
  link: 'serial',
};

function refused(address: number, length = 0x40, c: Uv5rMiniWriteContext = ctx): void {
  expect(() => assertUv5rMiniWriteAllowed(address, length, c)).toThrow(Uv5rMiniWriteRefusedError);
}

describe('assertUv5rMiniWriteAllowed', () => {
  it('passes the edges of each allowed span', () => {
    for (const a of [0x0000, 0x8000, 0x9000, 0xa000, 0xa180]) {
      expect(() => assertUv5rMiniWriteAllowed(a, 0x40, ctx)).not.toThrow();
    }
  });

  it('is a RadioProtocolError', () => {
    expect(() => assertUv5rMiniWriteAllowed(0xf000, 0x40, ctx)).toThrow(RadioProtocolError);
  });

  it('refuses a wrong length', () => {
    refused(0x0000, 0x20);
    refused(0x0000, 0x80);
    refused(0x0000, 0);
  });

  it('refuses unaligned, negative and fractional addresses', () => {
    refused(0x0001);
    refused(0x0020);
    refused(-0x40);
    refused(0x40 + 0.5);
  });

  it('refuses at or above 0xE000 (calibration)', () => {
    refused(0xe000);
    refused(0xf000);
    refused(0xff80);
    refused(0x10000);
  });

  it('refuses the 0xB000 log sector', () => {
    refused(0xb000);
    refused(0xb040);
    refused(0xbfc0);
  });

  it('refuses the 0xD000 log sector', () => {
    refused(0xd000);
    refused(0xdfc0);
  });

  it('refuses the gap 0x8040-0x8FFF', () => {
    refused(0x8040);
    refused(0x8fc0);
  });

  it('refuses the gap 0x9040-0x9FFF', () => {
    refused(0x9040);
    refused(0x9fc0);
  });

  it('refuses the 0xA1C0-0xAFFF tail', () => {
    refused(0xa1c0);
    refused(0xaf80);
  });

  describe('the MM9PDY zone table sector 0xC000-0xCFFF', () => {
    const mm = { profile: 'mm9pdy', operation: 'write', frameBytes: 0x40, link: 'serial' } as const;
    const stockRestore = {
      profile: 'stock',
      operation: 'restore',
      frameBytes: 0x40,
      link: 'serial',
    } as const;

    it('is allowed on mm9pdy at both edges and in between', () => {
      for (const a of [0xc000, 0xc040, 0xc200, 0xc400, 0xcfc0]) {
        expect(() => assertUv5rMiniWriteAllowed(a, 0x40, mm)).not.toThrow();
      }
    });
    it('is refused on stock, write and restore', () => {
      for (const a of [0xc000, 0xc200, 0xcfc0]) {
        refused(a);
        refused(a, 0x40, stockRestore);
      }
    });
    it('refuses unaligned and wrong-length frames on mm9pdy', () => {
      refused(0xc020, 0x40, mm);
      refused(0xc001, 0x40, mm);
      refused(0xc000, 63, mm);
      refused(0xc000, 65, mm);
      refused(0xc000, 128, mm);
    });
    it('refuses the neighbours on both profiles', () => {
      for (const c of [ctx, mm]) {
        refused(0xbfc0, 0x40, c);
        refused(0xd000, 0x40, c);
      }
    });
  });

  it('refuses the same ranges on the mm9pdy profile and for restore', () => {
    for (const c of [
      { profile: 'mm9pdy', operation: 'write', frameBytes: 0x40, link: 'serial' },
      { profile: 'stock', operation: 'restore', frameBytes: 0x40, link: 'serial' },
      { profile: 'mm9pdy', operation: 'restore', frameBytes: 0x40, link: 'serial' },
    ] as const) {
      refused(0xb000, 0x40, c);
      refused(0xd000, 0x40, c);
      refused(0xf000, 0x40, c);
      refused(0x8040, 0x40, c);
      refused(0x9040, 0x40, c);
      expect(() => assertUv5rMiniWriteAllowed(0x9000, 0x40, c)).not.toThrow();
    }
  });

  describe('link rules', () => {
    const ble80 = (
      profile: Uv5rMiniWriteContext['profile'] = 'stock',
      payload?: Uint8Array,
    ): Uv5rMiniWriteContext => ({
      profile,
      operation: 'write',
      frameBytes: 0x80,
      link: 'ble',
      ...(payload ? { payload } : {}),
    });
    const ok = (address: number, length: number, c: Uv5rMiniWriteContext) =>
      expect(() => assertUv5rMiniWriteAllowed(address, length, c)).not.toThrow();
    const rule = (address: number, length: number, c: Uv5rMiniWriteContext, re: RegExp) =>
      expect(() => assertUv5rMiniWriteAllowed(address, length, c)).toThrow(re);
    /** A 0x80 payload: zeros, FF overhang, Wireless Cps on. */
    const frame80 = (address: number): Uint8Array => {
      const p = new Uint8Array(0x80);
      if (UV5R_MINI_OVERHANG_FRAMES.includes(address)) p.fill(0xff, 0x40);
      if (address === 0x9000) p[UV5R_MINI_WIRELESS_CPS_BYTE] = 1;
      return p;
    };

    it('L1 refuses a frame size that is neither 0x40 nor 0x80', () => {
      rule(0x0000, 0x60, { ...ctx, frameBytes: 0x60 }, /L1/);
      rule(0x0000, 0x60, { ...ble80(), frameBytes: 0x60 }, /L1/);
    });

    it('L2 refuses 0x80 frames on the cable', () => {
      rule(0x0000, 0x80, { ...ble80(), link: 'serial' }, /L2/);
    });

    it('L3 refuses a length or payload that does not match the frame size', () => {
      rule(0x0000, 0x40, ble80(), /L3/);
      rule(0x0000, 0x80, ble80('stock', new Uint8Array(0x40)), /L3/);
      rule(0x0000, 0x40, { ...ctx, payload: new Uint8Array(0x80) }, /L3/);
    });

    it('L4 refuses a 0x80 frame not aligned to 0x80', () => {
      rule(0x0040, 0x80, ble80(), /L4/);
      rule(0xc040, 0x80, ble80('mm9pdy'), /L4/);
    });

    it('L5 keeps the zone sector to mm9pdy and the refused ranges at 0x80', () => {
      for (const a of [0xc000, 0xcf80]) {
        rule(a, 0x80, ble80('stock'), /L5/);
        ok(a, 0x80, ble80('mm9pdy'));
      }
      for (const p of ['stock', 'mm9pdy'] as const) {
        rule(0x8080, 0x80, ble80(p), /gap 0x8040/);
        rule(0xbf80, 0x80, ble80(p), /log sector 0xB000/);
        rule(0xa200, 0x80, ble80(p), /L5/);
        rule(0xe000, 0x80, ble80(p), /0xE000/);
      }
    });

    it('L5 pins the overhang frames', () => {
      expect(UV5R_MINI_OVERHANG_FRAMES).toEqual([0x8000, 0x9000, 0xa180]);
    });

    it('L6 refuses an overhang frame whose bytes 64-127 are not all FF', () => {
      for (const a of UV5R_MINI_OVERHANG_FRAMES) {
        const p = frame80(a);
        p[100] = 0x00;
        rule(a, 0x80, ble80('stock', p), /L6/);
        ok(a, 0x80, ble80('stock', frame80(a)));
      }
    });

    it('L8 refuses 0x40 frames on Bluetooth for stock and mm9pdy; the cable passes', () => {
      for (const profile of ['stock', 'mm9pdy'] as const) {
        rule(0x0000, 0x40, { profile, operation: 'write', frameBytes: 0x40, link: 'ble' }, /L8/);
        ok(0x0000, 0x40, { profile, operation: 'write', frameBytes: 0x40, link: 'serial' });
      }
    });

    it('W1 refuses a Bluetooth settings frame that turns Wireless Cps off; the cable passes', () => {
      expect(UV5R_MINI_WIRELESS_CPS_BYTE).toBe(0x22);
      for (const value of [0, 2]) {
        const p = frame80(0x9000);
        p[UV5R_MINI_WIRELESS_CPS_BYTE] = value;
        for (const profile of ['stock', 'mm9pdy'] as const) {
          rule(0x9000, 0x80, ble80(profile, p), /W1/);
        }
        ok(0x9000, 0x40, { ...ctx, payload: p.slice(0, 0x40) });
      }
    });

    it('allows the whole 262-frame 0x80 stock plan', () => {
      const plan = [
        ...Array.from({ length: 0x100 }, (_, i) => i * 0x80),
        0x8000,
        0x9000,
        0xa000,
        0xa080,
        0xa100,
        0xa180,
      ];
      expect(plan).toHaveLength(262);
      for (const operation of ['write', 'restore'] as const) {
        for (const a of plan) {
          ok(a, 0x80, { ...ble80('stock', frame80(a)), operation });
        }
      }
    });

    it('allows every 0xC000-0xCF80 frame at 0x80 on mm9pdy', () => {
      for (let a = 0xc000; a < 0xd000; a += 0x80) ok(a, 0x80, ble80('mm9pdy', frame80(a)));
    });
  });

  it('imports nothing but kit/errors.ts', () => {
    const src = readFileSync(new URL('./writeInterlock.ts', import.meta.url), 'utf8');
    const imports = [...src.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+'([^']+)'/gms)].map(
      (m) => m[1],
    );
    expect(imports).toEqual(['../../kit/errors.ts']);
    expect(src).not.toMatch(/\bimport\s*\(/);
  });
});
