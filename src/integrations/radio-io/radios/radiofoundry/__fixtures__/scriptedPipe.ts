/** A RadioFoundry cable radio that remembers its codeplug blocks. Tests only. */
import { expect } from 'vitest';
import { crc32Ieee } from '../../../kit/checksums.ts';
import { decodeDebugFrame, encodeDebugFrame } from '../../../kit/codecs/radioFoundryDebugLink.ts';
import { RadioTimeoutError } from '../../../kit/errors.ts';
import type { BytePipe } from '../../../types.ts';
import {
  BLOCK_SIZE,
  CODEPLUG_COMMAND,
  FMT_BLANK,
  FMT_LZ4,
  OP_BEGIN,
  OP_BLOCK,
  OP_COMMIT,
  OP_DATA,
  OP_END,
  OP_INFO,
  OP_READ,
  OP_SUMS,
  PHYSICAL_CODEPLUG_BASE,
  servedBlockAddresses,
} from '../constants.ts';
import { DMR_ID_DATABASE_AREA2_ADDRESS, DMR_ID_DATABASE_IMAGE_END } from '../idDatabase.ts';
import { decodeBlock, encodeBlock } from '../lz4.ts';
import { RADIOFOUNDRY_STORAGE_COMMAND } from '../storageInfo.ts';

const REPLY = CODEPLUG_COMMAND | 0x80;
const DM32UV_VERSION_TEXT =
  'proto=1\ngit=454a5b76\ngit_time=1795365604\nsource=official\nboard=DM-32UV\nfeatures=\n';

export class ScriptedPipe implements BytePipe {
  readonly writes: Uint8Array[] = [];
  readonly beginModes: number[] = [];
  readonly blockAddresses: number[] = [];
  /** Addresses of the blocks a write opened (BLOCK), in order. */
  readonly openedBlocks: number[] = [];
  /** The codeplug base INFO reports. Set it to the board's own. */
  physicalBase: number = PHYSICAL_CODEPLUG_BASE;
  private pending = new Uint8Array(0);
  /** The radio's memory by block address. */
  readonly blocks = new Map<number, Uint8Array>();
  private open: {
    addr: number;
    format: number;
    length: number;
    crc: number;
    stream: number[];
  } | null = null;
  infoStatus = 0;
  /** INFO byte 1 (flags); bit 1 set = storage writable. */
  infoFlags = 0x02;
  beginRefusalReason: number | null = null;
  /** An op that gets no answer. */
  silentOp: number | null = null;
  blockRefusalReason: number | null = null;
  endRefusalReason: number | null = null;
  silent = false;
  /** null = no VERSION reply at all. */
  versionText: string | null = DM32UV_VERSION_TEXT;
  versionStatus = 0;
  versionCommand = 0x82;
  storageStatus = 0;
  storageRegion = 2;
  storageClaimPending = 0;

  constructor(fill: number) {
    for (const addr of servedBlockAddresses()) {
      const block = new Uint8Array(BLOCK_SIZE);
      block.fill(fill);
      this.blocks.set(addr, block);
    }
  }

  block(addr: number): Uint8Array {
    const found = this.blocks.get(addr);
    if (found) return found;
    if (addr >= DMR_ID_DATABASE_AREA2_ADDRESS && addr + BLOCK_SIZE <= DMR_ID_DATABASE_IMAGE_END) {
      const block = new Uint8Array(BLOCK_SIZE);
      block.fill(0xff);
      this.blocks.set(addr, block);
      return block;
    }
    throw new Error(`no block ${addr.toString(16)}`);
  }

  async write(data: Uint8Array): Promise<void> {
    const copy = data.slice();
    this.writes.push(copy);
    if (this.silent) return;
    const request = decodeDebugFrame(copy);
    if (request.command === 0x02) {
      if (this.versionText === null) return;
      const text = this.versionStatus === 0 ? new TextEncoder().encode(this.versionText) : [];
      const payload = Uint8Array.from([this.versionStatus, ...text]);
      this.enqueue(encodeDebugFrame(this.versionCommand, request.seq, payload));
      return;
    }
    if (request.command === RADIOFOUNDRY_STORAGE_COMMAND) {
      let body = new Uint8Array(0);
      if (this.storageStatus === 0) {
        body = new Uint8Array(26);
        body[0] = this.storageRegion;
        body[1] = this.storageClaimPending;
      }
      const payload = new Uint8Array(1 + body.length);
      payload[0] = this.storageStatus;
      if (body.length > 0) payload.set(body, 1);
      this.enqueue(encodeDebugFrame(RADIOFOUNDRY_STORAGE_COMMAND | 0x80, request.seq, payload));
      return;
    }
    expect(request.command).toBe(CODEPLUG_COMMAND);
    const op = request.payload[0]!;
    if (op === this.silentOp) return;
    const args = request.payload.subarray(1);
    let status = op === OP_INFO ? this.infoStatus : 0;
    let body: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    if (status === 0) {
      if (op === OP_INFO) body = infoBody(this.infoFlags, this.physicalBase);
      else if (op === OP_BEGIN && this.beginRefusalReason != null) status = 7;
      else if (op === OP_BLOCK && this.blockRefusalReason != null) status = 7;
      else if (op === OP_END && this.endRefusalReason != null) status = 7;
      else if (op === OP_SUMS) body = this.sums(args);
      else if (op === OP_READ) body = this.read(args);
      else if (op === OP_BEGIN) {
        this.beginModes.push(args[0]!);
        body = Uint8Array.of(0, 0);
      } else if (op === OP_BLOCK) this.blockOpen(args);
      else if (op === OP_DATA) body = this.data(args);
      else if (op === OP_END) status = this.end();
      else if (op === OP_COMMIT) body = new Uint8Array(0);
      else status = 2;
    }
    const refuseReason =
      status === 7
        ? op === OP_BEGIN
          ? this.beginRefusalReason
          : op === OP_BLOCK
            ? this.blockRefusalReason
            : op === OP_END
              ? this.endRefusalReason
              : 7
        : null;
    const payload = new Uint8Array(1 + (status === 0 ? body.length : status === 7 ? 1 : 0));
    payload[0] = status;
    if (status === 0) payload.set(body, 1);
    if (status === 7 && refuseReason != null) payload[1] = refuseReason;
    this.enqueue(encodeDebugFrame(REPLY, request.seq, payload));
  }

