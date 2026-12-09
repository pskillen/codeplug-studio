import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RADIO_IO_UV5R_MINI_OPEN_PROFILE } from '@core/import-export/formats/radio-io/profiles.ts';
import { RadioProtocolError } from '../../kit/errors.ts';
import { UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK } from './bleLinks.ts';
import { UV5R_MINI_OPEN_PROFILE_ID } from './zoneBackup.ts';
import {
  assertUv5rMiniWriteAllowed,
  UV5R_MINI_BLE_LINK_FAMILIES,
  UV5R_MINI_OPEN_LINK_REFUSAL,
  UV5R_MINI_OPEN_WRITE_SPANS,
  UV5R_MINI_STOCK_LINK_REFUSAL,
  Uv5rMiniLinkMismatchError,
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
      linkSpecId: 'uv5r-mini-ffe0',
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
        rule(
          0x0000,
          0x40,
          {
            profile,
            operation: 'write',
            frameBytes: 0x40,
            link: 'ble',
            linkSpecId: 'uv5r-mini-ffe0',
          },
          /L8/,
        );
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

  describe('the open profile', () => {
    const open = (over: Partial<Uv5rMiniWriteContext> = {}): Uv5rMiniWriteContext => ({
      profile: 'open',
      operation: 'write',
      frameBytes: 0x40,
      link: 'serial',
      ...over,
    });
    const nus = (over: Partial<Uv5rMiniWriteContext> = {}) =>
      open({ link: 'ble', linkSpecId: 'uv5r-mini-nus', ...over });
    const ok = (address: number, c: Uv5rMiniWriteContext, length = 0x40) =>
      expect(() => assertUv5rMiniWriteAllowed(address, length, c)).not.toThrow();
    const rule = (address: number, c: Uv5rMiniWriteContext, re: RegExp, length = 0x40) =>
      expect(() => assertUv5rMiniWriteAllowed(address, length, c)).toThrow(re);

    it('pins its own allow-list', () => {
      expect(UV5R_MINI_OPEN_WRITE_SPANS).toEqual([
        [0x0000, 0x8040],
        [0x9000, 0x9040],
        [0xa000, 0xa1c0],
        [0xc000, 0xd000],
      ]);
    });

    it('pins the Bluetooth link families to the link spec ids', () => {
      expect(UV5R_MINI_BLE_LINK_FAMILIES).toEqual({
        [UV5R_MINI_FFE0_LINK.id]: 'stock-family',
        [UV5R_MINI_NUS_LINK.id]: 'open',
      });
      expect(UV5R_MINI_FFE0_LINK.id).toBe('uv5r-mini-ffe0');
      expect(UV5R_MINI_NUS_LINK.id).toBe('uv5r-mini-nus');
    });

    it("pins the integrations Open profile id to core's", () => {
      expect(UV5R_MINI_OPEN_PROFILE_ID).toBe(RADIO_IO_UV5R_MINI_OPEN_PROFILE.id);
    });

    it('O1 allows the zone sector and refuses everything outside the list', () => {
      for (const c of [open(), nus(), open({ operation: 'restore' })]) {
        for (const a of [0x0000, 0x8000, 0x9000, 0xa000, 0xa180, 0xc000, 0xcfc0]) ok(a, c);
        rule(0xa1c0, c, /O1/);
        rule(0xa800, c, /O1/);
        rule(0xb000, c, /log sector 0xB000/);
        rule(0xd000, c, /log sector 0xD000/);
        rule(0xefc0, c, /0xE000/);
        rule(0x8040, c, /gap 0x8040/);
      }
    });

    it('O2 refuses 0x80 frames on any link', () => {
      rule(0x0000, open({ frameBytes: 0x80 }), /L2/, 0x80);
      rule(0x0000, nus({ frameBytes: 0x80 }), /O2/, 0x80);
      rule(0xc000, nus({ frameBytes: 0x80 }), /O2/, 0x80);
    });

    it('keeps byte 0x22 as given over Bluetooth (no W1) and takes 0x40 frames there (no L8)', () => {
      const p = new Uint8Array(0x40);
      p[UV5R_MINI_WIRELESS_CPS_BYTE] = 0;
      ok(0x9000, nus({ payload: p }));
    });

    describe('L7', () => {
      const mismatch = (c: Uv5rMiniWriteContext, copy: string, length = 0x40) => {
        let caught: unknown;
        try {
          assertUv5rMiniWriteAllowed(0x0000, length, c);
        } catch (e) {
          caught = e;
        }
        expect(caught).toBeInstanceOf(Uv5rMiniLinkMismatchError);
        expect(caught).toBeInstanceOf(Uv5rMiniWriteRefusedError);
        const err = caught as Uv5rMiniLinkMismatchError;
        expect(err.message).toBe(copy);
        expect(err.retry).toBe('none');
        expect(err.sent).toBe('nothing-sent');
      };

      it('refuses stock and mm9pdy on the Open link with the Open copy', () => {
        for (const profile of ['stock', 'mm9pdy'] as const) {
          for (const frameBytes of [0x40, 0x80]) {
            mismatch(nus({ profile, frameBytes }), UV5R_MINI_OPEN_LINK_REFUSAL, frameBytes);
          }
        }
      });

      it('refuses open on the stock-family link with the stock copy', () => {
        for (const frameBytes of [0x40, 0x80]) {
          mismatch(
            nus({ linkSpecId: 'uv5r-mini-ffe0', frameBytes }),
            UV5R_MINI_STOCK_LINK_REFUSAL,
            frameBytes,
          );
        }
      });

      it('runs before every other rule', () => {
        // Bad size, length and address would each fail a later rule; L7's copy wins.
        mismatch(nus({ profile: 'stock', frameBytes: 0x60 }), UV5R_MINI_OPEN_LINK_REFUSAL, 0x10);
      });

      it('refuses a missing or unknown link spec id on Bluetooth, on every profile', () => {
        for (const profile of ['stock', 'mm9pdy', 'open'] as const) {
          for (const linkSpecId of [undefined, 'something-else', 'toString']) {
            let caught: unknown;
            try {
              assertUv5rMiniWriteAllowed(0x0000, 0x40, nus({ profile, linkSpecId }));
            } catch (e) {
              caught = e;
            }
            expect(caught).toBeInstanceOf(Uv5rMiniWriteRefusedError);
            const err = caught as Uv5rMiniWriteRefusedError;
            expect(err.message).toMatch(/L7/);
            expect(err.retry).toBe('none');
            expect(err.sent).toBe('nothing-sent');
          }
        }
      });

      it('ignores the link spec id on the cable', () => {
        ok(0x0000, open({ linkSpecId: 'uv5r-mini-ffe0' }));
        ok(0x0000, { ...ctx, linkSpecId: 'uv5r-mini-nus' });
      });
    });

    it('stock and mm9pdy are unchanged by the open list (no 0xC000 on stock)', () => {
      refused(0xc000);
      ok(0xc000, open());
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
