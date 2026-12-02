/**
 * QYT KT-WP12 hardware limits. Code mirror of docs/reference/radios/qyt/kt-wp12/limits.md.
 * Cite: CHIRP btech.py KTWP12 (l. 6237), BTechColorWP (l. 6207), COLOR9900_MEM_FORMAT (l. 5576).
 */
export const KT_WP12_LIMITS = {
  /** Slots 1-199 (records 1-199); record 0 is outside Studio's slots and kept as read. */
  CHANNEL_MAX: 199,
  NAME_LENGTH: 7,
  POWER_HIGH_W: 25,
  POWER_LOW_W: 5,
} as const;

/** Factory bands assumed before Studio has read the radio's own band block (D12). */
export const KT_WP12_DEFAULT_BANDS_MHZ = {
  vhf: { min: 136, max: 174 },
  uhf: { min: 400, max: 480 },
} as const;