  async readExact(n: number): Promise<Uint8Array> {
    if (this.pending.length < n) throw new RadioTimeoutError();
    const out = this.pending.slice(0, n);
    this.pending = this.pending.slice(n);
    return out;
  }

  async close(): Promise<void> {}

  private enqueue(frame: Uint8Array): void {
    const next = new Uint8Array(this.pending.length + frame.length);
    next.set(this.pending, 0);
    next.set(frame, this.pending.length);
    this.pending = next;
  }

  private sums(args: Uint8Array): Uint8Array {
    const start = u32(args, 0);
    const count = args[4]!;
    this.blockAddresses.push(start);
    const body = new Uint8Array(7 + count * 4);
    writeU32(body, 0, start);
    body[4] = count;
    let mask = 0;
    for (let j = 0; j < count; j += 1) {
      const block = this.block(start + j * BLOCK_SIZE);
      if (isBlank(block)) mask |= 1 << j;
      writeU32(body, 7 + j * 4, crc32Ieee(block));
    }
    body[5] = mask & 0xff;
    body[6] = (mask >> 8) & 0xff;
    return body;
  }

  private read(args: Uint8Array): Uint8Array {
    const addr = u32(args, 0);
    const offset = args[4]! | (args[5]! << 8);
    this.blockAddresses.push(addr);
    const block = this.block(addr);
    const blank = isBlank(block);
    const stream = blank ? new Uint8Array(0) : encodeBlock(block);
    const chunk = stream.subarray(offset, Math.min(stream.length, offset + 1000));
    // 13 field bytes, one unused pad, then the LZ4 stream. A parser that
    // starts the stream at byte 13 fails the non-blank round-trip below.
    const body = new Uint8Array(14 + chunk.length);
    writeU32(body, 0, addr);
    body[4] = blank ? FMT_BLANK : FMT_LZ4;
    body[5] = stream.length & 0xff;
    body[6] = (stream.length >> 8) & 0xff;
    writeU32(body, 7, crc32Ieee(block));
    body[11] = offset & 0xff;
    body[12] = (offset >> 8) & 0xff;
    body.set(chunk, 14);
    return body;
  }

  private blockOpen(args: Uint8Array): void {
    const addr = u32(args, 0);
    this.blockAddresses.push(addr);
    this.openedBlocks.push(addr);
    this.open = {
      addr,
      format: args[4]!,
      length: args[5]! | (args[6]! << 8),
      crc: u32(args, 7),
      stream: [],
    };
  }

  private data(args: Uint8Array): Uint8Array {
    if (!this.open) throw new Error('DATA without BLOCK');
    const offset = args[0]! | (args[1]! << 8);
    if (offset !== this.open.stream.length) throw new Error('DATA gap');
    for (let i = 2; i < args.length; i += 1) this.open.stream.push(args[i]!);
    const received = this.open.stream.length;
    return Uint8Array.of(received & 0xff, (received >> 8) & 0xff);
  }

  private end(): number {
    if (!this.open) return 7;
    const { addr, format, length, crc, stream } = this.open;
    this.open = null;
    if (format === FMT_BLANK) {
      const blank = new Uint8Array(BLOCK_SIZE);
      blank.fill(0xff);
      if (crc32Ieee(blank) !== crc) return 7;
      this.blocks.set(addr, blank);
      return 0;
    }
    if (stream.length !== length) return 7;
    const data = decodeBlock(Uint8Array.from(stream), BLOCK_SIZE);
    if (crc32Ieee(data) !== crc) return 7;
    this.blocks.set(addr, data);
    return 0;
  }
}

export function infoBody(flags = 0x02, physicalBase: number = PHYSICAL_CODEPLUG_BASE): Uint8Array {
  const body = new Uint8Array(26);
  body[0] = 1;
  body[1] = flags;
  body[2] = 0x00;
  body[3] = 0x10;
  body[4] = 16;
  body[5] = 61;
  body[6] = 1000 & 0xff;
  body[7] = (1000 >> 8) & 0xff;
  writeU32(body, 8, 0x10000);
  writeU32(body, 12, 0x20000);
  writeU32(body, 16, 0x800000);
  writeU32(body, 20, physicalBase);
  return body;
}

export function writeU32(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

export function u32(source: Uint8Array, offset: number): number {
  return (
    (source[offset]! |
      (source[offset + 1]! << 8) |
      (source[offset + 2]! << 16) |
      (source[offset + 3]! << 24)) >>>
    0
  );
}

export function isBlank(block: Uint8Array): boolean {
  for (let i = 0; i < block.length; i += 1) if (block[i] !== 0xff) return false;
  return true;
}
