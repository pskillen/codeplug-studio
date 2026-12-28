/**
 * What a screen says about a KT-WP12 MM9PDY's calibration check, with the way to get it done only where Studio offers
 * Allow transmitting: production hides it with Restore.
 */
import type { CalibrationCheck } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/calibrationCheck.ts';
import { KT_WP12_MM9PDY_DESCRIPTOR } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/descriptor.ts';
import { isRestoreHiddenForProfile } from './radioBackupRestore.ts';

const ALLOW_TRANSMITTING =
  'Use Allow transmitting on the Backup / Restore page, with a backup you saved from this radio.';

/** `text` (default: the check's own), then where to get a check that isn't done, if it can be had here. */
export function calibrationCheckText(check: CalibrationCheck, text: string = check.text): string {
  const pointThere =
    check.state === 'none' &&
    !isRestoreHiddenForProfile(KT_WP12_MM9PDY_DESCRIPTOR, 'radio-io-kt-wp12-mm9pdy');
  return pointThere ? `${text} ${ALLOW_TRANSMITTING}` : text;
}
