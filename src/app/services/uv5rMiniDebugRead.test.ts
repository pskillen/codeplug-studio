import { describe, expect, it, vi } from 'vitest';

import { RadioClosedError, RadioTimeoutError } from '@integrations/radio-io/kit/errors.ts';
import { isUv5rMiniDebugFrameAllowed } from '@integrations/radio-io/radios/uv5r-mini/debugRead/index.ts';
import { FakeMiniRadio } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/fakeMiniRadio.ts';
import { createFakeMiniGatt } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/fakeMiniGatt.ts';
import { UV5R_MINI_FFE0_LINK } from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import { openBlePipe } from '@integrations/radio-io/transport/ble/blePipe.ts';
import { FAKE_DEVICE } from '@integrations/radio-io/transport/ble/__fixtures__/fakeGattBackend.ts';
import type { SerialPortLike } from '@integrations/radio-io/transport/index.ts';
import type { BytePipe } from '@integrations/radio-io/types.ts';

import {
  probeUv5rMiniBluetoothWrite,
  runUv5rMiniDebugFullRead,
  uv5rMiniDebugCapturedVia,
  type Uv5rMiniBleGrant,
} from './uv5rMiniDebugRead.ts';

/** A cable with no radio answering at this rate. */
class SilentPipe implements BytePipe {
  closed = false;
  async write(): Promise<void> {}
  async readExact(): Promise<Uint8Array> {
    throw new RadioTimeoutError('silent');
  }
  async close(): Promise<void> {
    this.closed = true;
  }
}

const port = { close: async () => undefined } as unknown as SerialPortLike;

function radio(): FakeMiniRadio {
  const r = new FakeMiniRadio();
  for (let i = 0; i < r.flash.length; i++) r.flash[i] = (i * 5) & 0xff;
  r.plainFrom = 0xf000;
  return r;
}

describe('runUv5rMiniDebugFullRead', () => {
  it('reads the radio at 115200 and sends only allowlisted frames', async () => {
    const fake = radio();
    const bauds: number[] = [];
    const read = await runUv5rMiniDebugFullRead({
      port,
      settleScale: 0,
      open: async (baud) => {
        bauds.push(baud);
        return fake;
      },
    });
    expect(bauds).toEqual([115200]);
    expect(read.decoded).toEqual(fake.flash);
    expect(fake.writes.every(isUv5rMiniDebugFrameAllowed)).toBe(true);
    expect(fake.wAddresses()).toEqual([]);
  });

  it('retries once at 38400 when 115200 gets no answer, as the codeplug session does', async () => {
    const fake = radio();
    const silent = new SilentPipe();
    const bauds: number[] = [];
    const read = await runUv5rMiniDebugFullRead({
      port,
      settleScale: 0,
      open: async (baud) => {
        bauds.push(baud);
        return baud === 115200 ? silent : fake;
      },
    });
    expect(bauds).toEqual([115200, 38400]);
    expect(silent.closed).toBe(true);
    expect(read.spans).toHaveLength(5);
  });
});

it('closes the pipe when a read is cancelled or fails', async () => {
  for (const mode of ['cancel', 'error'] as const) {
    const fake = radio();
    let closed = false;
    const abort = new AbortController();
    const close = fake.close.bind(fake);
    fake.close = async () => {
      closed = true;
      await close();
    };
    const result = runUv5rMiniDebugFullRead({
      port,
      settleScale: 0,
      open: async () => fake,
      signal: abort.signal,
      // The 'Connect' stage is announced before any pipe is opened; fail from the first read progress, once one is.
      onProgress: (p) => {
        if (p.stage === 'Connect') return;
        if (mode === 'cancel') abort.abort();
        else throw new Error('synthetic failure');
      },
    });
    await expect(result).rejects.toThrow();
    expect(closed).toBe(true);
  }
});

