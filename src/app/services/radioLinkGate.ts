/**
 * Gate for the Cable / Bluetooth choice. A thin wrapper over the one prod gate in `prodFeatureGate.ts`: a radio with
 * Bluetooth links shows the choice unless every link is `prodDisabled` and this is the prod build without developer
 * mode. No native-app exemption.
 */

import type { RadioDescriptor } from '@integrations/radio-io/types.ts';
import {
  resolveProdFeatureGate,
  type ProdFeatureGate,
  type ProdFeatureGateOptions,
} from './prodFeatureGate.ts';

export function resolveRadioBleChoiceGate(
  descriptor: Pick<RadioDescriptor, 'bleLinks'> | undefined,
  options: ProdFeatureGateOptions = {},
): ProdFeatureGate {
  const links = descriptor?.bleLinks;
  if (!links || links.length === 0) return 'hidden';
  return resolveProdFeatureGate(
    links.every((l) => l.prodDisabled === true),
    options,
  );
}
