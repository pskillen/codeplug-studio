/**
 * RadioFoundry power byte: qdmr's 10-step scale (1 = min ... 10 = max; 0 = radio default).
 *
 * A board with seven or more levels reads one byte per level with the top level at byte 9: byte n
 * is level n - 1 - (9 - count), clamped to the levels (nine or more: level n - 1). A board with
 * fewer spreads the ten steps over its levels. Rule from RadioFoundry core/codeplug/codeplug.c
 * lines 665-711 (power_from_byte / power_to_byte, MIT, at d138b46b8); this is Studio's own
 * implementation.
 * Levels here are 0-based and lowest first.
 */

/** The firmware's POWER_DIRECT_MIN: from this many levels up, one byte per level. */
const DIRECT_MIN_LEVELS = 7;

/** True for the one-byte-per-level scale rather than the spread one. */
function isDirectScale(count: number): boolean {
  return count >= DIRECT_MIN_LEVELS || count < 2;
}

/** Bytes below the lowest level on the direct scale: 2 for seven levels, 0 for nine or more. */
function directSkip(count: number): number {
  return count < 2 ? 0 : Math.max(0, 9 - count);
}

/** The byte written for a 0-based level on a board with `count` levels. */
export function radioFoundryLevelToByte(level: number, count: number): number {
  const clamped = Math.max(0, Math.min(count - 1, Math.trunc(level)));
  if (isDirectScale(count)) return clamped + 1 + directSkip(count);
  return Math.floor((clamped * 9 + Math.floor((count - 1) / 2)) / (count - 1)) + 1;
}

/** The 0-based level a byte selects, or null for byte 0 (the radio default). */
export function radioFoundryByteToLevel(byte: number, count: number): number | null {
  if (!Number.isFinite(byte) || byte <= 0) return null;
  if (isDirectScale(count)) {
    return Math.max(0, Math.min(count - 1, byte - 1 - directSkip(count)));
  }
  const step = Math.min(byte - 1, 9);
  return Math.floor((step * (count - 1) + 4) / 9);
}
