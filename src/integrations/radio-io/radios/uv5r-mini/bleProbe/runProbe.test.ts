/**
 * The probe end to end over the real BlePipe and a fake GATT link in front of FakeMiniRadio.
 */
import { describe, expect, it } from 'vitest';

import { openBlePipe } from '../../../transport/ble/blePipe.ts';
import { FAKE_DEVICE } from '../../../transport/ble/__fixtures__/fakeGattBackend.ts';
import type { BytePipe } from '../../../types.ts';
import { UV5R_MINI_LAYOUT } from '../../uv17pro-family/layout.ts';
import { FakeMiniRadio, bytesEqual } from '../__fixtures__/fakeMiniRadio.ts';
import { createFakeMiniGatt } from '../__fixtures__/fakeMiniGatt.ts';
import { UV5R_MINI_FFE0_LINK } from '../bleLinks.ts';
import { Uv5rMiniBleProbeRefusedError } from './probeAllowlist.ts';
import { runUv5rMiniBleProbe } from './runProbe.ts';

function miniWithPattern(): FakeMiniRadio {
  const radio = new FakeMiniRadio();
  for (let i = 0; i < radio.flash.length; i++) radio.flash[i] = (i * 29 + (i >> 7)) & 0xff;
  return radio;
}

describe('runUv5rMiniBleProbe', () => {
  it('sends exactly one 132-byte W at 0x0080, leaves the flash unchanged and ends after an R', async () => {
    const radio = miniWithPattern();
    const flashBefore = radio.flash.slice(0x0080, 0x0100);
    const backend = createFakeMiniGatt(radio);
    const pipe = await openBlePipe(backend, FAKE_DEVICE, [UV5R_MINI_FFE0_LINK], {
      interChunkDelayMs: 0,
    });

    const result = await runUv5rMiniBleProbe(pipe, { settleScale: 0 });

    const ws = radio.writes.filter((w) => w[0] === 0x57);
    expect(ws).toHaveLength(1);
    expect(ws[0]!.length).toBe(132);
    expect(Array.from(ws[0]!.subarray(0, 4))).toEqual([0x57, 0x00, 0x80, 0x80]);
    expect(radio.flash.slice(0x0080, 0x0100)).toEqual(flashBefore);
    expect(result.equal).toBe(true);
    expect(result.before).toEqual(flashBefore);
    expect(result.after).toEqual(flashBefore);
    expect(result.ackMs).toBeGreaterThanOrEqual(0);

    // The last frame is E, and the one before it is an R.
    const last = radio.writes.at(-1)!;
    expect(bytesEqual(last, Uint8Array.of(0x45))).toBe(true);
    expect(radio.writes.at(-2)![0]).toBe(0x52);
    // No upload cipher-select frame and nothing but the read handshake, R, the one W and E.
    const upload = UV5R_MINI_LAYOUT.magics.upload.at(-1)!.send;
    expect(radio.writes.some((w) => bytesEqual(w, upload))).toBe(false);
    expect(radio.rAddresses()).toEqual([0x0080, 0x00c0, 0x0080, 0x00c0]);
    await pipe.close();
  });

  it('reports a read-back that differs', async () => {
    const radio = miniWithPattern();
    radio.corruptAt = 0x0080;
    const backend = createFakeMiniGatt(radio);
    const pipe = await openBlePipe(backend, FAKE_DEVICE, [UV5R_MINI_FFE0_LINK], {
      interChunkDelayMs: 0,
    });
    const result = await runUv5rMiniBleProbe(pipe, { settleScale: 0 });
    expect(result.equal).toBe(false);
    expect(result.after[5]).toBe(result.before[5]! ^ 0x01);
    await pipe.close();
  });

  it('refuses a serial pipe before any byte (P1)', async () => {
    const radio = new FakeMiniRadio();
    const pipe: BytePipe = {
      link: { kind: 'serial' },
      write: (d) => radio.write(d),
      readExact: (n) => radio.readExact(n),
      close: async () => undefined,
    };
    const err = await runUv5rMiniBleProbe(pipe, { settleScale: 0 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Uv5rMiniBleProbeRefusedError);
    expect(radio.writes).toHaveLength(0);
  });
});
