import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BytePipe } from '../../types.ts';
import { RadioClosedError, RadioLinkAuthError, RadioTimeoutError } from '../../kit/errors.ts';
import { openBlePipe } from './blePipe.ts';
import { bleLinkAuthMessage, bleUuid16, type BleLinkSpec } from './bleLinkSpec.ts';
import { FAKE_DEVICE, fakeGattBackend } from './__fixtures__/fakeGattBackend.ts';

const SPEC: BleLinkSpec = {
  id: 'test',
  requestFilters: 'accept-all',
  serviceUuid: bleUuid16(0xffe0),
  writeCharacteristicUuid: bleUuid16(0xffe1),
  notifyCharacteristicUuid: bleUuid16(0xffe1),
  writeMode: 'without-response',
  chunkBytes: 20,
  interChunkDelayMs: 10,
  notifySettleMs: 50,
  maxWriteBytes: 100,
  pairing: 'none',
};

async function open(spec = SPEC) {
  const fake = fakeGattBackend([spec.serviceUuid]);
  const p = openBlePipe(fake, FAKE_DEVICE, [spec]);
  await vi.advanceTimersByTimeAsync(spec.notifySettleMs);
  return { fake, pipe: await p };
}

describe('blePipe', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('bleUuid16 expands', () => {
    expect(bleUuid16(0xffe0)).toBe('0000ffe0-0000-1000-8000-00805f9b34fb');
  });

  it('starts notifications before open resolves and waits the settle time', async () => {
    const fake = fakeGattBackend([SPEC.serviceUuid]);
    let resolved = false;
    const p = openBlePipe(fake, FAKE_DEVICE, [SPEC]).then((x) => {
      resolved = true;
      return x;
    });
    await vi.advanceTimersByTimeAsync(49);
    expect(fake.notifyStarted).toBe(true);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const pipe = await p;
    expect(resolved).toBe(true);
    expect(pipe.link).toEqual({ kind: 'ble', spec: SPEC });
    expect((pipe as BytePipe).baudRate).toBeUndefined();
  });

  it('chunks writes in order with the gap', async () => {
    const { fake, pipe } = await open();
    const data = Uint8Array.from({ length: 50 }, (_, i) => i);
    const w = pipe.write(data);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.writes.length).toBe(1);
    await vi.advanceTimersByTimeAsync(10);
    expect(fake.writes.length).toBe(2);
    await vi.advanceTimersByTimeAsync(10);
    await w;
    expect(fake.writes.map((x) => x.chunk.length)).toEqual([20, 20, 10]);
    expect(fake.writes.every((x) => !x.withResponse)).toBe(true);
    expect(Uint8Array.from(fake.writes.flatMap((x) => [...x.chunk]))).toEqual(data);
    expect(pipe.txBytesWritten).toBe(50);
  });

  it('uses with-response from writeMode and the opts delay override', async () => {
    const spec = { ...SPEC, writeMode: 'with-response' as const };
    const fake = fakeGattBackend([spec.serviceUuid]);
    const p = openBlePipe(fake, FAKE_DEVICE, [spec], { interChunkDelayMs: 0 });
    await vi.advanceTimersByTimeAsync(50);
    const pipe = await p;
    await pipe.write(new Uint8Array(40));
    expect(fake.writes.length).toBe(2);
    expect(fake.writes[0]!.withResponse).toBe(true);
  });

  it('concurrent writes do not interleave', async () => {
    const { fake, pipe } = await open();
    const a = pipe.write(new Uint8Array(40).fill(1));
    const b = pipe.write(new Uint8Array(40).fill(2));
    await vi.advanceTimersByTimeAsync(200);
    await Promise.all([a, b]);
    expect(fake.writes.map((x) => x.chunk[0])).toEqual([1, 1, 2, 2]);
  });

  it('reassembles chunked notifications', async () => {
    const { fake, pipe } = await open();
    const reply = Uint8Array.from({ length: 68 }, (_, i) => i);
    const r = pipe.readExact(68, 1000);
    fake.notifyChunked(reply, 20);
    expect(await r).toEqual(reply);
  });

  it('readExact parks until a notification (no timer wakeups) and times out', async () => {
    const { fake, pipe } = await open();
    const r = pipe.readExact(4, 5000);
    fake.notify(Uint8Array.of(1, 2));
    await vi.advanceTimersByTimeAsync(0);
    // Only the one deadline timer is pending: no spinning.
    expect(vi.getTimerCount()).toBe(1);
    fake.notify(Uint8Array.of(3, 4));
    expect(await r).toEqual(Uint8Array.of(1, 2, 3, 4));
    const t = pipe.readExact(4, 100);
    const assertion = expect(t).rejects.toBeInstanceOf(RadioTimeoutError);
    await vi.advanceTimersByTimeAsync(101);
    await assertion;
  });

  it('refuses writes above maxWriteBytes, accepts exactly the max', async () => {
    const { fake, pipe } = await open({ ...SPEC, interChunkDelayMs: 0 });
    await expect(pipe.write(new Uint8Array(101))).rejects.toBeInstanceOf(RangeError);
    expect(fake.writes.length).toBe(0);
    await pipe.write(new Uint8Array(100));
    expect(fake.writes.length).toBe(5);
  });

  it('cut rejects pending and later calls with RadioClosedError', async () => {
    const { fake, pipe } = await open();
    const r = pipe.readExact(4, 5000);
    const assertion = expect(r).rejects.toBeInstanceOf(RadioClosedError);
    fake.cut();
    await assertion;
    await expect(pipe.readExact(1, 10)).rejects.toBeInstanceOf(RadioClosedError);
    await expect(pipe.write(new Uint8Array(1))).rejects.toBeInstanceOf(RadioClosedError);
  });

  it('close disconnects and closes the pipe', async () => {
    const { fake, pipe } = await open();
    await pipe.close();
    expect(fake.disconnected).toBe(true);
    await expect(pipe.write(new Uint8Array(1))).rejects.toBeInstanceOf(RadioClosedError);
  });

  it('flush and drain', async () => {
    const { fake, pipe } = await open();
    fake.notify(Uint8Array.of(1, 2, 3));
    expect(await pipe.drain!()).toEqual(Uint8Array.of(1, 2, 3));
    expect(await pipe.drain!()).toEqual(new Uint8Array(0));
    fake.notify(Uint8Array.of(9));
    await pipe.flush!();
    expect(await pipe.drain!()).toEqual(new Uint8Array(0));
  });

  it('a non-auth write failure becomes RadioClosedError (cause kept) and closes the pipe', async () => {
    const { fake, pipe } = await open();
    fake.writeError = new Error('GATT write failed');
    const w = pipe.write(new Uint8Array(1)).catch((e) => e);
    await vi.advanceTimersByTimeAsync(0);
    const err = await w;
    expect(err).toBeInstanceOf(RadioClosedError);
    expect(err.cause).toBe(fake.writeError);
    await expect(pipe.readExact(1, 10)).rejects.toBeInstanceOf(RadioClosedError);
  });

  it('flush and drain after close throw RadioClosedError', async () => {
    const { pipe } = await open();
    await pipe.close();
    await expect(pipe.flush!()).rejects.toBeInstanceOf(RadioClosedError);
    await expect(pipe.drain!()).rejects.toBeInstanceOf(RadioClosedError);
  });

  it('maps auth refusal to RadioLinkAuthError', async () => {
    const { fake, pipe } = await open();
    fake.authRefuse = true;
    const w = expect(pipe.write(new Uint8Array(1))).rejects.toBeInstanceOf(RadioLinkAuthError);
    await vi.advanceTimersByTimeAsync(0);
    await w;
  });

  it('an auth refusal carries the spec pairing hint, on write and on starting notifications', async () => {
    const hinted: BleLinkSpec = { ...SPEC, pairingHint: 'Press 5 and type the KEY.' };
    const msg = 'The radio wants pairing first. Press 5 and type the KEY.';
    expect(bleLinkAuthMessage(hinted)).toBe(msg);
    expect(bleLinkAuthMessage(SPEC)).toBe('The radio wants pairing first.');
    const { fake, pipe } = await open(hinted);
    fake.authRefuse = true;
    const w = pipe.write(new Uint8Array(1)).catch((e) => e);
    await vi.advanceTimersByTimeAsync(0);
    const err = await w;
    expect(err).toBeInstanceOf(RadioLinkAuthError);
    expect(err.message).toBe(msg);

    const refusing = fakeGattBackend([hinted.serviceUuid]);
    refusing.notifyAuthRefuse = true;
    const opened = openBlePipe(refusing, FAKE_DEVICE, [hinted]).catch((e) => e);
    await vi.advanceTimersByTimeAsync(hinted.notifySettleMs);
    const err2 = await opened;
    expect(err2).toBeInstanceOf(RadioLinkAuthError);
    expect(err2.message).toBe(msg);
  });

  it('a spec without a pairing hint keeps the bare message', async () => {
    const { fake, pipe } = await open();
    fake.authRefuse = true;
    const w = pipe.write(new Uint8Array(1)).catch((e) => e);
    await vi.advanceTimersByTimeAsync(0);
    expect((await w).message).toBe('The radio wants pairing first.');
  });

  it('keeps the first spec whose service the device has (a NUS-only device skips FFE0)', async () => {
    const nus = { ...SPEC, id: 'nus', serviceUuid: '6e400001-b5a3-f393-e0a9-e50e24dcca9e' };
    const fake = fakeGattBackend([nus.serviceUuid]);
    const p = openBlePipe(fake, FAKE_DEVICE, [SPEC, nus]);
    await vi.advanceTimersByTimeAsync(nus.notifySettleMs);
    const pipe = await p;
    expect(pipe.link.kind === 'ble' && pipe.link.spec.id).toBe('nus');
  });

  it('throws RadioClosedError when no spec service is found', async () => {
    const fake = fakeGattBackend([bleUuid16(0x1234)]);
    await expect(openBlePipe(fake, FAKE_DEVICE, [SPEC])).rejects.toBeInstanceOf(RadioClosedError);
  });
});
