/** Which Web Serial profiles offer the Radio settings page and session overrides (#1393, #1476). */

import {
  isAtD890RadioIoProfileId,
  isRt95RadioIoProfileId,
} from '@core/import-export/formatProfiles.ts';
import {
  firmwareForTarget,
  radioTargetFor,
  radioTargetIdForProfile,
} from '@core/radio-targets/index.ts';
import { resolveFirmwareVariantGate } from '../services/prodFeatureGate.ts';

const KT_WP12_MM9PDY_PROFILE_ID = 'radio-io-kt-wp12-mm9pdy';

export const isKtWp12Mm9pdyProfileId = (profileId: string): boolean =>
  profileId === KT_WP12_MM9PDY_PROFILE_ID;

/** Whether this site hides the radio type a profile belongs to. */
function profileIsHidden(profileId: string): boolean {
  const target = radioTargetFor(radioTargetIdForProfile(profileId) ?? '');
  const firmware = target && firmwareForTarget(target);
  return firmware !== undefined && resolveFirmwareVariantGate(firmware) === 'hidden';
}

/** Whether the build has a Radio settings page: nowhere the radio type itself is hidden. */
export function radioIoProfileHasRadioSettingsPage(profileId: string): boolean {
  return (
    radioIoProfileSupportsRadioSettings(profileId) ||
    (isKtWp12Mm9pdyProfileId(profileId) && !profileIsHidden(profileId))
  );
}

/** Whether Write offers the settings as a part of their own. The KT-WP12 MM9PDY's go with every load instead. */
export function radioIoProfileSupportsRadioSettings(profileId: string): boolean {
  return isAtD890RadioIoProfileId(profileId) || isRt95RadioIoProfileId(profileId);
}
