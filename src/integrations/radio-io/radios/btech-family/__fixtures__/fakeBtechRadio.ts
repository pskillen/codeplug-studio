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
  /**
   * Restart model (bench: the radio reboots after the read's final 0x06). It ignores every write for `silentMs`,
   * then emits the startup banner and answers a fresh magic. `neverReturns` keeps it silent for good.
   */
  restartAfterEnd?: { silentMs: number; neverReturns?: boolean };
  /**
   * Boot model (bench: a boot takes ~5 s, the banner prints part-way, then silence). After the read's final 0x06 the
   * radio boots for `bootMs`, printing the banner at `bannerAtMs`; every write during the boot is recorded in
   * `writesDuringBoot`, and a magic during the boot restarts the boot (and prints the banner again).
   */
  bootAfterEnd?: { bootMs: number; bannerAtMs: number };
  /** Reply to the read of this block with the startup banner (the radio rebooted mid-read). */
  bannerAt?: number;
}

export const FAKE_BTECH_BANNER = Uint8Array.from('Uart functional '.padEnd(80, '.'), (c) =>
  c.charCodeAt(0),
);

const MAGIC = [0x55, 0x20, 0x18, 0x11, 0x02, 0xff, 0xdc, 0x02];

/** Synchronous BTech clone-protocol responder over an in-memory image (mutated by write frames). */
export class FakeBtechRadio implements BytePipe {
  readonly writes: Uint8Array[] = [];
  readEnds = 0;
  /** Writes (any bytes) that arrived while the radio was booting. */
  readonly writesDuringBoot: Uint8Array[] = [];
  boots = 0;
  magics = 0;
  private queue: number[] = [];
  private restartUntil = 0;
  private bootUntil = 0;
  private bannerTimer: ReturnType<typeof setTimeout> | undefined;
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor(
    readonly image: Uint8Array,
    private readonly opts: FakeBtechOptions = {},
  ) {}

  async write(data: Uint8Array): Promise<void> {
    this.writes.push(data.slice());
    if (Date.now() < this.restartUntil) return;
    if (Date.now() < this.bootUntil) {
      this.writesDuringBoot.push(data.slice());
      if (data.length === MAGIC.length && MAGIC.every((b, i) => data[i] === b)) this.startBoot();
      return;
    }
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
      if (this.opts.bannerAt === addr) {
        this.queue.push(...FAKE_BTECH_BANNER.subarray(0, len + 5));
        return;
      }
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
      // The radio restarts after an upload session too: the last block (below the upload end) ends it.
      if (this.opts.bootAfterEnd && addr + len >= 0x3100) this.startBoot(true);
    } else if (data.length === 1 && data[0] === 0x06) {
      this.readEnds++;
      if (this.opts.bootAfterEnd) this.startBoot();
      const restart = this.opts.restartAfterEnd;
      if (restart) {
        this.restartUntil = restart.neverReturns ? Infinity : Date.now() + restart.silentMs;
        if (!restart.neverReturns) {
          this.timers.push(
            setTimeout(() => this.queue.push(...FAKE_BTECH_BANNER), restart.silentMs),
          );
        }
      }
    }
  }

  private startBoot(keepQueue = false): void {
    const boot = this.opts.bootAfterEnd!;
    this.boots++;
    this.bootUntil = Date.now() + boot.bootMs;
    if (!keepQueue) this.queue = [];
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => this.queue.push(...FAKE_BTECH_BANNER), boot.bannerAtMs);
    this.timers.push(this.bannerTimer);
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

  async close(): Promise<void> {
    for (const t of this.timers) clearTimeout(t);
  }
}
