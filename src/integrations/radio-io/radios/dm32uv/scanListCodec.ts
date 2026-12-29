/**
 * DM-32UV scan lists — metadata 0x11 blocks: encode, and the scan settings of a stored record.
 * Block packing follows NeonPlug writeAllData; the record is as in tier-3 contacts-zones-lists.md.
 */

import type { MemoryMap } from '../../types.ts';
import type { RadioScanListDto } from '../../radioWriteProjection.ts';
import { DM32UV_LIMITS } from '@core/radios/baofeng/dm-32uv/limits.ts';
import { DM32_BLOCK_SIZE, DM32_METADATA, DM32_METADATA_OFFSET } from './constants.ts';

export const DM32_SCAN_LIST_ENTRY_SIZE = 57;
export const DM32_SCAN_LIST_MAX_MEMBERS = DM32UV_LIMITS.SCAN_LIST_MEMBERS_MAX;
export const DM32_SCAN_LISTS_MAX = DM32UV_LIMITS.SCAN_LISTS_MAX;

const TE = new TextEncoder();

/** High nibble of `+0x0C`: the channel PTT transmits on during a scan. */
export const DM32_SCAN_TX_MODE = {
  /** The channel the scan was started from. */
  CURRENT: 0,
  /** The channel last heard. */
  LAST_ACTIVE: 1,
  /** The channel at `+0x0F`. Never written: the radio has no known guard for channel 0 here. */
  DESIGNATED: 2,
} as const;

/** Low nibble of `+0x0C`: which channels must match their CTCSS/DCS tone to stop the scan. */
export const DM32_SCAN_TONE_MODE = {
  NOT_DETECTED: 0,
  NON_PRIORITY: 1,
  PRIORITY: 2,
  DETECTED: 3,
} as const;

/** Unit of the hang time byte `+0x0D`. */
export const DM32_SCAN_HANG_UNIT_SECONDS = 0.5;
const SCAN_HANG_SECONDS = 5;

/** `+0x15` bit 1. */
const SCAN_TALKBACK_BIT = 0x02;

/** The scan settings of a stored record. Nibbles are as stored: any value may be there. */
export interface Dm32ScanListSettings {
  txMode: number;
  toneMode: number;
  hangSeconds: number;
  /** Channel numbers; 0 = none. */
  designatedTxChannel: number;
  priorityChannel1: number;
  priorityChannel2: number;
  talkback: boolean;
}

export function decodeDm32ScanListSettings(record: Uint8Array): Dm32ScanListSettings {
  const u16 = (offset: number) => record[offset]! | (record[offset + 1]! << 8);
  return {
    txMode: record[0x0c]! >> 4,
    toneMode: record[0x0c]! & 0x0f,
    hangSeconds: record[0x0d]! * DM32_SCAN_HANG_UNIT_SECONDS,
    designatedTxChannel: u16(0x0f),
    priorityChannel1: u16(0x11),
    priorityChannel2: u16(0x13),
    talkback: (record[0x15]! & SCAN_TALKBACK_BIT) !== 0,
  };
}

/**
 * Encode one scan list (57 bytes).
 * PTT during a scan transmits on the channel last heard, as in the CPS file export, so the record names no
 * transmit channel: `designatedTxChannel` is not written. No priority channels; the scan waits 5 s after a
 * signal ends.
 */
