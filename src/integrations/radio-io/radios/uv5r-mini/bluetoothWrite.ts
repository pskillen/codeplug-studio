/** Why a Bluetooth Write or Restore to a UV-5R Mini stops after the firmware check, before any `W`. */

/**
 * A stock-target Write or Restore that finds an MM9PDY zone table. The table outlives a return to stock firmware, so
 * the operator may say the radio runs stock now and write anyway.
 */
export const UV5R_MINI_BLE_ZONE_TABLE_MESSAGE =
  "This radio holds an MM9PDY zone table, so it runs MM9PDY firmware or did before. Studio can't tell which over Bluetooth. If it runs MM9PDY, choose MM9PDY as the build's target. Nothing was written.";

export const UV5R_MINI_BLE_ZONE_TABLE_KEY = 'uv5r-mini-ble-zone-table';

/** A stock-target Write or Restore to a radio that reports MM9PDY firmware. */
export const UV5R_MINI_BLE_MM9PDY_REPORTED_MESSAGE =
  "This radio runs MM9PDY firmware. Choose MM9PDY as the build's target. Nothing was written.";

/** A firmware report this Studio cannot read, on any target: the memory layout is unknown. */
export const UV5R_MINI_BLE_UNKNOWN_REPORT_MESSAGE =
  "Studio doesn't recognise this radio's firmware report, so it won't write to it over Bluetooth. Use the programming cable. Nothing was written.";
