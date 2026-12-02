import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DesignSystemV2Provider } from '@app/components/v2/index.ts';
import { packRadioBackupZip } from '@integrations/radio-io/backup/index.ts';
import { btechBackupParts } from '@integrations/radio-io/radios/btech-family/backupRegions.ts';
import { buildSyntheticBtechImage } from '@integrations/radio-io/radios/btech-family/__fixtures__/syntheticImage.ts';
import { KT_WP12_LAYOUT as L } from '@integrations/radio-io/radios/btech-family/layout.ts';
import { memoryMapFromBytes } from '@integrations/radio-io/kit/memoryMap.ts';
import { openDebugArchive } from '../captureArchive.ts';
import { ktWp12Coverage } from './KtWp12Coverage.tsx';
import { RADIO_BACKUP_FORMAT, RADIO_BACKUP_VERSION } from '@integrations/radio-io/backup/index.ts';

const hex = (s: string) => Uint8Array.from(s.split(' ').map((h) => parseInt(h, 16)));

function ktArchive() {
  const img = buildSyntheticBtechImage(L);
  for (const slot of [1, 2, 3]) {
    img.set(hex('00 00 55 14 00 00 55 14 00 00 00 00 00 00 00 04'), slot * 16);
    img.set(hex('41 FF FF FF FF FF FF FF FF FF FF FF FF FF FF FF'), L.namesOffset + slot * 16);
  }
  const parts = btechBackupParts(L, memoryMapFromBytes(img));
  const manifest = {
    format: RADIO_BACKUP_FORMAT,
    version: RADIO_BACKUP_VERSION,
    capturedAt: '2026-03-01T00:00:00.000Z',
    capturedVia: 'file',
    app: { buildEnv: 'test', buildVersion: 'test' },
    descriptorLabel: 'test',
    radioModelId: 'QYT KT-WP12',
    coverage: 'full-clone',
    imageByteLength: L.imageSize,
    regions: parts.map((p) => ({
      id: p.id,
      label: p.label,
      address: p.address,
      byteLength: p.bytes.length,
      path: `regions/${p.id}.bin`,
      restoreRole: p.restoreRole,
    })),
  };
  const zip = packRadioBackupZip(
    manifest as never,
    Object.fromEntries(parts.map((p) => [p.id, p.bytes])),
  );
  return openDebugArchive(zip, 'QYT KT-WP12');
}

describe('ktWp12Coverage', () => {
  it('counts the occupied channels and names both spans', () => {
    const view = ktWp12Coverage(ktArchive())!;
    render(
      <DesignSystemV2Provider>
        {view.summary}
        {view.body}
      </DesignSystemV2Provider>,
    );
    expect(screen.getByText(/3 occupied channels/)).toBeTruthy();
    expect(screen.getByText(/written by Write/)).toBeTruthy();
    expect(screen.getByText(/never written/)).toBeTruthy();
  });

  it('returns undefined for another radio', () => {
    const a = ktArchive();
    expect(
      ktWp12Coverage({ ...a, manifest: { ...a.manifest, radioModelId: 'retevis-rt95' } }),
    ).toBeUndefined();
  });
});
