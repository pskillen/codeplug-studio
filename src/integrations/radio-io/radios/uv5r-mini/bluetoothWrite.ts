/**
 * Studio does not write MM9PDY firmware over Bluetooth: that path is not bench-tested and will not be. Reads stay
 * available, and the programming cable writes it.
 */

export const UV5R_MINI_BLE_WRITE_REFUSED_REASON =
  "Studio doesn't write MM9PDY firmware over Bluetooth. Use the programming cable.";

/** The reason as an error: nothing reached the radio's memory. */
export const UV5R_MINI_BLE_WRITE_REFUSED_MESSAGE = `${UV5R_MINI_BLE_WRITE_REFUSED_REASON} Nothing was written.`;

/**
 * A stock Write or Restore that finds an MM9PDY zone table. The table outlives a return to stock firmware, so the
 * operator may say the radio runs stock now and write anyway.
 */
export const UV5R_MINI_BLE_ZONE_TABLE_MESSAGE =
  "This radio holds an MM9PDY zone table, so it runs MM9PDY firmware or did before. Studio can't tell which over Bluetooth. Nothing was written.";

export const UV5R_MINI_BLE_ZONE_TABLE_KEY = 'uv5r-mini-ble-zone-table';

/** A firmware report this Studio cannot read: not the MM9PDY message, and nothing to confirm past. */
export const UV5R_MINI_BLE_UNKNOWN_REPORT_MESSAGE =
  "Studio doesn't recognise this radio's firmware report, so it won't write to it over Bluetooth. Use the programming cable. Nothing was written.";
