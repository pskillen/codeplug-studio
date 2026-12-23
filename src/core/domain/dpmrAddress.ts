/**
 * dPMR addresses (RadioFoundry docs/spec/dpmr-codeplug.md 3, from ETSI TS 102 490 annex A).
 * A configured address is 24 bits. A dialed number is seven characters K1-K7: K1-K3 are
 * digits, K4-K7 are digits or `*` (value 10). The weights are 1464100, 146410, 14641, 1331, 121,
 * 11 and 1.
 */

export const DPMR_CHANNEL_CODE_MAX = 63;
export const DPMR_COMMON_ID_MIN = 1;
export const DPMR_COMMON_ID_MAX = 254;
export const DPMR_COMMON_ID_ALL_CALL = 255;
/** `*******`: every station. */
export const DPMR_ADDRESS_ALL_STATIONS = 0xf833a6;
/** `n******` is this plus n (0-9). */
export const DPMR_ADDRESS_ALL_PREFIX_BASE = 0xf8339c;
/** An own ID is a number without `*`: `0000001` to `9999999`. */
export const DPMR_OWN_ID_MAX = 0xdf61af;

export const DPMR_DIALED_ERROR =
  'A dPMR number is seven characters: three digits, then four digits or *. *******, or a digit then ******, calls every station. 0000000 is not allowed';
export const DPMR_OWN_NUMBER_ERROR = 'A dPMR own ID is seven digits, 0000001 to 9999999';

const WEIGHTS = [1464100, 146410, 14641, 1331, 121, 11, 1] as const;
const DIALED = /^[0-9]{3}[0-9*]{4}$/;
/** `n******`: every station of prefix n (table A.3). */
const ALL_OF_PREFIX = /^[0-9]\*{6}$/;
const ALL_STATIONS = '*******';

/**
 * A called number: a dialed number, `n******` or `*******`. `0000000` is refused: its address is 0,
 * which the channel block reads as every station.
 */
export function isDpmrDialedNumber(text: string): boolean {
  const address = dpmrDialedToAddress(text);
  return address !== null && address !== 0;
}

/** An own ID: a dialed number with no `*` and a value of 0000001-9999999. */
export function isDpmrOwnNumber(text: string): boolean {
  if (!DIALED.test(text) || text.includes('*')) return false;
  const value = dpmrDialedToAddress(text);
  return value !== null && value >= 1 && value <= DPMR_OWN_ID_MAX;
}

/** The 24-bit address of a dialed number; null for anything that is not seven valid characters. */
export function dpmrDialedToAddress(text: string): number | null {
  if (text === ALL_STATIONS) return DPMR_ADDRESS_ALL_STATIONS;
  if (ALL_OF_PREFIX.test(text)) return DPMR_ADDRESS_ALL_PREFIX_BASE + Number(text[0]);
  if (!DIALED.test(text)) return null;
  let value = 0;
  for (let i = 0; i < 7; i++) {
    const c = text[i]!;
    value += (c === '*' ? 10 : Number(c)) * WEIGHTS[i]!;
  }
  return value;
}

/**
 * The dialed number of a 24-bit address, or null when it is not one (the all-stations
 * anything beyond the seven-character space is not).
 */
export function dpmrAddressToDialed(address: number): string | null {
  if (!Number.isInteger(address) || address < 0) return null;
  if (address === DPMR_ADDRESS_ALL_STATIONS) return ALL_STATIONS;
  if (address >= DPMR_ADDRESS_ALL_PREFIX_BASE && address < DPMR_ADDRESS_ALL_STATIONS) {
    return `${address - DPMR_ADDRESS_ALL_PREFIX_BASE}******`;
  }
  let rest = address;
  let out = '';
  for (let i = 0; i < 7; i++) {
    const digit = Math.floor(rest / WEIGHTS[i]!);
    rest -= digit * WEIGHTS[i]!;
    if (digit > (i < 3 ? 9 : 10)) return null;
    out += digit === 10 ? '*' : String(digit);
  }
  return out;
}
