/**
 * UV-5R Mini Menu › Wireless Cps (settings byte 0x22, radio 0x9022) on a Bluetooth Write or Restore. Over the stock
 * Bluetooth link (FFE0) Studio always writes it as 1, so a Bluetooth write can never turn Bluetooth programming off.
 * Over the cable, or any other link, the byte goes out as read or as backed up.
 */

import { memoryMapFromBytes } from '../../kit/memoryMap.ts';
import type { MemoryMap, RadioLink } from '../../types.ts';
import { UV5R_MINI_LAYOUT } from '../uv17pro-family/layout.ts';
import { UV5R_MINI_FFE0_LINK } from './bleLinks.ts';
import { UV5R_MINI_WIRELESS_CPS_BYTE } from './writeInterlock.ts';

/** Packed offset of the Wireless Cps byte in the clone (settings at radio 0x9000 pack at `settingsOffset`). */
export const UV5R_MINI_WIRELESS_CPS_PACKED_OFFSET =
  UV5R_MINI_LAYOUT.settingsOffset + UV5R_MINI_WIRELESS_CPS_BYTE;

/** True when a Write or Restore on this link sends Wireless Cps as 1: the stock-family Bluetooth link only. */
export function uv5rMiniKeepsWirelessCpsOn(link: RadioLink | undefined): boolean {
  return link?.kind === 'ble' && link.spec.id === UV5R_MINI_FFE0_LINK.id;
}

/** `image` with Wireless Cps set to 1: `image` itself when it already is, else a copy. */
export function withUv5rMiniWirelessCpsOn(image: MemoryMap): MemoryMap {
  if (image.bytes[UV5R_MINI_WIRELESS_CPS_PACKED_OFFSET] === 1) return image;
  const next = memoryMapFromBytes(image.bytes);
  next.bytes[UV5R_MINI_WIRELESS_CPS_PACKED_OFFSET] = 1;
  return next;
}
