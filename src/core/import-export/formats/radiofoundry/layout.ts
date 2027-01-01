/**
 * Open-firmware codeplug image layout.
 * File offset is the STM32 wire address (RadioFoundry docs/spec/tftp.md §3 and
 * docs/spec/open-firmware-cps.md §7). Cardinality lives in DM32UV_RADIOFOUNDRY_LIMITS.
 */

/** codeplug.bin length. The file stops at the end of the RX-list region. */
export const RADIOFOUNDRY_IMAGE_SIZE = 0xaee60;

export const RADIOFOUNDRY_CODEPLUG_FILE_NAME = 'codeplug.bin';

/** General settings: radio name at +0 (8 bytes), DMR ID at +8 (4 bytes BCD, big endian). */
export const GENERAL_SETTINGS = 0x00e0;

export const BANK0_BITMAP = 0x3780;
/** First flash-image channel bank (channels 129–256): bitmap, then 56-byte records. */
export const CHANNEL_BANKS_BITMAP = 0x9b1b0;
export const CHANNELS_PER_BANK = 128;
export const CHANNEL_RECORD_SIZE = 56;
export const CHANNEL_BANK_STRIDE = 16 + CHANNELS_PER_BANK * CHANNEL_RECORD_SIZE;

/** Zone in-use bitmap. The 68 records follow immediately. */
export const ZONE_BITMAP = 0x8010;
export const ZONE_BITMAP_SIZE = 0x20;
export const ZONE_RECORD_SIZE = 0xb0;

/**
 * Layout selector at the high byte of zone 0's 24th member (spec §7.2).
 * 0x00–0x04 is the 80-channel record. 0xFF is the 16-channel record.
 */
export const ZONE_LAYOUT_BYTE = 0x806f;

/** Open-firmware 16-channel zone record. 68 of these (spec §7.2). */
export const ZONE_RECORD_SIZE_16 = 0x30;

/** VFO A and B, stored as channel records. */
export const VFO_A = 0x7590;
export const VFO_B = 0x75c8;

export const CONTACT_BASE = 0xa7620;
export const CONTACT_RECORD_SIZE = 24;

/** 0 = unused list. Otherwise the member count plus 1. Padded to 128 bytes. */
export const RX_LIST_LENGTH = 0xad620;
export const RX_LIST_LENGTH_SIZE = 0x80;
export const RX_LIST_BASE = 0xad6a0;
export const RX_LIST_RECORD_SIZE = 80;

/**
 * APRS configurations (open-firmware-cps.md 7.3.8). Eight records of 64 bytes.
 * The firmware reads record 1 only.
 */
export const APRS_BASE = 0x1588;
export const APRS_RECORD_SIZE = 0x40;
export const APRS_RECORD_COUNT = 8;
/** A first byte of 0x00 or 0xFF means the record is empty. */
export const APRS_NAME_LEN = 8;
/** The firmware copies 23 bytes. The spec field is 24. */
export const APRS_COMMENT_LEN = 23;
export const APRS_COMMENT_OFFSET = 0x1f;
export const APRS_PATH1_OFFSET = 0x0f;
/** Little-endian magic 0x4153. */
export const APRS_MAGIC_OFFSET = 0x3e;

/** Squelch byte: 0 = radio default, 1–21 = level. */
export const SQUELCH_LEVEL_MAX = 21;

/** Per-channel DMR ID override is a 24-bit integer. */
export const PER_CHANNEL_DMR_ID_MAX = 0xff_ffff;

/** DMR all-call talk group. Stored with call type 2. */
export const ALL_CALL_DMR_ID = 16_777_215;

export function channelSlotAddress(number: number): {
  bitmap: number;
  bitIndex: number;
  record: number;
} {
  const index = number - 1;
  const bank = Math.floor(index / CHANNELS_PER_BANK);
  const within = index % CHANNELS_PER_BANK;
  const bitmap =
    bank === 0 ? BANK0_BITMAP : CHANNEL_BANKS_BITMAP + (bank - 1) * CHANNEL_BANK_STRIDE;
  return {
    bitmap,
    bitIndex: within,
    record: bitmap + 16 + within * CHANNEL_RECORD_SIZE,
  };
}

/** RadioFoundry settings area ("RFKV"): one 4 KB sector in the EEPROM image (codeplug-settings.md §1). */
export const SETTINGS_AREA_ADDRESS = 0xe000;
export const SETTINGS_AREA_SIZE = 0x1000;
