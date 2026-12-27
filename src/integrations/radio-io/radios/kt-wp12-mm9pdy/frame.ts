/** Cable protocol v1 frames: C5 5C, type, sequence, length, payload, CRC-16 (high byte first). */
import { crc16CcittFalse } from '../../kit/checksums.ts';

export const MAX_PAYLOAD = 128;
export const ANSWER_BIT = 0x80;
const SYNC = [0xc5, 0x5c] as const;
const HEAD = 5;

export interface Frame {
  type: number;
  seq: number;
  payload: Uint8Array;
}

export function buildFrame({ type, seq, payload }: Frame): Uint8Array {
  if (payload.length > MAX_PAYLOAD) {
    throw new RangeError(`A frame carries at most ${MAX_PAYLOAD} bytes`);
  }
  const out = new Uint8Array(HEAD + payload.length + 2);
  out.set([...SYNC, type, seq, payload.length]);
  out.set(payload, HEAD);
  const crc = crc16CcittFalse(out.subarray(2, HEAD + payload.length));
  out.set([crc >> 8, crc & 0xff], HEAD + payload.length);
  return out;
}

/** Finds frames in a stream that also carries the radio's status text, damaged frames and old answers. */
export class FrameReader {
  private heard: number[] = [];

  push(bytes: Uint8Array): void {
    for (const b of bytes) this.heard.push(b);
  }

  /** The next good frame, or how many more bytes it takes to tell. Never asks past the end of a frame. */
  next(): Frame | { need: number } {
    for (;;) {
      const { heard } = this;
      let start = heard.findIndex((b, i) => b === SYNC[0] && (heard[i + 1] ?? SYNC[1]) === SYNC[1]);
      if (start < 0) start = heard.length;
      heard.splice(0, start);
      if (heard.length < HEAD) return { need: heard.length < 2 ? 1 : HEAD - heard.length };
      const length = heard[4]!;
      const total = HEAD + length + 2;
      if (length <= MAX_PAYLOAD) {
        if (heard.length < total) return { need: total - heard.length };
        const raw = Uint8Array.from(heard.slice(0, total));
        const crc = crc16CcittFalse(raw.subarray(2, HEAD + length));
        if (raw[total - 2] === crc >> 8 && raw[total - 1] === (crc & 0xff)) {
          heard.splice(0, total);
          return { type: raw[2]!, seq: raw[3]!, payload: raw.slice(HEAD, HEAD + length) };
        }
      }
      // Damaged: a good frame may begin inside it.
      heard.splice(0, 2);
    }
  }
}
