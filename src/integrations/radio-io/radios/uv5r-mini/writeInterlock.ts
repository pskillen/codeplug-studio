import { RadioProtocolError } from '../../kit/errors.ts';

/** Firmware family a Write targets: stock Baofeng, MM9PDY (stock plus the zone table), or Open-UV5R-Mini. */
export type Uv5rMiniWriteProfile = 'stock' | 'mm9pdy' | 'open';

export interface Uv5rMiniWriteContext {
  profile: Uv5rMiniWriteProfile;
  operation: 'write' | 'restore';
  /** W payload bytes on this link: 0x40 (cable) or 0x80 (stock-family Bluetooth). From the link, never a guess. */
  frameBytes: number;
  link: 'serial' | 'ble';
  /** On `ble`: the Bluetooth link spec id (`UV5R_MINI_BLE_LINK_FAMILIES` keys). Unused on `serial`. */
  linkSpecId?: string;
  /** Plain (unciphered) payload of this one frame. Optional so a caller without bytes can still check addresses. */
  payload?: Uint8Array;
}

export class Uv5rMiniWriteRefusedError extends RadioProtocolError {
  readonly address: number;
  constructor(address: number, rule: string, message?: string) {
    super(message ?? `UV-5R Mini write refused at ${hex(address)}: ${rule}`);
    this.name = 'Uv5rMiniWriteRefusedError';
    this.address = address;
  }
}

/** Shown when a stock or MM9PDY build would be written over an Open-UV5R-Mini radio's Bluetooth link (L7). */
export const UV5R_MINI_OPEN_LINK_REFUSAL =
  "This radio runs Open-UV5R-Mini firmware: its Bluetooth link says so. This build's target is for other firmware, so Studio won't write it over Bluetooth. Write it by cable to keep this target, or change the build's target to Baofeng UV-5R Mini (Open-UV5R-Mini) to write over Bluetooth. Nothing was written.";

/** Shown when an Open-UV5R-Mini build would be written over the stock firmware's Bluetooth link (L7). */
export const UV5R_MINI_STOCK_LINK_REFUSAL =
  "This radio's Bluetooth link is the stock firmware's, so it isn't running Open-UV5R-Mini. Change the build's target to the radio's firmware (stock or MM9PDY) and write again. Nothing was written.";

/**
 * L7: the build's firmware family does not match the family the Bluetooth link found. The message is the user
 * copy itself; nothing was sent and rewriting the same build over the same link will not help.
 */
