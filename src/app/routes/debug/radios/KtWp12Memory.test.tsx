import { MantineProvider } from '@mantine/core';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { packRadioBackupZip } from '@integrations/radio-io/backup/index.ts';
import { buildSyntheticBtechImage } from '@integrations/radio-io/radios/btech-family/__fixtures__/syntheticImage.ts';
import { btechBackupParts } from '@integrations/radio-io/radios/btech-family/backupRegions.ts';
import { KT_WP12_LAYOUT as L } from '@integrations/radio-io/radios/btech-family/layout.ts';
import { memoryMapFromBytes } from '@integrations/radio-io/kit/memoryMap.ts';
import { openDebugArchive } from './captureArchive.ts';
import { KtWp12Memory } from './KtWp12Memory.tsx';

afterEach(cleanup);

function archive() {
  const img = buildSyntheticBtechImage(L);
  img.set([0x00, 0x00, 0x55, 0x14, 0x00, 0x00, 0x55, 0x14, 0, 0, 0, 0, 0, 0, 0, 0x04], 16);
  img.set([0x47, 0x42, 0x33, 0x58, 0x58, 0xff, 0xff], L.namesOffset + 16);
  const parts = btechBackupParts(L, memoryMapFromBytes(img));
  const zip = packRadioBackupZip(
    {
      format: 'codeplug-studio-radio-backup',
      version: 1,
      capturedAt: '2026-01-01',
      capturedVia: 'file',
      app: { buildEnv: 'test', buildVersion: 'test' },
      radioModelId: 'QYT KT-WP12',
      descriptorLabel: 'test',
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
    },
    Object.fromEntries(parts.map((p) => [p.id, p.bytes])),
  );
  return openDebugArchive(zip, 'QYT KT-WP12');
}

describe('KtWp12Memory', () => {
  it('lists the occupied channel', () => {
    render(
      <MantineProvider>
        <KtWp12Memory archive={archive()} />
      </MantineProvider>,
    );
    expect(screen.getByText(/1 occupied channels of 199/)).toBeTruthy();
    expect(screen.getByText('GB3XX')).toBeTruthy();
    expect(screen.getAllByText('145.50000')).toHaveLength(2);
  });

  it('asks for a capture when there is no archive', () => {
    render(
      <MantineProvider>
        <KtWp12Memory />
      </MantineProvider>,
    );
    expect(screen.getByText(/Read the radio or open a backup file/)).toBeTruthy();
  });
});
