/**
 * BTech clone-protocol framing (the CHIRP "BTech family" protocol). Framing only: the magic, fingerprints and
 * model names live in the radio modules. Cite: CHIRP chirp/drivers/btech.py `_make_frame` l. 382, `_recv` l. 391-417,
 * `_upload` l. 519-575.
 *
 * Deliberately not exported from `kit/index.ts`: the write-frame builder may only be reached by modules that import
 * this file by path (a source test allow-lists them).
 */
import type { BytePipe } from '../../types.ts';
import { RadioProtocolError } from '../errors.ts';

export const BTECH_ACK = 0x06;
export const BTECH_ALT_READ_ACK = 0x05;
export const BTECH_READ_CMD = 0x53;
export const BTECH_DATA_CMD = 0x58;

const REPLY_OVERHEAD = 5; // ACK + cmd + addr hi + addr lo + len

function hex2(b: number): string {
  return `0x${b.toString(16).padStart(2, '0')}`;
}
function hex4(a: number): string {
  return `0x${a.toString(16).padStart(4, '0')}`;
}

/** `06 53 hi lo len`. */
export function makeBtechReadFrame(addr: number, len: number): Uint8Array {
  return Uint8Array.of(BTECH_ACK, BTECH_READ_CMD, (addr >> 8) & 0xff, addr & 0xff, len & 0xff);
}

/** `06 58 hi lo len` + payload. */
export function makeBtechWriteFrame(addr: number, len: number, payload: Uint8Array): Uint8Array {
  if (payload.length !== len) {
    throw new RangeError(`BTech write payload is ${payload.length} bytes, frame says ${len}`);
  }
  const frame = new Uint8Array(REPLY_OVERHEAD + len);
  frame.set([BTECH_ACK, BTECH_DATA_CMD, (addr >> 8) & 0xff, addr & 0xff, len & 0xff]);
  frame.set(payload, REPLY_OVERHEAD);
  return frame;
}

/** Validate a read reply (ACK, `58 hi lo len`, data) and return a copy of the data. */
export function parseBtechReadReply(reply: Uint8Array, addr: number, len: number): Uint8Array {
  if (reply.length !== len + REPLY_OVERHEAD) {
    throw new RadioProtocolError(`Short read of block ${hex4(addr)}`);
  }
  if (reply[0] !== BTECH_ACK && reply[0] !== BTECH_ALT_READ_ACK) {
    throw new RadioProtocolError(`Bad ACK ${hex2(reply[0])} in block ${hex4(addr)}`);
  }
  if (
    reply[1] !== BTECH_DATA_CMD ||
    reply[2] !== ((addr >> 8) & 0xff) ||
    reply[3] !== (addr & 0xff) ||
    reply[4] !== (len & 0xff)
  ) {
    throw new RadioProtocolError(`Invalid header for block ${hex4(addr)}`);
  }
  return reply.slice(REPLY_OVERHEAD);
}

/** Read the write ACK: `06`, or one stray byte then `06`. */
export async function readBtechWriteAck(
  pipe: BytePipe,
  timeoutMs: number,
  addr: number,
  onStray?: (b: number) => void,
): Promise<void> {
  const first = (await pipe.readExact(1, timeoutMs))[0];
  if (first === BTECH_ACK) return;
  onStray?.(first);
  const second = (await pipe.readExact(1, timeoutMs))[0];
  if (second === BTECH_ACK) return;
  throw new RadioProtocolError(
    `Unexpected ACK sequence ${hex2(first)} ${hex2(second)} after block ${hex4(addr)}`,
  );
}