export function encodeDm32ScanList(list: RadioScanListDto): Uint8Array {
  const data = new Uint8Array(DM32_SCAN_LIST_ENTRY_SIZE);
  data.fill(0x00);

  const nameBytes = TE.encode(list.wireName.slice(0, 10));
  const nameLength = Math.min(nameBytes.length, 10);
  data.set(nameBytes.subarray(0, nameLength), 0);
  data[nameLength] = 0;

  const channelCount = Math.min(list.channelNumbers.length, DM32_SCAN_LIST_MAX_MEMBERS);
  // Firmware counts slot 0 (the current channel) then the named members, so a
  // non-empty list stores named + 1 (max 16). An empty projected list stays 0;
  // writing 1 would look like one member. Members themselves stay at +0x1A.
  data[0x0b] = channelCount === 0 ? 0 : channelCount + 1;

  data[0x0c] = (DM32_SCAN_TX_MODE.LAST_ACTIVE << 4) | DM32_SCAN_TONE_MODE.DETECTED;
  data[0x0d] = SCAN_HANG_SECONDS / DM32_SCAN_HANG_UNIT_SECONDS;
  // +0x0E priority types, +0x0F designated channel, +0x11 and +0x13 priority channels: none (0).

  for (let i = 0; i < channelCount; i++) {
    const ch = list.channelNumbers[i]!;
    const off = 0x1a + i * 2;
    data[off] = ch & 0xff;
    data[off + 1] = (ch >>> 8) & 0xff;
  }
  if (channelCount < 15) {
    const end = 0x1a + channelCount * 2;
    data[end] = 0x00;
    data[end + 1] = 0x00;
  }

  return data;
}

export interface Dm32ScanEncodeContext {
  addressBase: number;
  discovered: readonly { address: number; metadata: number }[];
}

/** Entry offset for 1-based list N: (57 * N) - 56 */
export function dm32ScanListEntryOffset(listNum1Based: number): number {
  return DM32_SCAN_LIST_ENTRY_SIZE * listNum1Based - 56;
}

/**
 * Vacant scan-list slot after `0xFF` bank fill — firmware treats `+0x0B` `0xFF` as 255 members
 * (zone vacant-slot parity in `zoneCodec.clearDm32ZoneSlot`).
 */
export function clearDm32VacantScanListSlot(buf: Uint8Array, listNum1Based: number): void {
  const off = dm32ScanListEntryOffset(listNum1Based);
  if (off < 0 || off + DM32_SCAN_LIST_ENTRY_SIZE > buf.length) return;
  buf.fill(0xff, off, off + DM32_SCAN_LIST_ENTRY_SIZE);
  buf[off] = 0x00;
  buf[off + 0x0b] = 0x00;
}

/**
 * Rewrite scan-list block(s) metadata 0x11.
 * Count at byte 0; entries at (57*N)-56.
 */
export function encodeScanListsIntoDm32Image(
  image: MemoryMap,
  ctx: Dm32ScanEncodeContext,
  scanLists: readonly RadioScanListDto[],
): MemoryMap {
  const scanBlocks = ctx.discovered
    .filter((b) => b.metadata === DM32_METADATA.SCAN_LIST)
    .sort((a, b) => a.address - b.address);
  if (scanBlocks.length === 0) return image;

  const lists = scanLists.slice(0, DM32_SCAN_LISTS_MAX);
  const encoded = lists.map((l) => encodeDm32ScanList(l));

  // Concatenate into a contiguous buffer large enough for all entries
  const totalSize = Math.max(
    DM32_BLOCK_SIZE,
    dm32ScanListEntryOffset(encoded.length) + DM32_SCAN_LIST_ENTRY_SIZE,
  );
  const all = new Uint8Array(totalSize);
  all.fill(0xff);
  all[0] = encoded.length & 0xff;
  for (let i = 0; i < encoded.length; i++) {
    const off = dm32ScanListEntryOffset(i + 1);
    all.set(encoded[i]!, off);
  }
  for (let n = encoded.length + 1; n <= DM32_SCAN_LISTS_MAX; n++) {
    clearDm32VacantScanListSlot(all, n);
  }

  for (let blockIdx = 0; blockIdx < scanBlocks.length; blockIdx++) {
    const block = scanBlocks[blockIdx]!;
    const base = block.address - ctx.addressBase;
    const slice = all.subarray(blockIdx * DM32_BLOCK_SIZE, (blockIdx + 1) * DM32_BLOCK_SIZE);
    const chunk = new Uint8Array(DM32_BLOCK_SIZE);
    chunk.fill(0xff);
    chunk.set(slice.subarray(0, Math.min(slice.length, DM32_BLOCK_SIZE)));
    if (blockIdx === 0) {
      chunk[0] = encoded.length & 0xff;
    }
    chunk[DM32_METADATA_OFFSET] = DM32_METADATA.SCAN_LIST;
    image.set(base, chunk);
  }

  return image;
}
