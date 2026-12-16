/**
 * Fake UV-5R Mini over a 64 KiB external flash, for the MM9PDY Write, Backup and Restore tests. Acks every W (storing
 * as many payload bytes as its length byte says, but only the first 64 at 0x8000 and 0x9000) and answers R from flash. A W to a 4 KiB-aligned address erases that sector first, as the radio's clone handler does.
 *
 * With `sessionDropMs` set it also models the clone session on `Date.now()` (use fake timers): the ident opens a
 * session, the radio ends it that long after the last byte it received, and outside a session it answers only an
 * ident and drops everything else without a reply. Inside a session a second ident gets no reply.
 *
 * With `firmware: 'open'` it follows Open-UV5R-Mini's write map instead (`src/app/program.c` `in_place()` /
 * `write_block()`): channels 0x0000-0x7FFF, 0xA000-0xAFFF and the zone sector 0xC000-0xCFFF in place; 0x8000 and
 * 0x9000 as exactly one 64-byte frame; any other `W` is NAKed (`0x15`) and stores nothing. Only a `W` at 0xC000
 * erases (the zone sector). An `R` outside the map answers `FF`.
 *
 * `openVersion` picks which Open release: `1.0.25` (default) mirrors `program.c` on main (zones at 0xC000-0xCFFF);
 * `1.0.23` mirrors `program-v1.0.23.c`, which has no zones: a `W` in the zone sector is NAKed like any other `W`
 * outside the map, and an `R` there answers `FF` (as a blank table does on 1.0.24+). In that file a NAK from
 * `write_block` does not set `s_failed` (only a failed flush does), so later `W`s inside the map are still acked.
 *
 * `bufferedFlash` (Open only) follows `program.c`'s 4 KiB sector buffer instead of writing flash at once: the
 * in-place areas go into the buffer, which is flushed (erase, then program) when a `W` moves to another sector and at
 * {@link FakeMiniRadio.endSession}. `failNextFlush` makes the next flush fail: the sector is left erased, the frame
 * that caused it is NAKed and the failure latches (`s_failed`): every later `W` is NAKed until the session ends. As
 * in `program.c`, the buffer keeps the failed sector's new bytes, so an `R` there still answers them.
 */

import type { BytePipe } from '../../../types.ts';
import { PROGRAM_RW_ACK } from '../../../kit/codecs/programRw.ts';
import { RadioTimeoutError } from '../../../kit/errors.ts';
import { uv17ProCrypt } from '../../uv17pro-family/crypt.ts';
import { UV5R_MINI_LAYOUT as layout } from '../../uv17pro-family/layout.ts';
import { fakeMagicReply } from '../../uv17pro-family/magicReplyTestKit.ts';
import { MMZ1_BASE, MMZ1_END } from '../modData/index.ts';

/** `W` addresses where the radio stores only the first `blockSize` bytes (VFO 0x8000, settings 0x9000). */
const KEEPS_FIRST_BLOCK_ONLY: readonly number[] = [0x8000, 0x9000];

/** Open-UV5R-Mini's NAK for a `W` outside its write map. */
export const OPEN_UV5R_MINI_NAK = 0x15;

/** Open-UV5R-Mini releases the fake can follow: 1.0.23 (no zones) and 1.0.25 (zones, the flasher's default). */
export type FakeOpenVersion = '1.0.23' | '1.0.25';

/** Whether Open-UV5R-Mini accepts a `W` of `len` payload bytes at `addr`. */
function openAcceptsWrite(addr: number, len: number, version: FakeOpenVersion): boolean {
  const end = addr + len;
  if (end <= 0x8000) return true;
  if ((addr === 0x8000 || addr === 0x9000) && len === layout.blockSize) return true;
  if (addr >= 0xa000 && end <= 0xb000) return true;
  return version !== '1.0.23' && addr >= MMZ1_BASE && end <= MMZ1_END;
}

/** Whether Open-UV5R-Mini answers an `R` at `addr` from flash (else `FF`). */
function openReadsFromFlash(addr: number, version: FakeOpenVersion): boolean {
  return (
    addr < 0x8000 ||
    addr === 0x8000 ||
    addr === 0x9000 ||
    (addr >= 0xa000 && addr < 0xb000) ||
    (version !== '1.0.23' && addr >= MMZ1_BASE && addr < MMZ1_END)
  );
}

export interface FakeMiniRadioOptions {
  /** `open`: Open-UV5R-Mini's write map, NAKs and erase rule. Default `stock`. */
  firmware?: 'stock' | 'open';
  /** With `firmware: 'open'`: which release. Default `1.0.25`. */
  openVersion?: FakeOpenVersion;
  /** With `firmware: 'open'`: model `program.c`'s sector buffer and its flush. Default off (flash written at once). */
  bufferedFlash?: boolean;
}

