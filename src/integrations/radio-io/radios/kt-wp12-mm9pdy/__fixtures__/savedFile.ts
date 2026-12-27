/** Backup files as Studio saves them, over made-up images. */
import { memoryMapFromBytes } from '../../../kit/memoryMap.ts';
import { packRadioBackupZip } from '../../../backup/pack.ts';
import { regionsFromDownload } from '../../../backup/regionsFromDownload.ts';
import {
  RADIO_BACKUP_FORMAT,
  RADIO_BACKUP_VERSION,
  type RadioBackupManifestV1,
} from '../../../backup/types.ts';
import { KT_WP12_MM9PDY_MODEL_ID } from '../layout.ts';
import { SavedBackup } from '../savedBackup.ts';

export function backupZip(
  image: Uint8Array,
  opts: {
    modelId?: string;
    manifest?: (m: RadioBackupManifestV1) => Partial<RadioBackupManifestV1>;
  } = {},
): Uint8Array {
  const modelId = opts.modelId ?? KT_WP12_MM9PDY_MODEL_ID;
  const got = regionsFromDownload({ modelId, image: memoryMapFromBytes(image) });
  const manifest: RadioBackupManifestV1 = {
    format: RADIO_BACKUP_FORMAT,
    version: RADIO_BACKUP_VERSION,
    capturedAt: '2026-12-01T10:00:00.000Z',
    capturedVia: 'web-serial',
    app: { buildEnv: 'test', buildVersion: '0' },
    radioModelId: modelId,
    descriptorLabel: modelId,
    coverage: got.coverage,
    imageByteLength: got.imageByteLength,
    regions: got.regions,
  };
  const changed = { ...manifest, ...opts.manifest?.(manifest) };
  const kept = changed.regions.map((r) => [r.id, got.regionBytes[r.id]!] as const);
  return packRadioBackupZip(changed, Object.fromEntries(kept));
}

export const savedFile = (image: Uint8Array): SavedBackup =>
  new SavedBackup('backup.zip', backupZip(image));
