/**
 * A UV-5R Mini clone read through the real `BlePipe` with a fake GATT link: writes are cut into 20-byte chunks and
 * replies arrive as 20-byte notifications, yet the whole image reads back intact.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RadioClosedError,
  RadioLinkAuthError,
  RadioTimeoutError,
  RadioWrongIdentError,
} from '../../kit/errors.ts';
import { fakeGattBackend } from '../../transport/ble/__fixtures__/fakeGattBackend.ts';
import { openBlePipe } from '../../transport/ble/blePipe.ts';
import { FAKE_DEVICE } from '../../transport/ble/__fixtures__/fakeGattBackend.ts';
import { FakeMiniRadio } from '../uv5r-mini/__fixtures__/fakeMiniRadio.ts';
import { createFakeMiniGatt } from '../uv5r-mini/__fixtures__/fakeMiniGatt.ts';
import { UV5R_MINI_FFE0_LINK } from '../uv5r-mini/bleLinks.ts';
import { UV5R_MINI_LAYOUT } from './layout.ts';
import { packedOffsetForRadioAddr, Uv17ProProtocol } from './protocol.ts';

describe('UV-5R Mini read over a fake Bluetooth link', () => {
  it.each([20, 7])('reads the whole clone with %i-byte notifications', async (notifyBytes) => {
    const radio = new FakeMiniRadio();
    for (let i = 0; i < radio.flash.length; i++) radio.flash[i] = (i * 31 + (i >> 8)) & 0xff;
    const backend = createFakeMiniGatt(radio, { notifyBytes });
    const pipe = await openBlePipe(backend, FAKE_DEVICE, [UV5R_MINI_FFE0_LINK], {
      interChunkDelayMs: 0,
    });
    expect(pipe.link).toEqual({ kind: 'ble', spec: UV5R_MINI_FFE0_LINK });
    expect(pipe.link.kind === 'ble' && pipe.link.spec.id).toBe('uv5r-mini-ffe0');

    const protocol = new Uv17ProProtocol(UV5R_MINI_LAYOUT);
    await protocol.connect(pipe, { settleScale: 0 });
    const image = await protocol.download({});

    const blockSize = UV5R_MINI_LAYOUT.blockSize;
    const addrs = radio.rAddresses();
    expect(addrs).toHaveLength(UV5R_MINI_LAYOUT.cloneBlockCount);
    for (const addr of addrs) {
      const packed = packedOffsetForRadioAddr(UV5R_MINI_LAYOUT, addr);
      expect(image.bytes.slice(packed, packed + blockSize)).toEqual(
        radio.flash.slice(addr, addr + blockSize),
      );
    }
    expect(backend.writes.length).toBeGreaterThan(addrs.length);
    for (const w of backend.writes) {
      expect(w.chunk.length).toBeLessThanOrEqual(20);
      expect(w.withResponse).toBe(true);
    }
    await pipe.close();
  });
});

describe('UV-5R Mini handshake failures over Bluetooth', () => {
  afterEach(() => vi.useRealTimers());

  async function openFake() {
    const backend = fakeGattBackend([UV5R_MINI_FFE0_LINK.serviceUuid]);
    const pipe = await openBlePipe(backend, FAKE_DEVICE, [UV5R_MINI_FFE0_LINK], {
      interChunkDelayMs: 0,
    });
    return { backend, pipe };
  }

  it('a GATT write failure surfaces as RadioClosedError, not an ident failure', async () => {
    const { backend, pipe } = await openFake();
    backend.writeError = new Error('GATT write failed');
    const err = await new Uv17ProProtocol(UV5R_MINI_LAYOUT)
      .connect(pipe, { settleScale: 0 })
      .catch((e) => e);
    expect(err).toBeInstanceOf(RadioClosedError);
    expect((err as Error).cause).toBe(backend.writeError);
  });

  it('a pairing refusal surfaces as RadioLinkAuthError, unwrapped', async () => {
    const { backend, pipe } = await openFake();
    backend.authRefuse = true;
    await expect(
      new Uv17ProProtocol(UV5R_MINI_LAYOUT).connect(pipe, { settleScale: 0 }),
    ).rejects.toBeInstanceOf(RadioLinkAuthError);
  });

  it('a silent radio is an ident failure whose cause is the timeout', async () => {
    const { pipe } = await openFake();
    vi.useFakeTimers();
    const p = new Uv17ProProtocol(UV5R_MINI_LAYOUT)
      .connect(pipe, { settleScale: 0 })
      .catch((e) => e);
    await vi.advanceTimersByTimeAsync(UV5R_MINI_LAYOUT.identTimeoutMs + 1000);
    const err = await p;
    expect(err).toBeInstanceOf(RadioWrongIdentError);
    expect((err as Error).cause).toBeInstanceOf(RadioTimeoutError);
  });
});
