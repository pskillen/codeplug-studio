/**
 * Deploy-environment gate for experimental direct serial Write paths (`prodWriteDisabled`).
 * A thin wrapper over the one prod gate in `prodFeatureGate.ts` (#1650).
 */

import type { BleLinkSpec } from '@integrations/radio-io/transport/ble/bleLinkSpec.ts';
import type { RadioDescriptor } from '@integrations/radio-io/types.ts';
import { isCapacitorSerialSupported } from '@integrations/radio-io/transport/featureDetect.ts';

import { isProdBuildEnv, resolveProdFeatureGate, type ProdFeatureGate } from './prodFeatureGate.ts';

export type RadioWriteGate = ProdFeatureGate;

export { isProdBuildEnv };

/**
 * Pure resolver — pass `buildEnv` and `developerMode` in tests. Asks the one prod gate
 * ({@link resolveProdFeatureGate}): Write is prod-hidden when the profile carries `prodWriteDisabled`, or when the
 * descriptor does and this is not the native app (the companion app is a dedicated environment, so OTG Write stays
 * open there). Developer mode on this device shows it on prod (#1650).
 * `writeUnavailable` comes first and is the same on every site: Studio has no Write for that radio, so nothing shows it.
 */
export function resolveRadioWriteGate(
  descriptor:
    | (Pick<RadioDescriptor, 'prodWriteDisabled' | 'writeUnavailable'> &
        Partial<Pick<RadioDescriptor, 'compatibleProfiles'>>)
    | undefined,
  buildEnv: string = __BUILD_ENV__,
  profileId?: string,
  developerMode?: boolean,
  /** The Bluetooth link in play: its `prodWriteDisabled` hides Write over it on prod (no native-app exemption). */
  linkSpec?: Pick<BleLinkSpec, 'prodWriteDisabled' | 'untriedWrite'>,
): RadioWriteGate {
  if (descriptor?.writeUnavailable) return 'hidden';
  // Per-profile flag: no native-platform exemption (for a profile whose firmware is unreleased).
  const profileDisabled =
    profileId !== undefined &&
    (descriptor?.compatibleProfiles ?? []).some(
      (p) => p.profileId === profileId && p.prodWriteDisabled === true,
    );
  const descriptorDisabled =
    descriptor?.prodWriteDisabled === true && !isCapacitorSerialSupported();
  // An untried target has its own flag: clearing the link's flags for stock does not open it.
  const linkDisabled =
    linkSpec?.prodWriteDisabled === true ||
    resolveBleUntriedWrite(linkSpec, profileId)?.prodDisabled === true;
  return resolveProdFeatureGate(profileDisabled || descriptorDisabled || linkDisabled, {
    buildEnv,
    developerMode,
  });
}

/** The link's untried-write entry for this radio target, or `undefined`. */
export function resolveBleUntriedWrite(
  linkSpec: Pick<BleLinkSpec, 'untriedWrite'> | undefined,
  profileId: string | undefined,
): BleLinkSpec['untriedWrite'] {
  const untried = linkSpec?.untriedWrite;
  return profileId !== undefined && untried?.profileIds.includes(profileId) ? untried : undefined;
}

export const RADIO_WRITE_PROD_DISABLED_MESSAGE =
  'Direct Write to this radio is disabled on the production site. Use the radio target file export route instead.';

/** Write-only profiles have no file export route to point at. */
export const RADIO_WRITE_PROD_DISABLED_MESSAGE_WRITE_ONLY =
  'Direct serial Write to this radio is disabled on the production site.';

/** Radios Studio reads and backs up but can't write to yet, on any site. */
export const RADIO_WRITE_NOT_BUILT_MESSAGE = 'Studio can’t write to this radio’s firmware yet.';

const WRITE_ONLY_PROFILE_IDS: ReadonlySet<string> = new Set([
  'radio-io-at-d890uv-radiofoundry',
  'radio-io-kt-wp12-mm9pdy',
]);

export function resolveRadioWriteProdDisabledMessage(
  profileId?: string,
  descriptor?: Pick<RadioDescriptor, 'writeUnavailable'>,
): string {
  if (descriptor?.writeUnavailable) return RADIO_WRITE_NOT_BUILT_MESSAGE;
  if (profileId !== undefined && WRITE_ONLY_PROFILE_IDS.has(profileId)) {
    return RADIO_WRITE_PROD_DISABLED_MESSAGE_WRITE_ONLY;
  }
  return RADIO_WRITE_PROD_DISABLED_MESSAGE;
}
