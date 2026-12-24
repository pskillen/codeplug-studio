/**
 * Studio does not write MM9PDY firmware over Bluetooth: that path is not bench-tested and will not be. Reads stay
 * available, and the programming cable writes it.
 */

export const UV5R_MINI_BLE_WRITE_REFUSED_REASON =
  "Studio doesn't write MM9PDY firmware over Bluetooth. Use the programming cable.";

/** The reason as an error: nothing reached the radio's memory. */
export const UV5R_MINI_BLE_WRITE_REFUSED_MESSAGE = `${UV5R_MINI_BLE_WRITE_REFUSED_REASON} Nothing was written.`;
