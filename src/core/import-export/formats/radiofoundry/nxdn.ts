/**
 * NXDN conventional (kind 4) wire codec for the RadioFoundry settings area
 * (RadioFoundry docs/spec/nxdn-codeplug.md). The base record is the receive-only DMR stand-in;
 * it carries the talk target (its contact) and the per-channel unit ID.
 */
import type { NxdnRate } from '@core/models/library.ts';

export const RADIOFOUNDRY_KIND_NXDN = 4;
/** Radio-wide record of kind 4: the unit ID, 2 bytes little endian. */
export const NXDN_RADIO_WIDE_KEY = 0x0a04;
/** The VERSION `features=` token of a firmware that runs NXDN channels. */
export const RADIOFOUNDRY_NXDN_FEATURE = 'NXDN';

const RATE_4800 = 0x04;
const TX_RAN_SET = 0x80;
const RAN_MAX = 63;
const UNIT_ID_MAX = 65519;

export interface NxdnChannelBlock {
  /** 0-63; 0 hears every RAN. */
  rxRan: number;
  /** Null: the radio sends the RX RAN (RAN 1 when the RX RAN is 0). */
  txRan: number | null;
  rate: NxdnRate;
}

export function isNxdnRan(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= RAN_MAX;
}

export function isNxdnUnitId(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= UNIT_ID_MAX;
}

/**
 * The 3-byte block: squelch by RAN (bits 0-1 = 0), the rate, the RX RAN, the TX RAN. Clear
 * transmission, so no cipher bytes follow. Values out of range are the caller's to refuse.
 */
export function encodeNxdnChannelBlock(block: NxdnChannelBlock): Uint8Array {
  const out = new Uint8Array(3);
  out[0] = block.rate === 'nxdn48' ? RATE_4800 : 0;
  out[1] = block.rxRan & 0x3f;
  out[2] = block.txRan == null ? 0 : TX_RAN_SET | (block.txRan & 0x3f);
  return out;
}

/** A short or absent block reads at its zero values: 9600 bit/s, every RAN, TX follows RX. */
export function decodeNxdnChannelBlock(bytes: Uint8Array | null | undefined): NxdnChannelBlock {
  const flags = bytes?.[0] ?? 0;
  const rx = bytes?.[1] ?? 0;
  const tx = bytes?.[2] ?? 0;
  return {
    rate: (flags & RATE_4800) !== 0 ? 'nxdn48' : 'nxdn96',
    rxRan: rx > RAN_MAX ? 0 : rx,
    txRan: (tx & TX_RAN_SET) !== 0 ? tx & 0x3f : null,
  };
}

/** Radio-wide unit ID record. Null when the ID is not 1-65519. */
export function encodeNxdnUnitIdRecord(unitId: number): Uint8Array | null {
  if (!isNxdnUnitId(unitId)) return null;
  return Uint8Array.of(unitId & 0xff, (unitId >> 8) & 0xff);
}

/** Null for an absent, short, zero or out-of-range record: the radio then falls back to its DMR ID. */
export function decodeNxdnUnitIdRecord(bytes: Uint8Array | null | undefined): number | null {
  if (!bytes || bytes.length < 2) return null;
  const unitId = bytes[0]! | (bytes[1]! << 8);
  return isNxdnUnitId(unitId) ? unitId : null;
}
