/**
 * The UV-5R Mini Bluetooth write probe's own allow-list. It lets through the debug read's frames (ident, `F`, `M`,
 * the read cipher-select frame, 64-byte `R` and `E`) and exactly one `W`: 128 bytes at `0x0080`, carrying exactly the
 * bytes this session just read from `0x0080` and `0x00C0`, over the Mini's FFE0 Bluetooth link. Every rule is checked
 * before a byte of the frame leaves; a refusal throws {@link Uv5rMiniBleProbeRefusedError} naming the rule.
 *
 * This is a bench tool, not the Write path: it never goes through the Mini's write interlock, and the interlock is
 * unchanged (it still refuses anything but 64-byte frames).
 */

import { PROGRAM_RW_HEADER_LEN, PROGRAM_RW_WRITE_OPCODE } from '../../../kit/codecs/programRw.ts';
import { RadioProtocolError } from '../../../kit/errors.ts';
import type { BytePipe, RadioLink } from '../../../types.ts';
import { UV5R_MINI_LAYOUT } from '../../uv17pro-family/layout.ts';
import { UV5R_MINI_FFE0_LINK } from '../bleLinks.ts';
import { isUv5rMiniDebugFrameAllowed } from '../debugRead/frameAllowlist.ts';

/** The one address the probe writes. 128-aligned, not on a 4 KiB boundary, so the radio erases no sector. */
export const UV5R_MINI_BLE_PROBE_ADDR = 0x0080;
/** Payload bytes in the probe `W`: one Bluetooth write frame. */
export const UV5R_MINI_BLE_PROBE_BYTES = 0x80;
/** The two 64-byte reads whose replies make up the probe's payload. */
export const UV5R_MINI_BLE_PROBE_READ_ADDRS: readonly number[] = [
  UV5R_MINI_BLE_PROBE_ADDR,
  UV5R_MINI_BLE_PROBE_ADDR + UV5R_MINI_LAYOUT.blockSize,
];

const READ_OPCODE = 0x52;
const BLOCK = UV5R_MINI_LAYOUT.blockSize;
const PROBE_HEADER = Uint8Array.of(
  PROGRAM_RW_WRITE_OPCODE,
  (UV5R_MINI_BLE_PROBE_ADDR >> 8) & 0xff,
  UV5R_MINI_BLE_PROBE_ADDR & 0xff,
  UV5R_MINI_BLE_PROBE_BYTES,
);

/**
 * P1 the link is the Mini's FFE0 Bluetooth link; P2 the `W` is `57 00 80 80`, 132 bytes; P3 one `W` per pipe;
 * P4 `R 0x0080` and `R 0x00C0` answered first; P5 the payload is those two replies' payloads; P6 any other frame.
 */
export type Uv5rMiniBleProbeRule = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6';

const RULE_TEXT: Record<Uv5rMiniBleProbeRule, string> = {
  P1: "the link is not the UV-5R Mini's Bluetooth link",
  P2: 'the write frame is not 128 bytes at 0x0080',
  P3: 'the probe has already sent its one write frame',
  P4: '0x0080 and 0x00C0 were not both read first',
  P5: 'the payload is not exactly the bytes just read',
  P6: 'the frame is outside the probe allow-list',
};

export class Uv5rMiniBleProbeRefusedError extends RadioProtocolError {
  constructor(readonly rule: Uv5rMiniBleProbeRule) {
    super(`UV-5R Mini Bluetooth probe refused a frame (${rule}: ${RULE_TEXT[rule]}).`);
    this.name = 'Uv5rMiniBleProbeRefusedError';
  }
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

interface Exchange {
  tx: Uint8Array;
  rx: number[];
}

/**
 * A BytePipe that sends a frame only if the probe allow-list lets it through, and records each frame with the bytes
 * read after it. Built over the opened Bluetooth pipe by the probe runner; one instance per session.
 */
export class Uv5rMiniBleProbePipe implements BytePipe {
  private readonly exchanges: Exchange[] = [];
  private writeSent = false;

  constructor(private readonly inner: BytePipe) {}

