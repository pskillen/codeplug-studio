/**
 * A UV-5R Mini clone read and written through the real `BlePipe` with a fake GATT link: writes are cut into 20-byte
 * chunks and replies arrive as 20-byte notifications, yet the whole image reads back intact, and a Write in 0x80
 * frames leaves the flash a cable Write would.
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
import { UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK } from '../uv5r-mini/bleLinks.ts';
import { createFakeOpenGatt } from '../uv5r-mini/__fixtures__/fakeOpenGatt.ts';
import { UV5R_MINI_DESCRIPTOR } from '../uv5r-mini/descriptor.ts';
import { Uv5rMiniProtocol } from '../uv5r-mini/protocol.ts';
import { createMemoryMap } from '../../kit/memoryMap.ts';
import type { RadioSession } from '../../types.ts';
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

describe('UV-5R Mini Write over a fake Bluetooth link', () => {
  /** A synthetic clone with Wireless Cps (packed 0x8062, radio 0x9022) on, as a Bluetooth Write requires. */
  function syntheticImage() {
    const image = createMemoryMap(UV5R_MINI_LAYOUT.memTotal);
    for (let i = 0; i < image.size; i++) image.bytes[i] = (i * 29 + (i >> 7)) & 0xff;
    image.bytes[0x8062] = 1;
    return image;
  }

  async function bleWrite(radio: FakeMiniRadio) {
    const backend = createFakeMiniGatt(radio);
    const pipe = await openBlePipe(backend, FAKE_DEVICE, [UV5R_MINI_FFE0_LINK], {
      interChunkDelayMs: 0,
    });
    const protocol = new Uv5rMiniProtocol();
    await protocol.connect(pipe, { settleScale: 0 });
    await protocol.upload(syntheticImage(), {});
    return { backend, pipe, protocol };
  }

  it('writes the clone in 0x80 frames and leaves the flash a cable Write leaves', async () => {
    const radio = new FakeMiniRadio();
    const { pipe } = await bleWrite(radio);
    await pipe.close();
    expect(radio.writes.filter((w) => w[0] === 0x57).every((w) => w.length === 132)).toBe(true);
    expect(radio.wAddresses()).toHaveLength(262);

    const image = syntheticImage();
    for (let i = 0; i < UV5R_MINI_LAYOUT.memStarts.length; i++) {
      const start = UV5R_MINI_LAYOUT.memStarts[i]!;
      const size = UV5R_MINI_LAYOUT.memSizes[i]!;
      const packed = packedOffsetForRadioAddr(UV5R_MINI_LAYOUT, start);
      expect(radio.flash.slice(start, start + size)).toEqual(
        image.bytes.slice(packed, packed + size),
      );
    }
    expect(radio.flash.slice(0xa1c0, 0xa200).every((b) => b === 0xff)).toBe(true);

    const cable = new FakeMiniRadio();
    const cableProto = new Uv17ProProtocol(UV5R_MINI_LAYOUT);
    await cableProto.connect(cable, { settleScale: 0 });
    await cableProto.upload(syntheticImage(), {});
    expect(radio.flash.slice(0x8040, 0x8080)).toEqual(cable.flash.slice(0x8040, 0x8080));
    expect(radio.flash.slice(0x9040, 0x9080)).toEqual(cable.flash.slice(0x9040, 0x9080));
  });

  it.each([
    [undefined, true],
    [0x1000, false],
  ])('Check write over the same link (corruptAt %s) passes: %s', async (corruptAt, ok) => {
    const radio = new FakeMiniRadio();
    radio.corruptAt = corruptAt;
    const { pipe, protocol } = await bleWrite(radio);
    const session = {
      descriptor: UV5R_MINI_DESCRIPTOR,
      pipe,
      radio: protocol,
    } as RadioSession;
    const hooks = UV5R_MINI_DESCRIPTOR.writeVerify!;
    const captured = hooks.captureAfterUpload(session);
    expect(captured?.staging.chunks).toHaveLength(UV5R_MINI_LAYOUT.cloneBlockCount);
    const result = await hooks.runVerify(session, { staging: captured!.staging });
    expect(result.ok).toBe(ok);
    if (!ok) expect(result.staging.mismatches[0]?.address).toBe(0x1000);
    await pipe.close();
  });

  it('the fake link gives a 68-byte W alone no ACK, as the radio does over Bluetooth', async () => {
    const radio = new FakeMiniRadio();
    const backend = createFakeMiniGatt(radio);
    const pipe = await openBlePipe(backend, FAKE_DEVICE, [UV5R_MINI_FFE0_LINK], {
      interChunkDelayMs: 0,
    });
    await pipe.write(new Uint8Array([0x57, 0x00, 0x00, 0x40, ...new Uint8Array(0x40)]));
    await expect(pipe.readExact(1, 50)).rejects.toBeInstanceOf(RadioTimeoutError);
    expect(radio.writes).toHaveLength(0);
    await pipe.close();
  });
});

describe('UV-5R Mini read over a fake Open-UV5R-Mini Nordic UART link', () => {
  const SPECS = [UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK];

  it('reads the whole clone once paired, and the pipe names the NUS link', async () => {
    const radio = new FakeMiniRadio();
    for (let i = 0; i < radio.flash.length; i++) radio.flash[i] = (i * 17 + (i >> 8)) & 0xff;
    const backend = createFakeOpenGatt(radio, { paired: true });
    const pipe = await openBlePipe(backend, FAKE_DEVICE, SPECS, { interChunkDelayMs: 0 });
    expect(pipe.link.kind === 'ble' && pipe.link.spec.id).toBe('uv5r-mini-nus');
    const protocol = new Uv17ProProtocol(UV5R_MINI_LAYOUT);
    await protocol.connect(pipe, { settleScale: 0 });
    const image = await protocol.download({});
    const addrs = radio.rAddresses();
    expect(addrs).toHaveLength(UV5R_MINI_LAYOUT.cloneBlockCount);
    for (const addr of addrs) {
      const packed = packedOffsetForRadioAddr(UV5R_MINI_LAYOUT, addr);
      expect(image.bytes.slice(packed, packed + UV5R_MINI_LAYOUT.blockSize)).toEqual(
        radio.flash.slice(addr, addr + UV5R_MINI_LAYOUT.blockSize),
      );
    }
    for (const w of backend.writes) expect(w.chunk.length).toBeLessThanOrEqual(20);
    await pipe.close();
  });

  it('unpaired: Open refuses the notify switch with the NUS pairing copy and no frame reaches the radio', async () => {
    const radio = new FakeMiniRadio();
    const backend = createFakeOpenGatt(radio, { paired: false });
    const err = await openBlePipe(backend, FAKE_DEVICE, SPECS, { interChunkDelayMs: 0 }).catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(RadioLinkAuthError);
    expect(err.message).toBe(`The radio wants pairing first. ${UV5R_MINI_NUS_LINK.pairingHint}`);
    expect(radio.writes).toHaveLength(0);
  });

  it('unpaired writes are refused too (notify allowed), and nothing is accepted', async () => {
    const radio = new FakeMiniRadio();
    const backend = createFakeOpenGatt(radio, { paired: false });
    backend.notifyAuthRefuse = false;
    const pipe = await openBlePipe(backend, FAKE_DEVICE, SPECS, { interChunkDelayMs: 0 });
    await expect(
      new Uv17ProProtocol(UV5R_MINI_LAYOUT).connect(pipe, { settleScale: 0 }),
    ).rejects.toBeInstanceOf(RadioLinkAuthError);
    expect(radio.writes).toHaveLength(0);
  });
});
