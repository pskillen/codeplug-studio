/**
 * UV-17Pro family write frames sized by the link. Reads always run at `layout.blockSize`; a Write or Restore sends
 * `W` frames at the size the pipe's link says (a Bluetooth link spec's `writeFrameBytes`, else `blockSize`). A frame
 * whose span ends part-way through carries `FF` after the in-span bytes, and Check write stages only the in-span
 * bytes, in `blockSize` pieces, so it compares what the radio keeps.
 */

import type { BytePipe, MemoryMap } from '../../types.ts';
import type { Uv17ProLayout } from './layout.ts';

/** One `W` frame: its radio address and how many leading payload bytes lie in the span. The rest are `FF`. */
export interface Uv17ProWriteFrame {
  readonly address: number;
  readonly inSpanBytes: number;
}

/** A radio address range a Write or Restore programs. */
export interface Uv17ProWriteSpan {
  readonly radioAddr: number;
  readonly size: number;
}

export function packedOffsetForRadioAddr(layout: Uv17ProLayout, radioAddr: number): number {
  let packed = 0;
  for (let i = 0; i < layout.memStarts.length; i++) {
    const start = layout.memStarts[i]!;
    const size = layout.memSizes[i]!;
    if (radioAddr >= start && radioAddr < start + size) {
      return packed + (radioAddr - start);
    }
    packed += size;
  }
  throw new RangeError(`Radio address 0x${radioAddr.toString(16)} not in MEM_* regions`);
}

/** The layout's MEM spans, in clone order. */
export function uv17ProCloneSpans(layout: Uv17ProLayout): Uv17ProWriteSpan[] {
  return layout.memStarts.map((radioAddr, i) => ({ radioAddr, size: layout.memSizes[i]! }));
}

/** `W` payload size on this pipe: a Bluetooth link spec's `writeFrameBytes`, else the layout's block size. */
export function writeFrameBytesFor(layout: Uv17ProLayout, pipe: BytePipe): number {
  const link = pipe.link;
  if (link?.kind === 'ble') return link.spec.writeFrameBytes ?? layout.blockSize;
  return layout.blockSize;
}

/** ACK wait per `W` frame: the layout's, raised to a Bluetooth link spec's `ackTimeoutMs` floor. */
export function writeAckTimeoutFor(layout: Uv17ProLayout, pipe: BytePipe): number {
  const link = pipe.link;
  const floor = link?.kind === 'ble' ? (link.spec.ackTimeoutMs ?? 0) : 0;
  return Math.max(layout.writeAckTimeoutMs, floor);
}

/**
 * Frames covering each span in `frameBytes` steps, in order. A span's last frame may run past its end
 * (`inSpanBytes` < `frameBytes`). A span start not aligned to `frameBytes` throws `RangeError`.
 */
export function listWriteFrames(
  frameBytes: number,
  spans: readonly Uv17ProWriteSpan[],
): Uv17ProWriteFrame[] {
  if (!Number.isInteger(frameBytes) || frameBytes <= 0) {
    throw new RangeError(`Write frame size ${frameBytes} is not a positive integer`);
  }
  const frames: Uv17ProWriteFrame[] = [];
  for (const { radioAddr, size } of spans) {
    if (radioAddr % frameBytes !== 0) {
      throw new RangeError(
        `Span at 0x${radioAddr.toString(16)} is not aligned to ${frameBytes}-byte write frames`,
      );
    }
    for (let off = 0; off < size; off += frameBytes) {
      frames.push({ address: radioAddr + off, inSpanBytes: Math.min(frameBytes, size - off) });
    }
  }
  return frames;
}

/** Plain payload for one frame: the packed image's in-span bytes, then `FF` to `frameBytes`. */
export function writeFramePayload(
  layout: Uv17ProLayout,
  image: MemoryMap,
  frame: Uv17ProWriteFrame,
  frameBytes: number,
): Uint8Array {
  const payload = new Uint8Array(frameBytes).fill(0xff);
  payload.set(image.get(packedOffsetForRadioAddr(layout, frame.address), frame.inSpanBytes));
  return payload;
}

/**
 * Staging for Check write: the in-span bytes only, in `blockSize` pieces, so verify (which reads back at
 * `blockSize`) compares what the radio keeps.
 */
export function stagingChunksForFrame(
  frame: Uv17ProWriteFrame,
  payload: Uint8Array,
  blockSize: number,
): { address: number; data: Uint8Array }[] {
  const chunks: { address: number; data: Uint8Array }[] = [];
  for (let off = 0; off < frame.inSpanBytes; off += blockSize) {
    const end = Math.min(off + blockSize, frame.inSpanBytes);
    chunks.push({ address: frame.address + off, data: payload.slice(off, end) });
  }
  return chunks;
}
