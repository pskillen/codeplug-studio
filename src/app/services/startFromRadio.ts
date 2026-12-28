/**
 * Facts the Start from my radio wizard (#1923) needs from the catalog and the radio-io registry. Keeps radio ids
 * and descriptors out of the route: a radio appears here once its descriptor supports Read into library.
 */
import { firmwareRadioIdForModel } from '@core/firmware/index.ts';
import {
  firmwareVariantFor,
  listRadioModels,
  listRadioTargets,
  radioModelDisplayLabel,
  radioTargetFor,
  type FirmwareOffered,
} from '@core/radio-targets/index.ts';
import { listDescriptorsForProfile } from '@integrations/radio-io';
import type { RadioDescriptor } from '@integrations/radio-io/types.ts';

import { listOfferedFirmwareUpdaters } from './firmwareFlashEnvGate.ts';
import { resolveFirmwareVariantGate } from './prodFeatureGate.ts';
import { descriptorSupportsReadIntoLibrary } from './radioReadIntoLibrary.ts';

export interface ReadableRadio {
  /** Unique in the list: the radio target the read opens with. */
  id: string;
  modelId: string;
  /** "Baofeng UV-5R Mini". */
  label: string;
  /** Firmware the read understands, stock first ("Stock", "MM9PDY"). */
  firmwareLabels: readonly string[];
  /** Web Serial pathway used to open the session; the read reports the actual firmware. */
  egress: { formatId: string; profileId: string };
}

/**
 * Radios whose cable read can fill a library, in catalog order. One entry per model and adapter: stock and modded
 * firmware that one read understands share an entry; firmware with its own cable protocol gets its own.
 */
export function listReadableRadios(
  firmwareOffered: FirmwareOffered = (fw) => resolveFirmwareVariantGate(fw) === 'allowed',
): ReadableRadio[] {
  const targets = listRadioTargets();
  return listRadioModels().flatMap((model) => {
    const byAdapter = new Map<RadioDescriptor, ReadableRadio>();
    for (const target of targets.filter((t) => t.modelId === model.id)) {
      const firmware = firmwareVariantFor(model.id, target.firmwareId);
      if (!firmware || !firmwareOffered(firmware)) continue;
      for (const { formatId, profileId } of target.compatibleEgress) {
        const descriptor = listDescriptorsForProfile(formatId, profileId).find(
          descriptorSupportsReadIntoLibrary,
        );
        if (!descriptor) continue;
        const entry = byAdapter.get(descriptor);
        byAdapter.set(
          descriptor,
          entry
            ? { ...entry, firmwareLabels: [...new Set([...entry.firmwareLabels, firmware.label])] }
            : {
                id: target.id,
                modelId: model.id,
                label: radioModelDisplayLabel(model),
                firmwareLabels: [firmware.label],
                egress: { formatId, profileId },
              },
        );
      }
    }
    return [...byAdapter.values()];
  });
}

/** Default project name for a radio, e.g. "My UV-5R Mini". */
export function suggestedProjectName(radio: ReadableRadio): string {
  const model = listRadioModels().find((m) => m.id === radio.modelId);
  return `My ${model?.label ?? radio.label}`;
}

/** Whether this site offers the firmware flasher for the target's hardware model. */
export function firmwareFlashOfferedForTarget(radioTargetId: string, buildEnv?: string): boolean {
  const target = radioTargetFor(radioTargetId);
  const radioId = target ? firmwareRadioIdForModel(target.modelId) : undefined;
  if (!radioId) return false;
  return listOfferedFirmwareUpdaters(buildEnv).some((d) => d.radioId === radioId);
}

/** Display label of a target's firmware ("Stock", "MM9PDY"). */
export function firmwareLabelForTarget(radioTargetId: string): string | undefined {
  const target = radioTargetFor(radioTargetId);
  return target ? firmwareVariantFor(target.modelId, target.firmwareId)?.label : undefined;
}

/** Label of the modded firmware for the target's model ("MM9PDY"), if the catalog lists one. */
export function modFirmwareLabelForTarget(radioTargetId: string): string | undefined {
  const target = radioTargetFor(radioTargetId);
  const model = target ? listRadioModels().find((m) => m.id === target.modelId) : undefined;
  return model?.firmware.find((fw) => fw.kind === 'mod')?.label;
}

/** False when Studio reads this target but has no Write for it on any site. */
export function radioTargetHasWrite(radioTargetId: string): boolean {
  const egresses = radioTargetFor(radioTargetId)?.compatibleEgress ?? [];
  return !egresses.some((e) =>
    listDescriptorsForProfile(e.formatId, e.profileId).some((d) => d.writeUnavailable),
  );
}
