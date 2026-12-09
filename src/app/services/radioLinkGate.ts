/**
 * Gate for the Cable / Bluetooth choice. A thin wrapper over the one prod gate in `prodFeatureGate.ts`: a radio with
 * Bluetooth links shows the choice unless every link is `prodDisabled` and this is the prod build without developer
 * mode. No native-app exemption.
 */

import type { BleLinkSpec } from '@integrations/radio-io/transport/ble/bleLinkSpec.ts';
import type { RadioDescriptor } from '@integrations/radio-io/types.ts';
import {
  resolveProdFeatureGate,
  type ProdFeatureGate,
  type ProdFeatureGateOptions,
} from './prodFeatureGate.ts';

/** The descriptor's Bluetooth links this build and developer-mode setting may show: those whose `prodDisabled` passes the gate. */
export function visibleBleLinks(
  descriptor: Pick<RadioDescriptor, 'bleLinks'> | undefined,
  options: ProdFeatureGateOptions = {},
): readonly BleLinkSpec[] {
  return (descriptor?.bleLinks ?? []).filter(
    (l) => resolveProdFeatureGate(l.prodDisabled === true, options) === 'allowed',
  );
}

export function resolveRadioBleChoiceGate(
  descriptor: Pick<RadioDescriptor, 'bleLinks'> | undefined,
  options: ProdFeatureGateOptions = {},
): ProdFeatureGate {
  return visibleBleLinks(descriptor, options).length > 0 ? 'allowed' : 'hidden';
}