const SECTOR = 0x1000;

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export class FakeMiniRadio implements BytePipe {
  readonly writes: Uint8Array[] = [];
  readonly flash = new Uint8Array(0x10000).fill(0xff);
  private buf = new Uint8Array(0);
  /** Stop acking (and storing) after this many W frames: an interrupted Write. */
  ackLimit = Infinity;
  /** NAK (and do not store) the `W` at this address, whatever the firmware: a refusal the fake would not make. */
  nakAt: number | undefined;
  /** Corrupt the stored copy of the frame at this address (verify must catch it). */
  corruptAt: number | undefined;
  /** Model the clone session: it ends this many ms after the last byte received. Unset: always in session. */
  sessionDropMs: number | undefined;
  /** Send `R` replies at this address and above plain, as the radio does from `0xF000`. Unset: XOR every reply. */
  plainFrom: number | undefined;
  /** Which firmware's write map and erase rule the fake follows. */
  readonly firmware: 'stock' | 'open';
  /** The Open release when `firmware` is `open`. */
  readonly openVersion: FakeOpenVersion;
  /** Make the next sector-buffer flush fail (`bufferedFlash` only). */
  failNextFlush = false;
  /** Arm {@link failNextFlush} when a `W` arrives at this address (so the flush that frame causes fails). */
  failFlushOnWriteAt: number | undefined;
  private readonly buffered: boolean;
  private secAddr = -1;
  private sec = new Uint8Array(SECTOR);
  private secDirty = false;
  private failed = false;
  private inSession = false;
  private lastRxAt = 0;

  constructor(
    private readonly modelPrefix: Uint8Array | undefined = layout.modelReplyPrefix,
    opts: FakeMiniRadioOptions = {},
  ) {
    this.firmware = opts.firmware ?? 'stock';
    this.openVersion = opts.openVersion ?? '1.0.25';
    this.buffered = this.firmware === 'open' && opts.bufferedFlash === true;
  }

  private enqueue(chunk: Uint8Array): void {
    const next = new Uint8Array(this.buf.length + chunk.length);
    next.set(this.buf);
    next.set(chunk, this.buf.length);
    this.buf = next;
  }

  async write(data: Uint8Array): Promise<void> {
    this.writes.push(data.slice());
    if (this.sessionDropMs !== undefined) {
      const now = Date.now();
      if (this.inSession && now - this.lastRxAt > this.sessionDropMs) this.inSession = false;
      this.lastRxAt = now;
      if (bytesEqual(data, layout.ident)) {
        if (this.inSession) return;
        this.inSession = true;
        return this.enqueue(new Uint8Array([PROGRAM_RW_ACK]));
      }
      if (!this.inSession) return;
    }
    if (bytesEqual(data, layout.ident)) return this.enqueue(new Uint8Array([PROGRAM_RW_ACK]));
    for (const m of [...layout.magics.read, ...layout.magics.upload]) {
      if (bytesEqual(data, m.send))
        return this.enqueue(fakeMagicReply(m.send, m.responseLen, this.modelPrefix));
    }
    const addr = (data[1]! << 8) | data[2]!;
    if (data[0] === 0x57) {
      if (this.wAddresses().length > this.ackLimit) return;
      // The frame's length byte says how many payload bytes it carries (64 on the cable, 0x80 over Bluetooth).
      const plain = uv17ProCrypt(data.subarray(4, 4 + data[3]!), layout.defaultEncrsym);
      if (addr === this.nakAt) return this.enqueue(new Uint8Array([OPEN_UV5R_MINI_NAK]));
      if (this.buffered) return this.enqueue(new Uint8Array([this.bufferedWrite(addr, plain)]));
      if (this.firmware === 'open') {
        if (!openAcceptsWrite(addr, plain.length, this.openVersion)) {
          return this.enqueue(new Uint8Array([OPEN_UV5R_MINI_NAK]));
        }
        if (addr === MMZ1_BASE) this.flash.fill(0xff, MMZ1_BASE, MMZ1_END);
        this.flash.set(plain, addr);
        if (addr === this.corruptAt) this.flash[addr + 5] ^= 0x01;
        return this.enqueue(new Uint8Array([PROGRAM_RW_ACK]));
      }
      if (addr % 0x1000 === 0) this.flash.fill(0xff, addr, addr + 0x1000);
      // At the VFO and settings frames the radio keeps only the first 64 bytes of a longer payload.
      const kept = KEEPS_FIRST_BLOCK_ONLY.includes(addr)
        ? plain.subarray(0, layout.blockSize)
        : plain;
      this.flash.set(kept, addr);
      if (addr === this.corruptAt) this.flash[addr + 5] ^= 0x01;
      this.enqueue(new Uint8Array([PROGRAM_RW_ACK]));
      return;
    }
    if (data[0] === 0x52) {
      const fromBuffer =
        this.buffered && this.secAddr >= 0 && (addr & ~(SECTOR - 1)) === this.secAddr;
      const plain =
        this.firmware === 'open' && !openReadsFromFlash(addr, this.openVersion)
          ? new Uint8Array(layout.blockSize).fill(0xff)
          : fromBuffer
            ? this.sec.slice(addr - this.secAddr, addr - this.secAddr + layout.blockSize)
            : this.flash.slice(addr, addr + layout.blockSize);
      const frame = new Uint8Array(4 + layout.blockSize);
      frame.set([0x52, (addr >> 8) & 0xff, addr & 0xff, layout.blockSize]);
      const plainReply = this.plainFrom !== undefined && addr >= this.plainFrom;
      frame.set(plainReply ? plain : uv17ProCrypt(plain, layout.defaultEncrsym), 4);
      this.enqueue(frame);
    }
  }

  /** `program.c` `flush()`: write a dirty buffer to flash (or fail, leaving the sector erased). */
  private flushBuffer(): boolean {
    let ok = true;
    if (this.secAddr >= 0 && this.secDirty) {
      this.flash.fill(0xff, this.secAddr, this.secAddr + SECTOR);
      if (this.failNextFlush) {
        this.failNextFlush = false;
        ok = false;
      } else {
        this.flash.set(this.sec, this.secAddr);
      }
    }
    this.secDirty = false;
    if (!ok) this.failed = true;
    return ok;
  }

  /** `program.c` `load_sector()`. */
  private loadSector(addr: number): boolean {
    const a = addr & ~(SECTOR - 1);
    if (this.secAddr === a) return true;
    if (!this.flushBuffer()) return false;
    this.sec = this.flash.slice(a, a + SECTOR);
    this.secAddr = a;
    return true;
  }

  /** `program.c` `ack(!s_failed && write_block(...))`: the reply byte. */
  private bufferedWrite(addr: number, plain: Uint8Array): number {
    if (this.failed) return OPEN_UV5R_MINI_NAK;
    if (addr === this.failFlushOnWriteAt) this.failNextFlush = true;
    const len = plain.length;
    const zones = this.openVersion !== '1.0.23' && addr >= MMZ1_BASE && addr + len <= MMZ1_END;
    const inPlace = addr + len <= 0x8000 || (addr >= 0xa000 && addr + len <= 0xb000) || zones;
    if (inPlace) {
      if (!this.loadSector(addr)) return OPEN_UV5R_MINI_NAK;
      if (addr === MMZ1_BASE) {
        this.sec.fill(0xff);
        this.secDirty = true;
      }
      for (let i = 0; i < len; i++) {
        const at = addr + i - this.secAddr;
        if (this.sec[at] !== plain[i]) {
          this.sec[at] = plain[i]!;
          this.secDirty = true;
        }
      }
      return PROGRAM_RW_ACK;
    }
    if ((addr === 0x8000 || addr === 0x9000) && len === layout.blockSize) {
      this.flash.set(plain, addr);
      return PROGRAM_RW_ACK;
    }
    return OPEN_UV5R_MINI_NAK;
  }

  /** The session ends (`program.c` `session()`): flush the buffer, then start clean. */
  endSession(): void {
    if (this.buffered) this.flushBuffer();
    this.secAddr = -1;
    this.secDirty = false;
    this.failed = false;
  }

  async readExact(n: number): Promise<Uint8Array> {
    if (this.buf.length < n) {
      throw new RadioTimeoutError(`FakeMiniRadio: needed ${n}, have ${this.buf.length}`);
    }
    const out = this.buf.slice(0, n);
    this.buf = this.buf.slice(n);
    return out;
  }

  /** Return and clear the queued reply bytes (for a transport that delivers them itself). */
  takePending(): Uint8Array {
    const out = this.buf;
    this.buf = new Uint8Array(0);
    return out;
  }

  async flush(): Promise<void> {
    this.buf = new Uint8Array(0);
  }

  async close(): Promise<void> {
    /* no-op */
  }

  /** Every frame the radio was sent, as `ident`, `W`, `R` or `magic`, in order. */
  frameLog(): string[] {
    return this.writes.map((w) => {
      if (bytesEqual(w, layout.ident)) return 'ident';
      if (w[0] === 0x57) return 'W';
      if (w[0] === 0x52) return 'R';
      return 'magic';
    });
  }

  wAddresses(): number[] {
    return this.writes.filter((w) => w[0] === 0x57).map((w) => (w[1]! << 8) | w[2]!);
  }

  rAddresses(): number[] {
    return this.writes.filter((w) => w[0] === 0x52).map((w) => (w[1]! << 8) | w[2]!);
  }

  sector(): Uint8Array {
    return this.flash.slice(MMZ1_BASE, MMZ1_END);
  }
}
