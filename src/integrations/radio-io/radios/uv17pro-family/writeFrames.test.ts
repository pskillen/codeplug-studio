import { describe, expect, it } from 'vitest';
import type { BytePipe } from '../../types.ts';
import { createMemoryMap } from '../../kit/memoryMap.ts';
import { UV5R_MINI_FFE0_LINK } from '../uv5r-mini/bleLinks.ts';
import { UV21_PRO_V2_LAYOUT, UV5R_MINI_LAYOUT as layout } from './layout.ts';
import {
  listWriteFrames,
  packedOffsetForRadioAddr,
  stagingChunksForFrame,
  uv17ProCloneSpans,
  writeAckTimeoutFor,
  writeFrameBytesFor,
  writeFramePayload,
} from './writeFrames.ts';

const serialPipe = {} as BytePipe;
const blePipe = { link: { kind: 'ble', spec: UV5R_MINI_FFE0_LINK } } as BytePipe;

function steps(start: number, end: number, step: number): number[] {
  const out: number[] = [];
  for (let a = start; a < end; a += step) out.push(a);
  return out;
}

describe('writeFrameBytesFor / writeAckTimeoutFor', () => {
  it('uses the block size and the layout ACK wait on serial (or no link)', () => {
    expect(writeFrameBytesFor(layout, serialPipe)).toBe(0x40);
    expect(writeFrameBytesFor(layout, { link: { kind: 'serial' } } as BytePipe)).toBe(0x40);
    expect(writeAckTimeoutFor(layout, serialPipe)).toBe(400);
  });

  it("uses the FFE0 link's frame size and ACK floor over Bluetooth", () => {
    expect(writeFrameBytesFor(layout, blePipe)).toBe(UV5R_MINI_FFE0_LINK.writeFrameBytes);
    expect(writeFrameBytesFor(layout, blePipe)).toBe(0x80);
    expect(writeAckTimeoutFor(layout, blePipe)).toBe(1500);
  });

  it('falls back to the block size and layout wait for a link spec without them', () => {
    const bare = {
      ...UV5R_MINI_FFE0_LINK,
      writeFrameBytes: undefined,
      ackTimeoutMs: undefined,
    };
    const pipe = { link: { kind: 'ble', spec: bare } } as BytePipe;
    expect(writeFrameBytesFor(layout, pipe)).toBe(0x40);
    expect(writeAckTimeoutFor(layout, pipe)).toBe(400);
  });

  it('never lowers the ACK wait below the layout', () => {
    const quick = { ...UV5R_MINI_FFE0_LINK, ackTimeoutMs: 100 };
    expect(writeAckTimeoutFor(layout, { link: { kind: 'ble', spec: quick } } as BytePipe)).toBe(
      400,
    );
  });
});

describe('listWriteFrames', () => {
  it('at the block size equals the read block list (521 Mini frames, all in span)', () => {
    const frames = listWriteFrames(0x40, uv17ProCloneSpans(layout));
    expect(frames.map((f) => f.address)).toEqual([
      ...steps(0x0000, 0x8040, 0x40),
      ...steps(0x9000, 0x9040, 0x40),
      ...steps(0xa000, 0xa1c0, 0x40),
    ]);
    expect(frames).toHaveLength(layout.cloneBlockCount);
    expect(frames.every((f) => f.inSpanBytes === 0x40)).toBe(true);
  });

  it('at the block size covers the UV-21Pro V2 clone block by block too', () => {
    const frames = listWriteFrames(0x40, uv17ProCloneSpans(UV21_PRO_V2_LAYOUT));
    expect(frames).toHaveLength(UV21_PRO_V2_LAYOUT.cloneBlockCount);
  });

  it('at 0x80 lists the 262 Mini frames, three with 64 bytes in span', () => {
    const frames = listWriteFrames(0x80, uv17ProCloneSpans(layout));
    expect(frames).toHaveLength(262);
    expect(frames.slice(0, 256).map((f) => f.address)).toEqual(steps(0x0000, 0x8000, 0x80));
    expect(frames.slice(0, 256).every((f) => f.inSpanBytes === 0x80)).toBe(true);
    expect(frames.slice(256)).toEqual([
      { address: 0x8000, inSpanBytes: 0x40 },
      { address: 0x9000, inSpanBytes: 0x40 },
      { address: 0xa000, inSpanBytes: 0x80 },
      { address: 0xa080, inSpanBytes: 0x80 },
      { address: 0xa100, inSpanBytes: 0x80 },
      { address: 0xa180, inSpanBytes: 0x40 },
    ]);
  });

  it('refuses a span start not aligned to the frame size', () => {
    expect(() => listWriteFrames(0x80, [{ radioAddr: 0x9040, size: 0x40 }])).toThrow(RangeError);
  });
});

describe('writeFramePayload / stagingChunksForFrame', () => {
  const image = createMemoryMap(layout.memTotal);
  for (let i = 0; i < layout.memTotal; i++) image.bytes[i] = (i * 7 + 3) & 0xff;

  it('fills the bytes past the span with FF', () => {
    const payload = writeFramePayload(layout, image, { address: 0x8000, inSpanBytes: 0x40 }, 0x80);
    expect(payload).toHaveLength(0x80);
    const packed = packedOffsetForRadioAddr(layout, 0x8000);
    expect(payload.subarray(0, 0x40)).toEqual(image.bytes.subarray(packed, packed + 0x40));
    expect(payload.subarray(0x40).every((b) => b === 0xff)).toBe(true);
  });

  it('a whole frame carries the image bytes only', () => {
    const payload = writeFramePayload(layout, image, { address: 0x0080, inSpanBytes: 0x80 }, 0x80);
    expect(payload).toEqual(image.bytes.slice(0x80, 0x100));
  });

  it('stages the in-span bytes in block-size pieces', () => {
    const payload = new Uint8Array(0x80).map((_, i) => i);
    expect(stagingChunksForFrame({ address: 0xa000, inSpanBytes: 0x80 }, payload, 0x40)).toEqual([
      { address: 0xa000, data: payload.slice(0, 0x40) },
      { address: 0xa040, data: payload.slice(0x40) },
    ]);
    expect(stagingChunksForFrame({ address: 0xa180, inSpanBytes: 0x40 }, payload, 0x40)).toEqual([
      { address: 0xa180, data: payload.slice(0, 0x40) },
    ]);
  });

  it('stages the same 521 chunks at 0x80 as at 0x40', () => {
    const stage = (frameBytes: number) =>
      listWriteFrames(frameBytes, uv17ProCloneSpans(layout)).flatMap((f) =>
        stagingChunksForFrame(f, writeFramePayload(layout, image, f, frameBytes), 0x40),
      );
    const cable = stage(0x40);
    expect(cable).toHaveLength(521);
    expect(stage(0x80)).toEqual(cable);
  });
});
