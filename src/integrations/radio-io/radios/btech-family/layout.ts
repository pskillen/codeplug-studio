import { KT_WP12_DEFAULT_BANDS_MHZ, KT_WP12_LIMITS } from '@core/radios/qyt/kt-wp12/limits.ts';

/** One BTech clone-protocol radio. Cite: CHIRP btech.py (BTechMobileCommon l. 598, KTWP12 l. 6237). */
export interface BtechLayout {
  readonly radioModelId: string;
  readonly protocolLabel: string;
  /** 8 bytes sent to enter clone mode. */
  readonly magic: Uint8Array;
  /** Any one of these inside the ident reply identifies the model. */
  readonly fingerprints: readonly Uint8Array[];
  readonly identLength: number;
  readonly imageSize: number;
  readonly readBlockSize: number;
  readonly writeBlockSize: number;
  /** Never write at or above this address. */
  readonly uploadEnd: number;
  /** Studio slots 1..channelCount; slot N is record N (CHIRP memory N). Record 0 is kept as read. */
  readonly channelCount: number;
  readonly channelRecordSize: number;
  readonly namesOffset: number;
  readonly nameStride: number;
  readonly nameLength: number;
  /** Wire index order: High, Low. */
  readonly powerLevels: readonly { percent: number; watts: number }[];
  readonly rangesOffset: number;
  readonly fingerprintOffset: number;
  readonly defaultBandsMhz: {
    vhf: { min: number; max: number };
    uhf: { min: number; max: number };
  };
  readonly baudRate: number;
  readonly identTimeoutMs: number;
  readonly ioTimeoutMs: number;
  readonly writeAckTimeoutMs: number;
  readonly settleAfterIdentMs: number;
  /** After a clone session ends, the longest to wait for the radio to restart and go quiet before re-ident. */
  readonly restartWaitMs: number;
  /** The line counts as quiet once no byte has arrived for this long, after the radio's startup text began. */
  readonly restartQuietMs: number;
  /** Ident tries after a session has ended (one try on a fresh connection). */
  readonly identAttempts: number;
  /** Pause between those tries. */
  readonly identRetryGapMs: number;
}

const ascii = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** Magic `MSTRING_KTWP12` (CHIRP l. 332); fingerprint `KTWP12_fp` (l. 300). */
export const KT_WP12_LAYOUT: BtechLayout = {
  radioModelId: 'QYT KT-WP12',
  protocolLabel: 'QYT KT-WP12',
  magic: Uint8Array.of(0x55, 0x20, 0x18, 0x11, 0x02, 0xff, 0xdc, 0x02),
  fingerprints: [ascii('WP3094')],
  identLength: 50,
  imageSize: 0x4000,
  readBlockSize: 0x40,
  writeBlockSize: 0x10,
  uploadEnd: 0x3100,
  channelCount: KT_WP12_LIMITS.CHANNEL_MAX,
  channelRecordSize: 16,
  namesOffset: 0x1000,
  nameStride: 16,
  nameLength: KT_WP12_LIMITS.NAME_LENGTH,
  powerLevels: [
    { percent: 100, watts: KT_WP12_LIMITS.POWER_HIGH_W },
    { percent: 20, watts: KT_WP12_LIMITS.POWER_LOW_W },
  ],
  rangesOffset: 0x3d80,
  fingerprintOffset: 0x3f70,
  defaultBandsMhz: KT_WP12_DEFAULT_BANDS_MHZ,
  baudRate: 9600,
  identTimeoutMs: 1500,
  ioTimeoutMs: 1500,
  writeAckTimeoutMs: 1500,
  settleAfterIdentMs: 100,
  // Bench (owner's KT-WP12, FTDI FT232): the radio restarts after the read's final 0x06 and prints ASCII text that
  // starts "Uart functional " while it boots. A re-ident straight away got no answer; a second attempt soon after
  // read the banner as a block reply. So wait out the startup text (up to 8 s, quiet for 500 ms), then ident up to
  // three times, one second apart.
  restartWaitMs: 8000,
  restartQuietMs: 500,
  identAttempts: 3,
  identRetryGapMs: 1000,
};

/** Exact model ids for dispatch (backup regions, descriptor). The WP-9900 is the same radio per CHIRP (D13). */
export const KT_WP12_MODEL_IDS = ['QYT KT-WP12', 'KT-WP12', 'Anysecu WP-9900', 'WP-9900'] as const;
