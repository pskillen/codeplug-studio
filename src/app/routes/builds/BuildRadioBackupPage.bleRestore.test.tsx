/** Backup page: Restore over Bluetooth is off on the MM9PDY target, with the cable copy (D33). */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import { DesignSystemV2Provider } from '../../components/v2/index.ts';
import { BuildLayoutProvider } from './BuildLayoutContext.tsx';
import BuildRadioBackupPage from './BuildRadioBackupPage.tsx';
import { RADIO_LINK_KEY } from '@integrations/preferences/index.ts';
import { resetBackupsThisSession } from '../../state/radioSessionBackups.ts';

vi.mock('../../services/radioIoSession.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/radioIoSession.ts')>();
  return {
    ...actual,
    isRadioSerialSupported: () => true,
    isRadioBleSupported: () => true,
    openRadioSessionForEgress: vi.fn(async () => ({ session: { radio: {}, descriptor: {} } })),
    closeRadioSession: vi.fn(async () => {}),
  };
});

vi.mock('../../services/radioBackupRestore.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/radioBackupRestore.ts')>();
  return {
    ...actual,
    descriptorSupportsRestore: () => true,
    assertRestoreIdentity: vi.fn(async () => ({
      label: 'Test radio',
      serial: 'SN-FULL-0123456789',
    })),
    restoreRadioBackup: vi.fn(async () => {}),
    backupLiveRadioSession: vi.fn(async () => ({
      manifest: {
        descriptorLabel: 'Test radio',
        radioModelId: 'test',
        serial: 'SN-FULL-0123456789',
        capturedAt: '2026-10-26T12:00:00Z',
        imageByteLength: 4,
        coverage: 'full-clone',
        regions: [
          {
            id: 'r1',
            label: 'R1',
            address: 0,
            byteLength: 4,
            path: 'regions/r1.bin',
            restoreRole: 'restorable',
          },
        ],
      },
      image: {},
      zipBytes: new Uint8Array(),
    })),
  };
});

vi.mock('../../hooks/useUnsavedNavigationGuard.ts', () => ({
  useUnsavedNavigationGuard: () => ({ modalOpen: false, stay: vi.fn(), leave: vi.fn() }),
}));

function renderPage(profileId: string) {
  const { build, egress, egressPaths } = newRadioBuildForProfile('project-1', profileId);
  render(
    <MemoryRouter initialEntries={[`/builds/${build.id}/backup`]}>
      <Routes>
        <Route
          path="/builds/:id/backup"
          element={
            <BuildLayoutProvider
              value={{
                build,
                buildId: build.id,
                egressPaths,
                activeEgress: egress,
                setActiveEgressId: vi.fn(),
                reloadEgressPaths: vi.fn(async () => {}),
              }}
            >
              <DesignSystemV2Provider>
                <BuildRadioBackupPage />
              </DesignSystemV2Provider>
            </BuildLayoutProvider>
          }
        />
        <Route path="/builds/:id/export" element={<div data-testid="export-page" />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => resetBackupsThisSession());

beforeEach(() => {
  resetBackupsThisSession();
  localStorage.setItem(RADIO_LINK_KEY, 'ble');
});

async function backUp(profileId: string) {
  renderPage(profileId);
  fireEvent.click(screen.getByRole('button', { name: 'Backup radio' }));
  await screen.findByText('Read complete');
  fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
  return screen.findByRole('button', { name: 'Restore to radio' });
}

describe('BuildRadioBackupPage restore over Bluetooth', () => {
  it('MM9PDY target: Restore is off and points to the cable', async () => {
    expect(await backUp('radio-io-uv5r-mini-mm9pdy')).toBeDisabled();
    expect(screen.getByText(/Use the programming cable/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cable' }));
    expect(screen.getByRole('button', { name: 'Restore to radio' })).toBeEnabled();
  });

  it('stock target: Restore stays on', async () => {
    expect(await backUp('radio-io-uv5r-mini')).toBeEnabled();
    expect(screen.queryByText(/Use the programming cable/)).toBeNull();
  });
});
