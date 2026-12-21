/**
 * dPMR conventional (kind 7) wire codec for the RadioFoundry settings area
 * (RadioFoundry docs/spec/dpmr-codeplug.md, commit ac2d8f582 on feat/d890-dpmr). The base record
 * is the receive-only DMR stand-in; the contact and per-channel DMR ID are not read.
 *
 * The 9-byte parameter block, little endian: flags (bit 0 configured addressing, bit 1 the channel
 * code is explicit, bit 2 squelch on every call), channel code, Common ID, called ID (3 bytes), own
 * ID (3 bytes). A short block reads its missing bytes as 0.
 */
import {
  DPMR_CHANNEL_CODE_MAX,
  DPMR_COMMON_ID_ALL_CALL,
  DPMR_COMMON_ID_MAX,
  DPMR_COMMON_ID_MIN,
  dpmrAddressToDialed,
  dpmrDialedToAddress,
} from '@core/domain/dpmrAddress.ts';
import type { DpmrAddressing, DpmrSquelch } from '@core/models/library.ts';

export const RADIOFOUNDRY_KIND_DPMR = 7;
export const DPMR_BLOCK_LENGTH = 9;

const FLAG_CONFIGURED = 0x01;
const FLAG_EXPLICIT_CODE = 0x02;
const FLAG_SQUELCH_ALL = 0x04;

/** Studio's own readings of the wire values; no null: the codec sees the zero values. */
export interface DpmrChannelBlock {
  addressing: DpmrAddressing;
  /** Null follows the frequency. */
  channelCode: number | null;
  /** 1-254 or 255. */
  commonId: number;
  /** 24-bit; 0 is every station. */
  calledAddress: number;
  /** 24-bit; 0 is the radio-wide one. */
  ownAddress: number;
  squelch: DpmrSquelch;
}

export function isDpmrChannelCode(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= DPMR_CHANNEL_CODE_MAX;
}

export function isDpmrCommonId(value: number): boolean {
  return (
    Number.isInteger(value) &&
    ((value >= DPMR_COMMON_ID_MIN && value <= DPMR_COMMON_ID_MAX) ||
      value === DPMR_COMMON_ID_ALL_CALL)
  );
}

function put24(out: Uint8Array, at: number, value: number): void {
  out[at] = value & 0xff;
  out[at + 1] = (value >> 8) & 0xff;
  out[at + 2] = (value >> 16) & 0xff;
}

function get24(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);
}

/**
 * The 9-byte block. Initial addressing leaves the two addresses at 0 and configured addressing
 * leaves the Common ID at 0: the radio reads only the half its flag selects. Values out of range
 * are the caller's to refuse.
 */
export function encodeDpmrChannelBlock(block: DpmrChannelBlock): Uint8Array {
  const out = new Uint8Array(DPMR_BLOCK_LENGTH);
  const configured = block.addressing === 'configured';
  out[0] =
    (configured ? FLAG_CONFIGURED : 0) |
    (block.channelCode != null ? FLAG_EXPLICIT_CODE : 0) |
    (block.squelch === 'all' ? FLAG_SQUELCH_ALL : 0);
  out[1] = block.channelCode != null ? block.channelCode & 0x3f : 0;
  if (configured) {
    put24(out, 3, block.calledAddress);
    put24(out, 6, block.ownAddress);
  } else {
    out[2] = block.commonId & 0xff;
  }
  return out;
}

/** A short or absent block reads at its zero values: initial, Common ID 1, code from the frequency. */
export function decodeDpmrChannelBlock(bytes: Uint8Array | null | undefined): DpmrChannelBlock {
  const flags = bytes?.[0] ?? 0;
  const code = bytes?.[1] ?? 0;
  const common = bytes?.[2] ?? 0;
  const b = bytes ?? new Uint8Array(0);
  return {
    addressing: (flags & FLAG_CONFIGURED) !== 0 ? 'configured' : 'initial',
    // Above 63 reads as "follows the frequency".
    channelCode: (flags & FLAG_EXPLICIT_CODE) !== 0 && code <= DPMR_CHANNEL_CODE_MAX ? code : null,
    commonId: common === 0 ? 1 : common,
    calledAddress: get24(b, 3),
    ownAddress: get24(b, 6),
    squelch: (flags & FLAG_SQUELCH_ALL) !== 0 ? 'all' : 'address',
  };
}

/** The address of a dialed number for the block; null (as 0) when the text is absent. */
export function dpmrBlockAddress(dialed: string | null): number | null {
  return dialed == null ? 0 : dpmrDialedToAddress(dialed);
}

/** The dialed number of a stored address; null for 0 (not set) and for an address with none. */
export function dpmrBlockDialed(address: number): string | null {
  return address === 0 ? null : dpmrAddressToDialed(address);
}
