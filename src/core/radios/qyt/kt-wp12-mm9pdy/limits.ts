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

/** The step every stored frequency is on, transmit ranges included. */
export const KT_WP12_MM9PDY_FREQUENCY_STEP_HZ = 62.5;

/** The settings, as stored: whole numbers in the radio's own units. What they mean is in `radioSettings.ts`. */
export const KT_WP12_MM9PDY_SETTING_LIMITS = {
  /** Steps of brightness. */
  backlight: { min: 1, max: 10, def: 8 },
  /** Times 5 s; 0 is always on. */
  backlightTime: { min: 0, max: 60, def: 6 },
  beep: { min: 0, max: 1, def: 1 },
  /** Times 10 s. */
  transmitTimeout: { min: 1, max: 60, def: 18 },
  /** 0 Timed, 1 Wait, 2 Stay. */
  scanMode: { min: 0, max: 2, def: 1 },
  /** Times 0.1 s, for Wait. */
  scanWait: { min: 5, max: 100, def: 30 },
  /** Times 0.1 s. */
  monitorHold: { min: 5, max: 100, def: 20 },
  tailSquelch: { min: 0, max: 1, def: 1 },
  /** Times 5 s; 0 is off. */
  autoKeyLock: { min: 0, max: 60, def: 0 },
  /** 0 as it was left, 1 always start, 2 wait for the power button. */
  powerOn: { min: 0, max: 2, def: 0 },
  /** 0 to 3: 1750, 1000, 1450, 2100 Hz. */
  toneBurst: { min: 0, max: 3, def: 0 },
  /** Seconds, for Timed. */
  scanListen: { min: 2, max: 60, def: 5 },
} as const;