export class Uv5rMiniLinkMismatchError extends Uv5rMiniWriteRefusedError {
  constructor(address: number, copy: string) {
    super(address, 'L7', copy);
    this.name = 'Uv5rMiniLinkMismatchError';
    this.retry = 'none';
    this.sent = 'nothing-sent';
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
 * Open-UV5R-Mini's write map (`src/app/program.c` `in_place()` / `write_block()`, fork c1be427): channels in place,
 * 0x8000 and 0x9000 as exactly one 64-byte frame, 0xA000 in place (Studio stops at 0xA1BF so the radio name record
 * at 0xA800 is never touched), and the zone sector 0xC000-0xCFFF. Inclusive start, exclusive end.
 */
export const UV5R_MINI_OPEN_WRITE_SPANS: readonly (readonly [number, number])[] = [
  [0x0000, 0x8040],
  [0x9000, 0x9040],
  [0xa000, 0xa1c0],
  [0xc000, 0xd000],
];

/** Firmware family of each UV-5R Mini Bluetooth link spec id. */
export const UV5R_MINI_BLE_LINK_FAMILIES: Readonly<Record<string, 'stock-family' | 'open'>> = {
  'uv5r-mini-ffe0': 'stock-family',
  'uv5r-mini-nus': 'open',
};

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
 * mode, settings, the build environment or a link's flags, and no flag disables it. The profile, frame size, link
 * and link spec id come from the caller (the build's target and the open link). Checks, in order, before any byte
 * is sent:
 *
 * - L7 (first, so its copy wins): on a `ble` link, `linkSpecId` names a known UV-5R Mini link
 *   (`UV5R_MINI_BLE_LINK_FAMILIES`), and the profile matches that link's firmware family: `open` only on the
 *   Open-UV5R-Mini link, `stock` / `mm9pdy` only on the stock-family link. A mismatch throws
 *   `Uv5rMiniLinkMismatchError` with the user copy (`UV5R_MINI_OPEN_LINK_REFUSAL`, `UV5R_MINI_STOCK_LINK_REFUSAL`).
 * - L1: `frameBytes` is 0x40 (cable, Open's Bluetooth) or 0x80 (stock-family Bluetooth).
 * - L2: no 0x80 frame on a `serial` link.
 * - L3: `length` equals `frameBytes`, and a given `payload` is that long.
 * - The address is a non-negative integer.
 * - L4: the address is aligned to `frameBytes`.
 * - O2: the `open` profile writes 0x40 frames only, on any link.
 * - The frame's start is not in a refused range (0xE000 up, the log sectors, the clone gaps), on any profile.
 * - L5: on `stock` / `mm9pdy`, the frame lies inside 0x0000-0x803F, 0x9000-0x903F or 0xA000-0xA1BF (`mm9pdy` adds
 *   0xC000-0xCFFF, the zone table). At 0x80 the overhang frames (`UV5R_MINI_OVERHANG_FRAMES`) need only their first
 *   64 bytes inside.
 * - O1: on `open`, the frame lies inside `UV5R_MINI_OPEN_WRITE_SPANS`, Open's own list.
 * - L6: with a payload, an overhang 0x80 frame carries `FF` in bytes 64-127.
 * - L8: `stock` / `mm9pdy` only: no 0x40 frame on a `ble` link (their Bluetooth handler waits for a 132-byte
 *   frame).
 * - W1: `stock` / `mm9pdy` only: with a payload on a `ble` link, the settings frame at 0x9000 keeps Wireless Cps
 *   (`UV5R_MINI_WIRELESS_CPS_BYTE`) at 1, so a Bluetooth Write cannot lock Bluetooth programming off. Open never
 *   reads that byte, so it is kept as read.
 */
export function assertUv5rMiniWriteAllowed(
  address: number,
  length: number,
  ctx: Uv5rMiniWriteContext,
): void {
  const { frameBytes, link, payload } = ctx;
  const stockFamily = ctx.profile === 'stock' || ctx.profile === 'mm9pdy';
  if (link === 'ble') {
    const family =
      ctx.linkSpecId !== undefined && Object.hasOwn(UV5R_MINI_BLE_LINK_FAMILIES, ctx.linkSpecId)
        ? UV5R_MINI_BLE_LINK_FAMILIES[ctx.linkSpecId]
        : undefined;
    if (family === undefined) {
      const err = new Uv5rMiniWriteRefusedError(
        address,
        `L7: unknown Bluetooth link ${ctx.linkSpecId ?? '(none)'}`,
      );
      err.retry = 'none';
      err.sent = 'nothing-sent';
      throw err;
    }
    if (family === 'open' && stockFamily) {
      throw new Uv5rMiniLinkMismatchError(address, UV5R_MINI_OPEN_LINK_REFUSAL);
    }
    if (family === 'stock-family' && !stockFamily) {
      throw new Uv5rMiniLinkMismatchError(address, UV5R_MINI_STOCK_LINK_REFUSAL);
    }
  }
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
  if (ctx.profile === 'open' && frameBytes !== CABLE_FRAME) {
    throw new Uv5rMiniWriteRefusedError(
      address,
      `O2: Open-UV5R-Mini takes 64-byte frames only, not ${frameBytes}`,
    );
  }
  for (const r of ALWAYS_REFUSED) {
    if (address >= r.from && address < r.to) {
      throw new Uv5rMiniWriteRefusedError(address, r.rule);
    }
  }
  if (ctx.profile === 'open') {
    const end = address + frameBytes;
    if (!UV5R_MINI_OPEN_WRITE_SPANS.some(([s, e]) => address >= s && end <= e)) {
      throw new Uv5rMiniWriteRefusedError(address, 'O1: outside the Open-UV5R-Mini write set');
    }
    return;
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
