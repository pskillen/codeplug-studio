/**
 * QYT KT-WP12 with the MM9PDY firmware: limits. Code mirror of docs/reference/radios/qyt/kt-wp12-mm9pdy/limits.md.
 * The firmware is a complete replacement with its own memory format (1.0), so none of the stock limits apply.
 */
export const KT_WP12_MM9PDY_LIMITS = {
  CHANNEL_MAX: 256,
  NAME_LENGTH: 16,
  ZONE_MAX: 16,
  /** A channel carries one bit per zone, so a zone may hold every channel. */
  ZONE_MEMBERS_MAX: 256,
  ZONE_NAME_LENGTH: 12,
  FM_PRESET_MAX: 16,
  FM_PRESET_NAME_LENGTH: 12,
  DTMF_MEMORY_MAX: 8,
  DTMF_NAME_LENGTH: 12,
  DTMF_DIGITS_MAX: 32,
  TX_RANGE_MAX: 4,
  STARTUP_LINE_LENGTH: 16,
  TITLE_LENGTH: 16,
} as const;

/** Receive frequencies a channel record may hold. Where it may transmit is a setting in the radio. */
export const KT_WP12_MM9PDY_BANDS_MHZ = {
  vhf: { min: 134, max: 174 },
  uhf: { min: 400, max: 500 },
} as const;

/** The transmit ranges Studio sends to a radio that has none of its own yet. */
export const KT_WP12_MM9PDY_DEFAULT_TX_RANGES_MHZ = [
  { min: 144, max: 146 },
  { min: 430, max: 440 },
] as const;
