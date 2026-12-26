/** YSF (System Fusion) callsign and DG-ID rules, shared by the library and the wire codecs. */

export const YSF_CALLSIGN_ERROR =
  'YSF callsign must be 1–10 letters, digits, hyphens or slashes, with no spaces';

/** The operator's YSF callsign in upper case. Null means the text is invalid. */
export function normalizeYsfCallsign(text: string): string | null {
  const value = text.trim();
  return /^[A-Za-z0-9/-]{1,10}$/.test(value) ? value.toUpperCase() : null;
}

export function isYsfDgId(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 99;
}
