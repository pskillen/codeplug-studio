import { RadioProtocolError } from '../../kit/errors.ts';

export type Uv5rMiniWriteProfile = 'stock' | 'mm9pdy';

export interface Uv5rMiniWriteContext {
  profile: Uv5rMiniWriteProfile;
  operation: 'write' | 'restore';
  /** W payload bytes on this link: 0x40 (cable) or 0x80 (stock-family Bluetooth). From the link, never a guess. */
  frameBytes: number;
  link: 'serial' | 'ble';
  /** Plain (unciphered) payload of this one frame. Optional so a caller without bytes can still check addresses. */
  payload?: Uint8Array;
}

export class Uv5rMiniWriteRefusedError extends RadioProtocolError {
  readonly address: number;
  constructor(address: number, rule: string) {
    super(`UV-5R Mini write refused at ${hex(address)}: ${rule}`);
    this.name = 'Uv5rMiniWriteRefusedError';
    this.address = address;
  }
}

/** Cable W payload size. */
const CABLE_FRAME = 0x40;
/** Stock-family Bluetooth W payload size. */
const BLE_FRAME = 0x80;

/** Inclusive start, exclusive end of each span a Write or Restore may program. */
export const UV5R_MINI_WRITE_ALLOWED_SPANS: readonly (readonly [number, number])[] = [
  [0x0000, 0x8040],
  [0x9000, 0x9040],
  [0xa000, 0xa1c0],
];

/** The MM9PDY zone table sector (MMZ1), allowed on the `mm9pdy` profile only. */
export const UV5R_MINI_MM9PDY_WRITE_SPAN: readonly [number, number] = [0xc000, 0xd000];

/**
 * 0x80 frames whose second half lies past an allowed span (VFO, settings, the end of 0xA000-0xA1BF). The radio
 * keeps only their first 64 bytes; bytes 64-127 must be `FF`.
 */
export const UV5R_MINI_OVERHANG_FRAMES: readonly number[] = [0x8000, 0x9000, 0xa180];

/** Settings byte (radio 0x9022) for Menu > Wireless Cps: 0 turns Bluetooth programming off. */
export const UV5R_MINI_WIRELESS_CPS_BYTE = 0x22;

/** Address of the settings frame that holds the Wireless Cps byte. */
const SETTINGS_FRAME = 0x9000;

/** Profiles whose Bluetooth handler takes only 132-byte (0x80 payload) W frames. */
const BLE_0X80_ONLY_PROFILES: readonly Uv5rMiniWriteProfile[] = ['stock', 'mm9pdy'];

/** Spans refused whatever the profile, with the reason shown in the error. */
const ALWAYS_REFUSED: readonly { from: number; to: number; rule: string }[] = [
  { from: 0xe000, to: Infinity, rule: 'at or above 0xE000 (calibration and reserved flash)' },
  { from: 0xb000, to: 0xc000, rule: 'firmware log sector 0xB000-0xBFFF' },
  { from: 0xd000, to: 0xe000, rule: 'firmware log sector 0xD000-0xDFFF' },
  { from: 0x8040, to: 0x9000, rule: 'gap 0x8040-0x8FFF is not part of the clone' },
  { from: 0x9040, to: 0xa000, rule: 'gap 0x9040-0x9FFF is not part of the clone' },
];

