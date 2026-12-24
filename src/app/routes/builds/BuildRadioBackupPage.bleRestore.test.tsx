/** Backup page: the boxes in front of a Restore over Bluetooth. */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import { DesignSystemV2Provider } from '../../components/v2/index.ts';
import { BuildLayoutProvider } from './BuildLayoutContext.tsx';
import BuildRadioBackupPage from './BuildRadioBackupPage.tsx';
import { RadioInterlockError } from '@integrations/radio-io/kit/errors.ts';
import { UV5R_MINI_FFE0_LINK } from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import { openRadioSessionForEgress } from '../../services/radioIoSession.ts';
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
  it('MM9PDY target: a warning, and Restore waits for the box; this page visit only', async () => {
    const restore = await backUp('radio-io-uv5r-mini-mm9pdy');
    const box = screen.getByRole('checkbox', {
      name: 'Write this MM9PDY radio over Bluetooth anyway',
    });
    expect(screen.getByText(/may be left with part of the new codeplug/)).toBeInTheDocument();
    expect(box).not.toBeChecked();
    expect(restore).toBeDisabled();
    fireEvent.click(box);
    expect(restore).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cable' }));
    expect(screen.queryByTestId('untried-write-warning')).toBeNull();
    cleanup();
    localStorage.setItem(RADIO_LINK_KEY, 'ble');
    expect(await backUp('radio-io-uv5r-mini-mm9pdy')).toBeDisabled();
  }, 20_000);

  it('stock target: Restore stays on', async () => {
    expect(await backUp('radio-io-uv5r-mini')).toBeEnabled();
    expect(screen.queryByTestId('untried-write-warning')).toBeNull();
  });
});

describe('BuildRadioBackupPage zone table refusal over Bluetooth', () => {
  const GRANT = { transport: 'ble', device: {}, specs: [UV5R_MINI_FFE0_LINK] } as never;

  it('offers the unticked box; ticked, Restore again goes to the same radio confirmed', async () => {
    const restore = await backUp('radio-io-uv5r-mini');
    const open = vi.mocked(openRadioSessionForEgress);
    open.mockClear();
    open.mockImplementationOnce(async (_egress, opts) => {
      opts!.onGrant!(GRANT);
      throw new RadioInterlockError(
        'This radio holds an MM9PDY zone table.',
        UV5R_MINI_FFE0_LINK.writeConfirm!.interlockKey,
      );
    });
    expect(screen.queryByTestId('stock-firmware-confirm')).toBeNull();
    fireEvent.click(restore);
    const box = await screen.findByRole('checkbox', {
      name: 'This radio is running stock firmware now',
    });
    expect(box).not.toBeChecked();
    expect(screen.getByText(/its zones may show the wrong channels/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Restore again' })).toBeNull();
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Restore again' }));
    await screen.findByRole('button', { name: 'Restore to this radio' });
    expect(open.mock.calls[1]![1]).toMatchObject({
      grantedPort: GRANT,
      confirmedStockFirmware: true,
    });

    // Another visit to the dialog starts unconfirmed.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() => expect(restore).toBeEnabled());
    fireEvent.click(restore);
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(3));
    expect(open.mock.calls[2]![1]!.confirmedStockFirmware).toBeUndefined();
  });
});
