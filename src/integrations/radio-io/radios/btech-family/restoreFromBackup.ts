/**
 * BTech clone restoreFromBackup: the restorable `clone` region of a backup, over 0xFF, below `uploadEnd` only.
 * Does not assemble, merge channels or read the radio; the upload that follows is the one guarded sender.
 */
import type { RadioBackupManifestV1 } from '../../backup/types.ts';
import { RadioProtocolError, adviseRadioError } from '../../kit/errors.ts';
import { createMemoryMap } from '../../kit/memoryMap.ts';
import type { MemoryMap } from '../../types.ts';
import { KT_WP12_MODEL_IDS, type BtechLayout } from './layout.ts';

export type BtechRestoreArchive = { manifest: RadioBackupManifestV1; image: MemoryMap };

function refuse(message: string): RadioProtocolError {
  return adviseRadioError(new RadioProtocolError(message), { retry: 'none', sent: 'nothing-sent' });
}

/** The upload image for a Restore: selected restorable regions over 0xFF, below uploadEnd only. */
export function intendedBtechRestoreImage(
  layout: BtechLayout,
  archive: BtechRestoreArchive,
  regionIds: readonly string[],
): MemoryMap {
  const { manifest, image } = archive;
  if (!(KT_WP12_MODEL_IDS as readonly string[]).includes(manifest.radioModelId)) {
    throw refuse(`This backup is not from a ${layout.protocolLabel}. Nothing was written.`);
  }
  const fpLen = layout.fingerprints[0]!.length;
  const fp =
    image.size >= layout.fingerprintOffset + fpLen
      ? image.get(layout.fingerprintOffset, fpLen)
      : undefined;
  if (
    !fp ||
    !layout.fingerprints.some((f) => f.length === fp.length && f.every((b, i) => b === fp[i]))
  ) {
    throw refuse(`This backup is not from a ${layout.protocolLabel}. Nothing was written.`);
  }
  const selected = new Set(regionIds);
  const intended = createMemoryMap(layout.uploadEnd);
  intended.fill(0, layout.uploadEnd, 0xff);
  let copied = 0;
  for (const region of manifest.regions) {
    if (!selected.has(region.id)) continue;
    if (region.restoreRole !== 'restorable') {
      throw refuse(
        `${region.label} is for inspection only and is never written. Nothing was written.`,
      );
    }
    if (region.address < 0 || region.address + region.byteLength > layout.uploadEnd) {
      throw refuse(
        `${region.label} reaches above 0x${layout.uploadEnd.toString(16).toUpperCase()}, which is never written. Nothing was written.`,
      );
    }
    if (region.address + region.byteLength > image.size) {
      throw refuse(`${region.label} is outside the backup image. Nothing was written.`);
    }
    intended.set(region.address, image.get(region.address, region.byteLength));
    copied += 1;
  }
  if (copied === 0) throw refuse('No restorable region is selected. Nothing was written.');
  return intended;
}