function hex(n: number): string {
  return n < 0 ? `-0x${(-n).toString(16)}` : `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * Throws `Uv5rMiniWriteRefusedError` unless this one W frame may be written. Pure: nothing here reads developer
 * mode, settings, the build environment or a link's flags, and no flag disables it. The frame size and link come
 * from the caller's link. Checks, in order, before any byte is sent:
 *
 * - L1: `frameBytes` is 0x40 (cable) or 0x80 (stock-family Bluetooth).
 * - L2: no 0x80 frame on a `serial` link.
 * - L3: `length` equals `frameBytes`, and a given `payload` is that long.
 * - The address is a non-negative integer.
 * - L4: the address is aligned to `frameBytes`.
 * - The frame's start is not in a refused range (0xE000 up, the log sectors, the clone gaps), on any profile.
 * - L5: the frame lies inside 0x0000-0x803F, 0x9000-0x903F or 0xA000-0xA1BF (`mm9pdy` adds 0xC000-0xCFFF, the
 *   zone table). At 0x80 the overhang frames (`UV5R_MINI_OVERHANG_FRAMES`) need only their first 64 bytes inside.
 * - L6: with a payload, an overhang 0x80 frame carries `FF` in bytes 64-127.
 * - L8: no 0x40 frame on a `ble` link for the `stock` or `mm9pdy` profile (their Bluetooth handler waits for a
 *   132-byte frame).
 * - W1: with a payload on a `ble` link, the settings frame at 0x9000 keeps Wireless Cps
 *   (`UV5R_MINI_WIRELESS_CPS_BYTE`) at 1, so a Bluetooth Write cannot lock Bluetooth programming off.
 */
export function assertUv5rMiniWriteAllowed(
  address: number,
  length: number,
  ctx: Uv5rMiniWriteContext,
): void {
  const { frameBytes, link, payload } = ctx;
  if (frameBytes !== CABLE_FRAME && frameBytes !== BLE_FRAME) {
    throw new Uv5rMiniWriteRefusedError(address, `L1: frame size ${frameBytes} is not 64 or 128`);
  }
  if (frameBytes === BLE_FRAME && link === 'serial') {
    throw new Uv5rMiniWriteRefusedError(
      address,
      'L2: 128-byte frames are Bluetooth only, not the cable',
    );
  }
  if (length !== frameBytes) {
    throw new Uv5rMiniWriteRefusedError(address, `L3: length ${length} is not ${frameBytes}`);
  }
  if (payload !== undefined && payload.length !== length) {
    throw new Uv5rMiniWriteRefusedError(
      address,
      `L3: payload length ${payload.length} is not ${length}`,
    );
  }
  if (!Number.isInteger(address) || address < 0) {
    throw new Uv5rMiniWriteRefusedError(address, 'address must be a non-negative integer');
  }
  if (address % frameBytes !== 0) {
    throw new Uv5rMiniWriteRefusedError(address, `L4: address is not ${frameBytes}-byte aligned`);
  }
  for (const r of ALWAYS_REFUSED) {
    if (address >= r.from && address < r.to) {
      throw new Uv5rMiniWriteRefusedError(address, r.rule);
    }
  }
  const spans =
    ctx.profile === 'mm9pdy'
      ? [...UV5R_MINI_WRITE_ALLOWED_SPANS, UV5R_MINI_MM9PDY_WRITE_SPAN]
      : UV5R_MINI_WRITE_ALLOWED_SPANS;
  const inside = (end: number) => spans.some(([s, e]) => address >= s && end <= e);
  const overhang = frameBytes === BLE_FRAME && UV5R_MINI_OVERHANG_FRAMES.includes(address);
  if (!inside(address + frameBytes) && !(overhang && inside(address + CABLE_FRAME))) {
    throw new Uv5rMiniWriteRefusedError(address, 'L5: outside the write set');
  }
  if (overhang && payload !== undefined && payload.subarray(CABLE_FRAME).some((b) => b !== 0xff)) {
    throw new Uv5rMiniWriteRefusedError(address, 'L6: overhang bytes 64-127 must be FF');
  }
  if (
    frameBytes === CABLE_FRAME &&
    link === 'ble' &&
    BLE_0X80_ONLY_PROFILES.includes(ctx.profile)
  ) {
    throw new Uv5rMiniWriteRefusedError(
      address,
      'L8: 64-byte frames get no ACK over the stock Bluetooth link (it takes 128-byte frames)',
    );
  }
  if (
    payload !== undefined &&
    link === 'ble' &&
    address === SETTINGS_FRAME &&
    payload[UV5R_MINI_WIRELESS_CPS_BYTE] !== 0x01
  ) {
    throw new Uv5rMiniWriteRefusedError(
      address,
      'W1: Wireless Cps must stay on (1) in a Bluetooth Write, or Bluetooth programming locks off',
    );
  }
}
