import { describe, expect, it } from 'vitest';
import {
  RADIO_BACKUP_FORMAT,
  RADIO_BACKUP_VERSION,
  packRadioBackupZip,
  type RadioBackupManifestV1,
} from '@integrations/radio-io/backup/index.ts';
import { AT_D890_MAP_SIZE } from '@integrations/radio-io/radios/at-d890uv/constants.ts';
import { openRadioBackupZip } from './radioBackupRead.ts';

/** One region above the stock D890 virtual map (like the NXDN list): the stock id keeps it out of the image. */
function zipFor(radioModelId: string): Uint8Array {
  const manifest: RadioBackupManifestV1 = {
    format: RADIO_BACKUP_FORMAT,
    version: RADIO_BACKUP_VERSION,
    capturedAt: '2026-12-21T00:00:00.000Z',
    capturedVia: 'web-serial',
    app: { buildEnv: 'test', buildVersion: 'test' },
    radioModelId,
    descriptorLabel: radioModelId,
    coverage: 'partial',
    imageByteLength: AT_D890_MAP_SIZE + 16,
    regions: [
      {
        id: 'above-map',
        label: 'Above map',
        address: AT_D890_MAP_SIZE,
        byteLength: 16,
        path: 'regions/above-map.bin',
        restoreRole: 'inspect-only',
      },
    ],
  };
  return packRadioBackupZip(manifest, { 'above-map': new Uint8Array(16).fill(0x5a) });
}

describe('openRadioBackupZip: D890 model id match', () => {
  it('keeps a stock D890 region above the map out of the image', () => {
    const session = openRadioBackupZip(zipFor('AT-D890UV'));
    expect(session.image.get(AT_D890_MAP_SIZE, 16)).toEqual(new Uint8Array(16).fill(0xff));
  });

  it('does not treat the RadioFoundry D890 id as the stock D890', () => {
    const session = openRadioBackupZip(zipFor('AT-D890UV-RadioFoundry'));
    expect(session.image.get(AT_D890_MAP_SIZE, 16)).toEqual(new Uint8Array(16).fill(0x5a));
  });
});
