import type { BytePipe } from '../../../types.ts';
import { RadioTimeoutError } from '../../../kit/errors.ts';

export interface FakeBtechOptions {
  identAck?: number;
  fingerprint?: string;
  /** Fingerprint for the Nth ident (1-based); overrides `fingerprint`. */
  fingerprintFor?: (identNumber: number) => string | undefined;
  /** ACK byte for a read reply at this address (default 0x06). */
  readAck?: (addr: number) => number;
  /** Corrupt the reply header for the block at this address. */
  badHeaderAt?: number;
  /** No reply (read or write ACK) for the block at this address (timeout). */
  silentAt?: number;
  /** Byte sent before the 0x06 write ACK for this address (step 05). */
  strayBeforeAck?: (addr: number) => number | undefined;
}

const MAGIC = [0x55, 0x20, 0x18, 0x11, 0x02, 0xff, 0xdc, 0x02];

/** Synchronous BTech clone-protocol responder over an in-memory image (mutated by write frames). */
export class FakeBtechRadio implements BytePipe {
  readonly writes: Uint8Array[] = [];
  readEnds = 0;
  magics = 0;
  private queue: number[] = [];

  constructor(
    readonly image: Uint8Array,
    private readonly opts: FakeBtechOptions = {},
  ) {}

  async write(data: Uint8Array): Promise<void> {
    this.writes.push(data.slice());
    if (data.length === MAGIC.length && MAGIC.every((b, i) => data[i] === b)) {
      this.magics++;
      const ident = new Uint8Array(50);
      ident[0] = this.opts.identAck ?? 0x06;
      const fp = this.opts.fingerprintFor?.(this.magics) ?? this.opts.fingerprint ?? 'WP3094';
      for (let i = 0; i < fp.length; i++) ident[16 + i] = fp.charCodeAt(i);
      this.queue.push(...ident);
    } else if (data.length === 5 && data[0] === 0x06 && data[1] === 0x53) {
      const addr = (data[2] << 8) | data[3];
      const len = data[4];
      if (this.opts.silentAt === addr) return;
      const reply = new Uint8Array(len + 5);
      reply[0] = this.opts.readAck?.(addr) ?? 0x06;
      reply[1] = 0x58;
      reply[2] = data[2];
      reply[3] = data[3];
      reply[4] = this.opts.badHeaderAt === addr ? len ^ 0xff : len;
      reply.set(this.image.subarray(addr, addr + len), 5);
      this.queue.push(...reply);
    } else if (data.length > 5 && data[0] === 0x06 && data[1] === 0x58) {
      const addr = (data[2] << 8) | data[3];
      const len = data[4];
      if (this.opts.silentAt === addr) return;
      this.image.set(data.subarray(5, 5 + len), addr);
      const stray = this.opts.strayBeforeAck?.(addr);
      if (stray !== undefined) this.queue.push(stray);
      this.queue.push(0x06);
    } else if (data.length === 1 && data[0] === 0x06) {
      this.readEnds++;
    }
  }

  async readExact(n: number): Promise<Uint8Array> {
    if (this.queue.length < n) {
      this.queue = [];
      throw new RadioTimeoutError(`Fake radio: ${n} bytes not available`);
    }
    return Uint8Array.from(this.queue.splice(0, n));
  }

  async drain(): Promise<Uint8Array> {
    const out = Uint8Array.from(this.queue);
    this.queue = [];
    return out;
  }

  async close(): Promise<void> {}
}