describe('runUv5rMiniDebugFullRead on Firefox + CH340', () => {
  it('on a readable that ends right after open (Firefox + CH340): opens once, sends the ident once, names the driver', async () => {
    const opens: number[] = [];
    const written: Uint8Array[] = [];
    let readable: ReadableStream<Uint8Array> | null = null;
    let writable: WritableStream<Uint8Array> | null = null;
    const closing: SerialPortLike = {
      get readable() {
        return readable;
      },
      get writable() {
        return writable;
      },
      async open({ baudRate }) {
        opens.push(baudRate);
        readable = new ReadableStream<Uint8Array>({ start: (c) => c.close() });
        writable = new WritableStream<Uint8Array>({
          write: (chunk) => void written.push(chunk.slice()),
        });
      },
      async close() {
        readable = null;
        writable = null;
      },
      async setSignals() {},
    };
    const err = await runUv5rMiniDebugFullRead({ port: closing, settleScale: 0 }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RadioClosedError);
    expect((err as Error).message).toMatch(/CH340 driver/);
    expect(opens).toEqual([115200]);
    expect(written.filter((w) => new TextDecoder().decode(w) === 'PROGRAMCOLORPROU')).toHaveLength(
      1,
    );
  });
});

describe('UV-5R Mini debug read over Bluetooth', () => {
  const grant: Uv5rMiniBleGrant = {
    transport: 'ble',
    device: FAKE_DEVICE,
    specs: [UV5R_MINI_FFE0_LINK],
  };

  function bleRadio() {
    const fake = radio();
    const backend = createFakeMiniGatt(fake);
    const opens: { interChunkDelayMs?: number }[] = [];
    let pipe: BytePipe | null = null;
    let closed = false;
    const openBle = async (_g: Uv5rMiniBleGrant, opts: { interChunkDelayMs?: number }) => {
      opens.push(opts);
      const p = await openBlePipe(backend, FAKE_DEVICE, [UV5R_MINI_FFE0_LINK], {
        interChunkDelayMs: 0,
      });
      const close = p.close.bind(p);
      p.close = async () => {
        closed = true;
        await close();
      };
      pipe = p;
      return p;
    };
    return { fake, opens, openBle, pipe: () => pipe, closed: () => closed };
  }

  it('opens the grant once with the page gap, no baud fallback, reads the whole clone and closes', async () => {
    const r = bleRadio();
    const serialOpen = vi.fn();
    const read = await runUv5rMiniDebugFullRead({
      port: grant,
      settleScale: 0,
      interChunkDelayMs: 45,
      open: serialOpen,
      openBle: r.openBle,
    });
    expect(r.opens).toEqual([{ interChunkDelayMs: 45 }]);
    expect(serialOpen).not.toHaveBeenCalled();
    expect(read.decoded).toEqual(r.fake.flash);
    expect(r.fake.writes.every(isUv5rMiniDebugFrameAllowed)).toBe(true);
    expect(r.closed()).toBe(true);
  });

  it('does not retry when the handshake fails, and closes', async () => {
    let opens = 0;
    let closed = false;
    const err = await runUv5rMiniDebugFullRead({
      port: grant,
      settleScale: 0,
      openBle: async () => {
        opens++;
        const silent = new SilentPipe();
        return Object.assign(silent, {
          close: async () => {
            closed = true;
          },
        });
      },
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(opens).toBe(1);
    expect(closed).toBe(true);
  });

  it('runs the write probe over the grant and closes', async () => {
    const r = bleRadio();
    const result = await probeUv5rMiniBluetoothWrite(grant, {
      settleScale: 0,
      interChunkDelayMs: 10,
      openBle: r.openBle,
    });
    expect(result.equal).toBe(true);
    expect(r.opens).toEqual([{ interChunkDelayMs: 10 }]);
    expect(r.fake.wAddresses()).toEqual([0x0080]);
    expect(r.closed()).toBe(true);
  });

  it('names the capture by its link', () => {
    expect(uv5rMiniDebugCapturedVia(grant)).toBe('web-bluetooth');
    expect(uv5rMiniDebugCapturedVia(port)).toBe('web-serial');
  });
});
