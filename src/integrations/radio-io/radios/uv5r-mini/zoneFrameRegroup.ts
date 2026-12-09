/**
 * UV-5R Mini MM9PDY zone table frames at the link's frame size. The encoder and the Restore planner work in 64-byte
 * frames; over Bluetooth the radio takes only 128-byte frames, so each 64-byte frame is regrouped into the aligned
 * 128-byte frame that holds it, with that frame's bytes taken from the final sector image.
 */

import { RadioProtocolError } from '../../kit/errors.ts';
import {
  MMZ1_BASE,
  MMZ1_FRAME_BYTES,
  MMZ1_HEADER_ADDR,
  MMZ1_SECTOR_BYTES,
  type Uv5rMiniZoneFrame,
} from './modData/index.ts';

/**
 * The zone table frames at `frameBytes`. At 64 bytes they are returned unchanged. Otherwise each frame maps to its
 * `frameBytes`-aligned frame in the sector; a target frame is kept at its first touch, in input order, with that
 * slice of `sector` as its bytes. So the header frame (0xC000) stays first, and the write that erases the sector
 * also carries whatever else that frame holds. Throws `RadioProtocolError` when the first frame is not the header,
 * a frame leaves the sector, or `sector` is not the 4 KiB sector image.
 */
export function regroupUv5rMiniZoneFrames(
  frames: readonly Uv5rMiniZoneFrame[],
  sector: Uint8Array,
  frameBytes: number,
): Uv5rMiniZoneFrame[] {
  if (frames.length > 0 && frames[0]!.address !== MMZ1_HEADER_ADDR) {
    throw new RadioProtocolError(
      `UV-5R Mini zone table: the first frame must be the header at 0x${MMZ1_HEADER_ADDR.toString(16)}`,
    );
  }
  for (const { address, bytes } of frames) {
    if (address < MMZ1_BASE || address + bytes.length > MMZ1_BASE + MMZ1_SECTOR_BYTES) {
      throw new RadioProtocolError(
        `UV-5R Mini zone table: frame 0x${address.toString(16)} leaves the table sector`,
      );
    }
  }
  if (frameBytes === MMZ1_FRAME_BYTES) return [...frames];
  if (
    !Number.isInteger(frameBytes) ||
    frameBytes <= 0 ||
    frameBytes % MMZ1_FRAME_BYTES !== 0 ||
    MMZ1_SECTOR_BYTES % frameBytes !== 0
  ) {
    throw new RadioProtocolError(`UV-5R Mini zone table: no ${frameBytes}-byte frames`);
  }
  if (sector.length !== MMZ1_SECTOR_BYTES) {
    throw new RadioProtocolError(
      `UV-5R Mini zone table: the sector image must be ${MMZ1_SECTOR_BYTES} bytes, got ${sector.length}`,
    );
  }
  const seen = new Set<number>();
  const out: Uv5rMiniZoneFrame[] = [];
  for (const { address } of frames) {
    const target = address - ((address - MMZ1_BASE) % frameBytes);
    if (seen.has(target)) continue;
    seen.add(target);
    const off = target - MMZ1_BASE;
    out.push({ address: target, bytes: sector.slice(off, off + frameBytes) });
  }
  return out;
}
