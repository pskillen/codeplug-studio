/** P25 conventional wire codec (RadioFoundry docs/spec/p25-codeplug.md). */
export const RADIOFOUNDRY_KIND_P25 = 2;
export const P25_RADIO_WIDE_KEY = 0x0a02;
export const RADIOFOUNDRY_P25_FEATURE = 'P25';
export const P25_NAC_DEFAULT_WIRE = 0x293;
export type RadioFoundryP25Squelch = 'normal' | 'selective';
export interface P25ChannelBlock {
  rxNac: number;
  txNac: number;
  squelch: RadioFoundryP25Squelch;
}
export function p25TxNacDefault(rxNac: number): number {
  return rxNac === 0xf7e ? 0x293 : rxNac;
}
export function isP25RxNac(v: number): boolean {
  return Number.isInteger(v) && v >= 0 && v <= 0xfff && v !== 0xf7f;
}
export function isP25TxNac(v: number): boolean {
  return isP25RxNac(v) && v !== 0xf7e;
}
export function encodeP25ChannelBlock(block: P25ChannelBlock): Uint8Array {
  if (!isP25RxNac(block.rxNac) || !isP25TxNac(block.txNac)) throw new RangeError('Invalid P25 NAC');
  const rx = block.rxNac === 0x293 ? 0 : 0x8000 | block.rxNac;
  const tx = block.txNac === p25TxNacDefault(block.rxNac) ? 0 : 0x8000 | block.txNac;
  return Uint8Array.of(block.squelch === 'selective' ? 1 : 0, rx & 255, rx >> 8, tx & 255, tx >> 8);
}
export function decodeP25ChannelBlock(bytes: Uint8Array | null | undefined): P25ChannelBlock {
  const field = (offset: number): number | null => {
    if (!bytes || bytes.length < offset + 2) return null;
    const value = bytes[offset]! | (bytes[offset + 1]! << 8);
    return (value & 0xf000) === 0x8000 ? value & 0xfff : null;
  };
  const rawRx = field(1);
  const rxNac = rawRx == null || !isP25RxNac(rawRx) ? 0x293 : rawRx;
  const rawTx = field(3);
  return {
    rxNac,
    txNac: rawTx == null || !isP25TxNac(rawTx) ? p25TxNacDefault(rxNac) : rawTx,
    squelch: ((bytes?.[0] ?? 0) & 3) === 1 ? 'selective' : 'normal',
  };
}
export function isP25UnitId(v: number): boolean {
  return Number.isInteger(v) && v >= 1 && v <= 0xfffffe;
}
export function encodeP25UnitIdRecord(unitId: number): Uint8Array | null {
  return isP25UnitId(unitId)
    ? Uint8Array.of(unitId & 255, (unitId >> 8) & 255, (unitId >> 16) & 255, 0)
    : null;
}
export function decodeP25UnitIdRecord(bytes: Uint8Array | null | undefined): number | null {
  if (!bytes || bytes.length < 4) return null;
  const id = (bytes[0]! | (bytes[1]! << 8) | (bytes[2]! << 16) | (bytes[3]! << 24)) >>> 0;
  return isP25UnitId(id) ? id : null;
}
