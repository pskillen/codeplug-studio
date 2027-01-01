import {
  APRS_BASE,
  APRS_MAGIC_OFFSET,
  APRS_RECORD_SIZE,
} from '@core/import-export/formats/radiofoundry/layout.ts';
import { BLOCK_SIZE } from './constants.ts';

export const APRS_BLOCK = APRS_BASE - (APRS_BASE % BLOCK_SIZE);
const START = APRS_BASE - APRS_BLOCK;
const SSID = START + 0x08;
const MAGIC = START + APRS_MAGIC_OFFSET;

/** An empty name is never a live record. Only recover a cleared record in our exact empty form. */
export function recoverAprsSsid(block: Uint8Array): number | undefined {
  if ((block[MAGIC] !== 0x53 && block[MAGIC] !== 0x52) || block[MAGIC + 1] !== 0x41) return;
  const ssid = block[SSID]!;
  if (block[START] !== 0 && block[START] !== 0xff) {
    // codeplug_aprs normalises an out-of-range sender before take_codeplug sees it.
    return ssid <= 15 ? ssid : 0;
  }
  if (ssid > 15) return;
  for (let i = START; i < MAGIC; i++) {
    if (i !== SSID && block[i] !== 0xff) return;
  }
  return ssid;
}

/** Apply after the owned-byte overlay. The name stays erased on a clear. */
export function mergeAprsRecord(radio: Uint8Array, wanted: Uint8Array): void {
  const ssid = recoverAprsSsid(radio);
  if (ssid === undefined) return;
  wanted[SSID] = ssid;
  if (wanted[START] === 0xff) {
    wanted.set(radio.subarray(MAGIC, START + APRS_RECORD_SIZE), MAGIC);
  }
}
