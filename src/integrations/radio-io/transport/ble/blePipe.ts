/**
 * Radio-neutral Bluetooth LE byte pipe. A {@link GattBackend} does the platform GATT work; this class chunks writes,
 * queues notifications and presents the {@link BytePipe} contract.
 */

import { RadioClosedError, RadioLinkAuthError, RadioTimeoutError } from '../../kit/errors.ts';
import type { BytePipe, RadioLink } from '../../types.ts';
import { bleLinkAuthMessage, type BleLinkSpec, type GrantedBleDevice } from './bleLinkSpec.ts';

/** A live GATT connection on the spec whose service was found. */
export interface GattBackendConnection {
  /** The spec whose service was found. */
  readonly spec: BleLinkSpec;
  /** Write one chunk. Reject with {@link RadioLinkAuthError} when the radio wants pairing first. */
  write(chunk: Uint8Array, withResponse: boolean): Promise<void>;
  startNotifications(onNotify: (bytes: Uint8Array) => void): Promise<void>;
  onDisconnect(cb: () => void): void;
  disconnect(): Promise<void>;
}

/** Platform GATT access (Web Bluetooth, Capacitor BLE, or a test fake). */
export interface GattBackend {
  /** Connect and keep the first spec (in order) whose serviceUuid the device has; else throw RadioClosedError. */
  connect(device: GrantedBleDevice, specs: readonly BleLinkSpec[]): Promise<GattBackendConnection>;
}

export interface OpenBlePipeOptions {
  /** Overrides the spec's `interChunkDelayMs`. */
  interChunkDelayMs?: number;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** {@link BytePipe} over a Bluetooth LE link. No baud rate, no `reopen`. */
export class BlePipe implements BytePipe {
  readonly link: RadioLink;
  txBytesWritten = 0;
  private buf = new Uint8Array(0);
  private closed = false;
  private tail: Promise<void> = Promise.resolve();
  private waiters = new Set<() => void>();
  private readonly gap: number;

  constructor(
    private readonly conn: GattBackendConnection,
    opts: OpenBlePipeOptions = {},
  ) {
    this.link = { kind: 'ble', spec: conn.spec };
    this.gap = opts.interChunkDelayMs ?? conn.spec.interChunkDelayMs;
  }

  /** @internal Called by {@link openBlePipe}. */
  async start(): Promise<void> {
    this.conn.onDisconnect(() => this.markClosed());
    try {
      await this.conn.startNotifications((bytes) => {
        if (this.closed) return;
        const next = new Uint8Array(this.buf.length + bytes.length);
        next.set(this.buf);
        next.set(bytes, this.buf.length);
        this.buf = next;
        this.wake();
      });
    } catch (err) {
      // A radio that wants pairing refuses the notify switch the same way it refuses a write.
      if (err instanceof RadioLinkAuthError) {
        throw new RadioLinkAuthError(bleLinkAuthMessage(this.conn.spec));
      }
      throw err;
    }
    await sleep(this.conn.spec.notifySettleMs);
    if (this.closed) throw new RadioClosedError('Bluetooth link closed while opening.');
  }

  private wake(): void {
    const ws = [...this.waiters];
    this.waiters.clear();
    for (const w of ws) w();
  }

  private markClosed(): void {
    this.closed = true;
    this.wake();
  }

  async write(data: Uint8Array): Promise<void> {
    if (this.closed) throw new RadioClosedError('Not connected.');
    const spec = this.conn.spec;
    if (data.length > spec.maxWriteBytes) {
      throw new RangeError(
        `Write of ${data.length} bytes exceeds the link limit of ${spec.maxWriteBytes}.`,
      );
    }
    const job = this.tail.then(async () => {
      const withResponse = spec.writeMode === 'with-response';
      for (let off = 0; off < data.length; off += spec.chunkBytes) {
        if (this.closed) throw new RadioClosedError('Not connected.');
        if (off > 0 && this.gap > 0) await sleep(this.gap);
        const chunk = data.slice(off, off + spec.chunkBytes);
        try {
          await this.conn.write(chunk, withResponse);
        } catch (err) {
          if (err instanceof RadioLinkAuthError) {
            throw new RadioLinkAuthError(bleLinkAuthMessage(spec));
          }
          // Any other GATT write failure means the link is gone: say so, and close the pipe.
          this.markClosed();
          throw new RadioClosedError('The Bluetooth link failed while writing.', { cause: err });
        }
        this.txBytesWritten += chunk.length;
      }
    });
    this.tail = job.catch(() => undefined);
    return job;
  }

  async readExact(n: number, timeoutMs: number): Promise<Uint8Array> {
    if (n < 0) throw new RangeError(`readExact length must be >= 0, got ${n}`);
    if (this.closed) throw new RadioClosedError('Not connected.');
    if (n === 0) return new Uint8Array(0);
    const deadline = Date.now() + timeoutMs;
    while (this.buf.length < n) {
      if (this.closed) throw new RadioClosedError('Bluetooth link closed.');
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new RadioTimeoutError(`Timeout: needed ${n} bytes, have ${this.buf.length}.`);
      }
      await this.waitForGrowth(remaining);
    }
    const out = this.buf.slice(0, n);
    this.buf = this.buf.slice(n);
    return out;
  }

  /** Park until a notification arrives, the link closes, or `ms` elapse. */
  private waitForGrowth(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.waiters.add(done);
    });
  }

  async flush(): Promise<void> {
    if (this.closed) throw new RadioClosedError('Not connected.');
    this.buf = new Uint8Array(0);
  }

  async drain(): Promise<Uint8Array> {
    if (this.closed) throw new RadioClosedError('Not connected.');
    const pending = this.buf;
    this.buf = new Uint8Array(0);
    return pending;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.markClosed();
    try {
      await this.conn.disconnect();
    } catch {
      /* already gone */
    }
  }
}

/** Connect over `backend`, start notifications, wait out the settle time, and return the open pipe. */
export async function openBlePipe(
  backend: GattBackend,
  device: GrantedBleDevice,
  specs: readonly BleLinkSpec[],
  opts?: OpenBlePipeOptions,
): Promise<BlePipe> {
  const conn = await backend.connect(device, specs);
  const pipe = new BlePipe(conn, opts);
  try {
    await pipe.start();
  } catch (err) {
    await pipe.close();
    throw err;
  }
  return pipe;
}