  get link(): RadioLink | undefined {
    return this.inner.link;
  }

  get baudRate(): number | undefined {
    return this.inner.baudRate;
  }

  /** P1: refuse unless the inner pipe is the Mini's FFE0 Bluetooth link. */
  assertLink(): void {
    const link = this.inner.link;
    if (link?.kind !== 'ble' || link.spec.id !== UV5R_MINI_FFE0_LINK.id) {
      throw new Uv5rMiniBleProbeRefusedError('P1');
    }
  }

  /**
   * The raw (still ciphered) payload of this session's most recent answered `R` at `addr`, or `undefined`. An answer
   * is the 68-byte reply `52 AH AL 40` + 64 bytes at the end of what was read after the frame.
   */
  rawReplyPayload(addr: number): Uint8Array | undefined {
    const tx = Uint8Array.of(READ_OPCODE, (addr >> 8) & 0xff, addr & 0xff, BLOCK);
    for (let i = this.exchanges.length - 1; i >= 0; i--) {
      const e = this.exchanges[i]!;
      if (!same(e.tx, tx)) continue;
      if (e.rx.length < PROGRAM_RW_HEADER_LEN + BLOCK) return undefined;
      const reply = Uint8Array.from(e.rx.slice(-(PROGRAM_RW_HEADER_LEN + BLOCK)));
      return same(reply.subarray(0, PROGRAM_RW_HEADER_LEN), tx)
        ? reply.slice(PROGRAM_RW_HEADER_LEN)
        : undefined;
    }
    return undefined;
  }

  /** P4: the probe payload, `R 0x0080`'s raw payload then `R 0x00C0`'s, or a P4 refusal. */
  probePayload(): Uint8Array {
    const parts = UV5R_MINI_BLE_PROBE_READ_ADDRS.map((a) => this.rawReplyPayload(a));
    if (parts.some((p) => !p)) throw new Uv5rMiniBleProbeRefusedError('P4');
    const out = new Uint8Array(UV5R_MINI_BLE_PROBE_BYTES);
    parts.forEach((p, i) => out.set(p!, i * BLOCK));
    return out;
  }

  private check(frame: Uint8Array): void {
    this.assertLink();
    if (frame[0] === PROGRAM_RW_WRITE_OPCODE && frame.length >= PROGRAM_RW_HEADER_LEN) {
      const header = frame.subarray(0, PROGRAM_RW_HEADER_LEN);
      if (
        !same(header, PROBE_HEADER) ||
        frame.length !== PROGRAM_RW_HEADER_LEN + UV5R_MINI_BLE_PROBE_BYTES
      ) {
        throw new Uv5rMiniBleProbeRefusedError('P2');
      }
      if (this.writeSent) throw new Uv5rMiniBleProbeRefusedError('P3');
      const expected = this.probePayload();
      if (!same(frame.subarray(PROGRAM_RW_HEADER_LEN), expected)) {
        throw new Uv5rMiniBleProbeRefusedError('P5');
      }
      return;
    }
    if (!isUv5rMiniDebugFrameAllowed(frame)) throw new Uv5rMiniBleProbeRefusedError('P6');
  }

  async write(data: Uint8Array): Promise<void> {
    // Check, record and send one private copy, so a caller changing its buffer later can't change what is sent.
    const frame = data.slice();
    this.check(frame);
    if (frame[0] === PROGRAM_RW_WRITE_OPCODE) this.writeSent = true;
    this.exchanges.push({ tx: frame, rx: [] });
    await this.inner.write(frame);
  }

  async readExact(n: number, timeoutMs: number): Promise<Uint8Array> {
    const bytes = await this.inner.readExact(n, timeoutMs);
    this.exchanges[this.exchanges.length - 1]?.rx.push(...bytes);
    return bytes;
  }

  async flush(): Promise<void> {
    await this.inner.flush?.();
  }

  async close(): Promise<void> {
    await this.inner.close();
  }

  /** The frames sent so far, in order (copies). */
  sentFrames(): Uint8Array[] {
    return this.exchanges.map((e) => e.tx.slice());
  }
}
