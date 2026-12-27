import {
  firmwareVariantFor,
  listRadioTargets,
  type FirmwareOffered,
} from '@core/radio-targets/index.ts';
import { listDescriptorsForProfile } from '@integrations/radio-io/registry.ts';
import type { RadioDescriptor } from '@integrations/radio-io/types.ts';
import { resolveFirmwareVariantGate } from './prodFeatureGate.ts';

/**
 * The firmware a radio of this type may run instead, that Studio reaches through another radio type: labels such as
 * "MM9PDY". Only what this site offers, so a hidden type isn't named in an error either.
 */
export function otherFirmwareOffered(
  descriptor: RadioDescriptor,
  firmwareOffered: FirmwareOffered = (fw) => resolveFirmwareVariantGate(fw) === 'allowed',
): string[] {
  const targets = listRadioTargets().map((target) => ({
    ...target,
    adapters: target.compatibleEgress.flatMap((e) =>
      listDescriptorsForProfile(e.formatId, e.profileId),
    ),
  }));
  const models = new Set(
    targets.filter((t) => t.adapters.includes(descriptor)).map((t) => t.modelId),
  );
  const labels = targets
    .filter((t) => models.has(t.modelId) && t.adapters.length > 0)
    .filter((t) => !t.adapters.includes(descriptor))
    .map((t) => firmwareVariantFor(t.modelId, t.firmwareId))
    .filter((fw) => fw !== undefined && firmwareOffered(fw))
    .map((fw) => fw!.label);
  return [...new Set(labels)];
}
