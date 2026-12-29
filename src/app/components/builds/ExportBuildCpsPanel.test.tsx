import { describe, expect, it, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { CpsPreviewResult } from '../../services/buildCpsExportService.ts';
import { BuildLayoutProvider } from '../../routes/builds/BuildLayoutContext.tsx';
import { DesignSystemV2Provider } from '../v2/index.ts';
import ExportBuildCpsPanel from './ExportBuildCpsPanel.tsx';

const {
  downloadCpsZip,
  downloadCpsFile,
  downloadCpsSingleFile,
  checkCpsExport,
  previewCpsExport,
  previewCpsSingleFile,
  listCpsExportFileNames,
  importRadioFoundryCodeplug,
} = vi.hoisted(() => ({
  checkCpsExport: vi.fn(async () => ({
    warnings: [] as ExportWarning[],
    fileNames: ['Channels.csv', 'Zones.csv'],
  })),
  downloadCpsZip: vi.fn(async () => ({ warnings: [] as ExportWarning[] })),
  importRadioFoundryCodeplug: vi.fn(async () => ({
    ok: true as const,
    channelCount: 1,
    zoneCount: 1,
    warnings: [] as string[],
    transmitNote: null as
      | import('@core/import-export/channelBehaviourDefaults/buildDefaultNotes.ts').ReadTransmitNote
      | null,
  })),
  downloadCpsFile: vi.fn(async () => ({ warnings: [] as string[] })),
  downloadCpsSingleFile: vi.fn(async () => ({ warnings: [] as string[] })),
  previewCpsExport: vi.fn(async (): Promise<CpsPreviewResult> => ({
    files: {
      'Channels.csv': 'Name,RxFrequency\nTestCh,145.00000',
      'Zones.csv': 'Name,Channels\nZone1,TestCh',
    },
    warnings: [],
    fileNames: ['Channels.csv', 'Zones.csv'],
  })),
  previewCpsSingleFile: vi.fn(async (): Promise<CpsPreviewResult> => ({
    files: {
      'Baofeng_UV-5R Mini_export.csv': 'Location,Name,Frequency\n0,TestCh,145.00000',
    },
    warnings: [],
    fileNames: ['Baofeng_UV-5R Mini_export.csv'],
  })),
  listCpsExportFileNames: vi.fn(async () => ['Channels.csv', 'Zones.csv']),
}));

vi.mock('../../services/buildCpsExportService.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/buildCpsExportService.ts')>();
  return {
    ...actual,
    // Keep real defaultCpsSingleFileName so poisoned CHIRP profile ids still throw in tests.
    defaultCpsZipFileName: () => 'demo-opengd77.zip',
    downloadCpsFile,
    downloadCpsSingleFile,
    downloadCpsZip,
    checkCpsExport,
    previewCpsExport,
    previewCpsSingleFile,
    listCpsExportFileNames,
    uploadCpsZipToDrive: vi.fn(),
  };
});

vi.mock('../../hooks/useUnsavedNavigationGuard.ts', () => ({
  useUnsavedNavigationGuard: () => ({
    modalOpen: false,
    stay: vi.fn(),
    leave: vi.fn(),
  }),
}));

vi.mock('../../state/useProjects.ts', () => ({
  useProjects: () => ({
    activeProjectId: 'project-1',
    activeProject: { name: 'Demo', interchange: {} },
  }),
}));

vi.mock('../../hooks/useGoogleDrive.ts', () => ({
  useGoogleDrive: () => ({
    connected: true,
    isConfigured: true,
    sessionExpired: false,
    withDriveAuthRetry: <T,>(operation: () => Promise<T>) => operation(),
  }),
}));

vi.mock('../../state/useFormatBuilds.ts', () => ({
  useFormatBuilds: () => ({
    putBuild: vi.fn(async () => ({ ok: true as const, revision: 2 })),
  }),
}));

vi.mock('../../services/radiofoundryCodeplugImportService.ts', () => ({
  importRadioFoundryCodeplug,
}));

vi.mock('../../lib/loadLibrarySlice.ts', async () => {
  const { emptyLibrary } = await import('@core/domain/factories.ts');
  return { loadLibrarySlice: vi.fn(async () => emptyLibrary()) };
});

vi.mock('../../state/persistence.ts', () => ({
  persistence: {
    listChannels: vi.fn(async () => [{ id: 'ch-1' }]),
    listAprsConfigurations: vi.fn(async () => []),
    putEgressPath: vi.fn(async () => ({ ok: true as const, revision: 2 })),
  },
}));

vi.mock('../import-export/DriveBrowserModal.tsx', () => ({
  default: () => null,
}));

function renderExportPanel(
  profileId: string,
  opts?: {
    hydration?: EgressPath['hydration'];
    router?: boolean;
    panelMode?: 'delivery' | 'settings';
    exportSettings?: RadioBuild['exportSettings'];
  },
) {
  const { build: newBuild, egress, egressPaths } = newRadioBuildForProfile('project-1', profileId);
  const build = opts?.exportSettings
    ? { ...newBuild, exportSettings: opts.exportSettings }
    : newBuild;
  if (opts?.hydration) {
    egress.hydration = opts.hydration;
  }
  const layoutValue = {
    build,
    buildId: build.id,
    egressPaths,
    activeEgress: egress,
    setActiveEgressId: vi.fn(),
    reloadEgressPaths: vi.fn(async () => {}),
  };
  const panel = (
    <DesignSystemV2Provider>
      <BuildLayoutProvider value={layoutValue}>
        <MantineProvider>
          <ExportBuildCpsPanel build={build} panelMode={opts?.panelMode} />
        </MantineProvider>
      </BuildLayoutProvider>
    </DesignSystemV2Provider>
  );
  if (opts?.router) {
    return render(<MemoryRouter>{panel}</MemoryRouter>);
  }
  return render(panel);
}

describe('ExportBuildCpsPanel', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    });
  });

  it('renders export name settings for shipped OpenGD77 builds', async () => {
    renderExportPanel('opengd77-1701', { panelMode: 'settings' });

    expect(await screen.findByText('Naming')).toBeInTheDocument();
    expect(screen.getByText('Shorten long names')).toBeInTheDocument();
    expect(screen.getByText('Default scan behaviour')).toBeInTheDocument();
  });

  it('renders Export button for shipped OpenGD77 builds', async () => {
    renderExportPanel('opengd77-1701');

    expect(await screen.findByText(/Export as/)).toBeInTheDocument();
    expect(screen.getAllByText('OpenGD77 CSV').length).toBeGreaterThan(0);
    const exportButton = await screen.findByRole('button', { name: 'Export…' });
    expect(exportButton).not.toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Download ZIP' })).not.toBeInTheDocument();
  });

  it('renders CHIRP single-file export actions for shipped CHIRP builds', async () => {
    renderExportPanel('chirp-uv5r', { router: true });

    expect(await screen.findByRole('button', { name: 'Export…' })).not.toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Download ZIP' })).not.toBeInTheDocument();
    expect(screen.queryByText(/not in the memory list/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/aren't in a zone/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Only analogue FM\/AM channels/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/FYI: there's another pathway for UV-5R Mini in the browser/),
    ).not.toBeInTheDocument();
  });

  it('does not show CHIRP try-NeonPlug tip on UV-5R Mini CHIRP pathway', async () => {
    renderExportPanel('chirp-uv5r', { router: true });

    expect(await screen.findByRole('button', { name: 'Export…' })).not.toBeDisabled();
    expect(
      screen.queryByText(/FYI: there's another pathway for UV-5R Mini in the browser/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Prefer Web Serial or NeonPlug for your DM-32/),
    ).not.toBeInTheDocument();
  });

  it('shows prefer-NeonPlug deprecation alert for DM32 CSV pathway only', async () => {
    const { unmount } = renderExportPanel('dm32-baofeng-dm32uv', { router: true });

    expect(
      await screen.findByText(/Prefer Web Serial or NeonPlug for your DM-32/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export…' })).not.toBeDisabled();
    unmount();

    renderExportPanel('opengd77-1701');
    expect(await screen.findByText(/Export as/)).toBeInTheDocument();
    expect(
      screen.queryByText(/Prefer Web Serial or NeonPlug for your DM-32/),
    ).not.toBeInTheDocument();
  });

  it('keeps export settings off the delivery panel', async () => {
    renderExportPanel('opengd77-1701');

    expect(await screen.findByText(/Export as/)).toBeInTheDocument();
    expect(screen.queryByText('Naming')).not.toBeInTheDocument();
  });

  it('shows settings on the settings panel for radio-io builds', async () => {
    const { build, egressPaths } = newRadioBuildForProfile('project-1', 'radio-io-uv5r-mini');
    const radioIo = egressPaths.find((path) => path.formatId === 'radio-io');
    if (!radioIo) throw new Error('expected Web Serial egress');

    render(
      <BuildLayoutProvider
        value={{
          build,
          buildId: build.id,
          egressPaths,
          activeEgress: radioIo,
          setActiveEgressId: vi.fn(),
          reloadEgressPaths: vi.fn(async () => {}),
        }}
      >
        <MantineProvider>
          <MemoryRouter>
            <ExportBuildCpsPanel build={build} panelMode="settings" />
          </MemoryRouter>
        </MantineProvider>
      </BuildLayoutProvider>,
    );

    expect(await screen.findByText('Naming')).toBeInTheDocument();
  });

  it('opens CSV preview modal for CHIRP single-file export', async () => {
    renderExportPanel('chirp-uv5r', { router: true });

    fireEvent.click(await screen.findByRole('button', { name: 'Export…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    const previewButton = await screen.findByRole('button', { name: 'Preview CSV' });
    fireEvent.click(previewButton);

    expect(await screen.findByRole('dialog', { name: 'CSV preview' })).toBeInTheDocument();
    await waitFor(() => {
      expect(previewCpsSingleFile).toHaveBeenCalled();
    });
    expect(await screen.findByRole('cell', { name: 'TestCh' })).toBeInTheDocument();
  });

  it('hides default scan behaviour for Anytone dedicated scan list builds', async () => {
    renderExportPanel('anytone-at-d890uv', { panelMode: 'settings' });

    expect(await screen.findByText('Organisation')).toBeInTheDocument();
    expect(screen.queryByText('Default scan behaviour')).not.toBeInTheDocument();
    expect(screen.getByText(/Library → Scan lists/i)).toBeInTheDocument();
    expect(screen.getByText(/Create scan lists from zones/i)).toBeInTheDocument();
  });

  it('shows AT-D890UV scan list timing fields on export settings', async () => {
    renderExportPanel('anytone-at-d890uv', { panelMode: 'settings' });

    expect(await screen.findByLabelText('Look Back Time A[s]')).toBeInTheDocument();
    expect(screen.getByLabelText('Look Back Time B[s]')).toBeInTheDocument();
    expect(screen.getByLabelText('Dropout Delay Time[s]')).toBeInTheDocument();
    expect(screen.getByLabelText('Dwell Time[s]')).toBeInTheDocument();
  });

  it('opens CSV preview modal with per-file tabs after Preview CSV', async () => {
    renderExportPanel('opengd77-1701');

    fireEvent.click(await screen.findByRole('button', { name: 'Export…' }));
    const previewButton = await screen.findByRole('button', { name: 'Preview CSV' });
    expect(previewButton).not.toBeDisabled();
    fireEvent.click(previewButton);

    expect(await screen.findByRole('dialog', { name: 'CSV preview' })).toBeInTheDocument();
    await waitFor(() => {
      expect(previewCpsExport).toHaveBeenCalled();
    });
    expect(await screen.findByRole('tab', { name: /Channels\.csv/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Zones\.csv/ })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'TestCh' })).toBeInTheDocument();
  });

  it('shows conditional Anytone receive-bank files in individual download buttons', async () => {
    listCpsExportFileNames.mockResolvedValueOnce([
      'Channel.CSV',
      'DMRZone.CSV',
      'ScanList.CSV',
      'DMRTalkGroups.CSV',
      'DMRDigitalContactList.CSV',
      'DMRReceiveGroupCallList.CSV',
      'AMAir.CSV',
    ]);
    previewCpsExport.mockResolvedValueOnce({
      files: {
        'Channel.CSV': '"No.","Channel Name"\n"1","DMR 1"',
        'AMAir.CSV': '"No.","Frequency[MHz]","Name"\n"1","118.8000","Tower"',
      },
      warnings: [],
      fileNames: ['Channel.CSV', 'AMAir.CSV'],
    });

    renderExportPanel('anytone-at-d890uv');

    fireEvent.click(await screen.findByRole('button', { name: 'Export…' }));
    expect(await screen.findByRole('button', { name: 'AMAir.CSV' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Channel.CSV' })).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'Preview CSV' }));
    expect(await screen.findByRole('dialog', { name: 'CSV preview' })).toBeInTheDocument();
    await waitFor(() => {
      expect(previewCpsExport).toHaveBeenCalled();
    });
    expect(await screen.findByRole('tab', { name: /AMAir\.CSV/ })).toBeInTheDocument();
  });

  it('shows conditional AMZone.CSV in individual download buttons and preview', async () => {
    listCpsExportFileNames.mockResolvedValueOnce([
      'Channel.CSV',
      'DMRZone.CSV',
      'ScanList.CSV',
      'DMRTalkGroups.CSV',
      'DMRDigitalContactList.CSV',
      'DMRReceiveGroupCallList.CSV',
      'AMAir.CSV',
      'AMZone.CSV',
    ]);
    previewCpsExport.mockResolvedValueOnce({
      files: {
        'AMZone.CSV':
          '"No.","Zone Name","Zone Channel Member","A Channel","Scan Channel "\n"1","AM Zone","Tower","Tower","Tower"',
      },
      warnings: [],
      fileNames: ['AMZone.CSV'],
    });

    renderExportPanel('anytone-at-d890uv');

    fireEvent.click(await screen.findByRole('button', { name: 'Export…' }));
    expect(await screen.findByRole('button', { name: 'AMZone.CSV' })).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'Preview CSV' }));
    expect(await screen.findByRole('dialog', { name: 'CSV preview' })).toBeInTheDocument();
    await waitFor(() => {
      expect(previewCpsExport).toHaveBeenCalled();
    });
    expect(await screen.findByRole('tab', { name: /AMZone\.CSV/ })).toBeInTheDocument();
  });

  it('opens NeonPlug export on What to export with greenfield choice', async () => {
    renderExportPanel('neonplug-dm32uv');

    fireEvent.click(await screen.findByRole('button', { name: 'Export…' }));
    expect(await screen.findByText(/Merge into radio-read base/i)).toBeInTheDocument();
    expect(screen.getByText(/not safe to write back/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Preview CSV' })).not.toBeInTheDocument();
  });

  it('enables radio-write download when DM32UV egress has stored hydration', async () => {
    renderExportPanel('neonplug-dm32uv', {
      hydration: {
        formatId: 'neonplug',
        sourceFileName: 'radio.neonplug',
        capturedAt: '2026-07-20T12:00:00.000Z',
        retain: {
          radioIds: [],
          quickContacts: [],
          messages: [],
          digitalEmergencies: [],
          analogEmergencies: [],
          encryptionKeys: [],
          digitalEmergencyConfig: null,
          radioSettings: { powerOnDisplayLine1: 'X' },
          radioInfo: { model: 'DP570UV' },
        },
      },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Export…' }));
    expect(await screen.findByText(/radio\.neonplug/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByRole('button', { name: 'Download for radio write' }),
    ).not.toBeDisabled();
  });

  it('persists donor settings messaging for UV5R-Mini NeonPlug builds', async () => {
    renderExportPanel('neonplug-uv5rmini');

    fireEvent.click(await screen.findByRole('button', { name: 'Export…' }));
    expect(await screen.findByText(/Merge into radio-read base/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('button', { name: /greenfield/i })).toBeInTheDocument();
  });

  it('enables radio-write download when UV5R-Mini egress has stored hydration', async () => {
    renderExportPanel('neonplug-uv5rmini', {
      hydration: {
        formatId: 'neonplug',
        sourceFileName: 'uv5r.neonplug',
        capturedAt: '2026-07-21T12:00:00.000Z',
        retain: {
          radioIds: [],
          quickContacts: [],
          messages: [],
          digitalEmergencies: [],
          analogEmergencies: [],
          encryptionKeys: [],
          digitalEmergencyConfig: null,
          radioSettings: { radioSpecific: { foo: 1 } },
          radioInfo: { model: 'UV5R-Mini' },
        },
      },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Export…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use stored donor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByRole('button', { name: 'Download for radio write' }),
    ).not.toBeDisabled();
  });

  it('shows Web Serial panel for Direct radio builds without CPS download', async () => {
    renderExportPanel('radio-io-uv5r-mini', { router: true });

    expect(await screen.findByText(/Direct radio via Web Serial/i)).toBeInTheDocument();
    expect(screen.getByText(/no CPS file export/i)).toBeInTheDocument();
    expect(screen.getByText(/Web Serial is experimental/)).toBeInTheDocument();
    expect(screen.queryByText('Naming')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download ZIP/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download CSV/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Write radio/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Read from radio/i })).not.toBeInTheDocument();
  });

  it('shows empty state when no active egress pathway', () => {
    const { build } = newRadioBuildForProfile('project-1', 'opengd77-1701');
    render(
      <BuildLayoutProvider
        value={{
          build,
          buildId: build.id,
          egressPaths: [],
          activeEgress: null,
          setActiveEgressId: vi.fn(),
          reloadEgressPaths: vi.fn(async () => {}),
        }}
      >
        <MantineProvider>
          <ExportBuildCpsPanel build={build} />
        </MantineProvider>
      </BuildLayoutProvider>,
    );

    expect(screen.getByText(/No export pathway/i)).toBeInTheDocument();
  });

  it('survives NeonPlug → CHIRP egress switch without poisoned profile id', async () => {
    const { build, egressPaths } = newRadioBuildForProfile('project-1', 'neonplug-uv5rmini');
    const neon = egressPaths.find((path) => path.formatId === 'neonplug');
    const chirp = egressPaths.find((path) => path.formatId === 'chirp');
    if (!neon || !chirp) throw new Error('expected UV-5R Mini NeonPlug + CHIRP egresses');
    const neonEgress = neon;
    const chirpEgress = chirp;

    function Uv5rMiniExportHarness() {
      const [activeEgressId, setActiveEgressId] = useState(neonEgress.id);
      const activeEgress = egressPaths.find((path) => path.id === activeEgressId) ?? neonEgress;

      return (
        <BuildLayoutProvider
          value={{
            build,
            buildId: build.id,
            egressPaths,
            activeEgress,
            setActiveEgressId,
            reloadEgressPaths: vi.fn(async () => {}),
          }}
        >
          <MantineProvider>
            <MemoryRouter>
              <ExportBuildCpsPanel build={build} />
            </MemoryRouter>
          </MantineProvider>
        </BuildLayoutProvider>
      );
    }

    render(<Uv5rMiniExportHarness />);

    expect(await screen.findByRole('button', { name: 'Export…' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /CHIRP/i }));
    expect(await screen.findByRole('button', { name: 'Export…' })).toBeInTheDocument();
    expect(
      screen.getByText(/Choose the runtime profile in the export dialog/i),
    ).toBeInTheDocument();
    expect(chirpEgress.formatId).toBe('chirp');
  });

  it('keeps projection settings visible across UV-5R Mini egress switches', async () => {
    const { build, egressPaths } = newRadioBuildForProfile('project-1', 'radio-io-uv5r-mini');
    const radioIo = egressPaths.find((path) => path.formatId === 'radio-io');
    const neon = egressPaths.find((path) => path.formatId === 'neonplug');
    const chirp = egressPaths.find((path) => path.formatId === 'chirp');
    if (!radioIo || !neon || !chirp) {
      throw new Error('expected UV-5R Mini Web Serial + NeonPlug + CHIRP egresses');
    }
    const radioIoEgress = radioIo;

    function Uv5rMiniSettingsHarness() {
      const [activeEgressId, setActiveEgressId] = useState(radioIoEgress.id);
      const activeEgress = egressPaths.find((path) => path.id === activeEgressId) ?? radioIoEgress;

      return (
        <BuildLayoutProvider
          value={{
            build,
            buildId: build.id,
            egressPaths,
            activeEgress,
            setActiveEgressId,
            reloadEgressPaths: vi.fn(async () => {}),
          }}
        >
          <MantineProvider>
            <MemoryRouter>
              <button type="button" onClick={() => setActiveEgressId(neon!.id)}>
                Switch NeonPlug
              </button>
              <button type="button" onClick={() => setActiveEgressId(chirp!.id)}>
                Switch CHIRP
              </button>
              <ExportBuildCpsPanel build={build} panelMode="settings" />
            </MemoryRouter>
          </MantineProvider>
        </BuildLayoutProvider>
      );
    }

    render(<Uv5rMiniSettingsHarness />);

    expect(await screen.findByText('Naming')).toBeInTheDocument();
    expect(screen.getByText('Default scan behaviour')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Switch NeonPlug' }));
    await waitFor(() => {
      expect(screen.getByText('Naming')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Switch CHIRP' }));
    await waitFor(() => {
      expect(screen.getByText('Naming')).toBeInTheDocument();
    });
  });

  it('downloads codeplug.bin, shows export warnings, and imports a chosen file', async () => {
    downloadCpsZip.mockResolvedValueOnce({
      warnings: [
        {
          kind: 'general',
          severity: 'problem',
          message: 'Scan list "Evening" was not written',
        },
      ],
    });
    renderExportPanel('radiofoundry-dm32uv', {
      exportSettings: { defaultForbidTransmit: 'forbid' },
    });

    const exportBtn = await screen.findByRole('button', { name: 'Export…' });
    expect(exportBtn).not.toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Download ZIP' })).not.toBeInTheDocument();
    expect(screen.getByText(/This downloads one/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Write radio/i })).not.toBeInTheDocument();

    fireEvent.click(exportBtn);
    fireEvent.click(await screen.findByTestId('export-download-binary'));
    expect(await screen.findByText('Scan list "Evening" was not written')).toBeInTheDocument();

    const input = document.querySelector('input[type="file"][accept*=".bin"]') as HTMLInputElement;
    expect(input.accept).toContain('.bin');
    const file = new File([new Uint8Array([1, 2, 3])], 'codeplug.bin');
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText('Imported 1 channel and 1 zone.')).toBeInTheDocument();
    expect(importRadioFoundryCodeplug).toHaveBeenCalledWith(
      'project-1',
      expect.any(Uint8Array),
      undefined,
      expect.any(String),
      { defaultForbidTransmit: 'forbid' },
    );
    expect(screen.queryByText('Check these after the import')).not.toBeInTheDocument();
  });

  it('lists the import warnings under the import line', async () => {
    importRadioFoundryCodeplug.mockResolvedValueOnce({
      ok: true as const,
      channelCount: 1,
      zoneCount: 1,
      warnings: ['Channel 3 "Odd" has mode byte 0x05.'],
      transmitNote: {
        newlyDefault: 1,
        alreadyDefault: 0,
        source: 'build',
        receiveOnly: true,
        libraryForbids: false,
      },
    });
    renderExportPanel('radiofoundry-dm32uv', { router: true });
    await screen.findByRole('button', { name: 'Export…' });

    const input = document.querySelector('input[type="file"][accept*=".bin"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], 'codeplug.bin');
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText('Check these after the import')).toBeInTheDocument();
    expect(screen.getByText('Channel 3 "Odd" has mode byte 0x05.')).toBeInTheDocument();
    expect(screen.getByText(/The file allows TX on this channel/)).toBeVisible();
    expect(screen.getByText(/If included in .*will use RX only/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open channels' })).toHaveAttribute(
      'href',
      '/library/channels',
    );
  });

  it('the export page has no warnings until the dialog opens', async () => {
    checkCpsExport.mockResolvedValueOnce({
      warnings: [{ kind: 'general', severity: 'problem', message: 'Hidden until dialog' }],
      fileNames: ['Channels.csv'],
    });
    renderExportPanel('opengd77-1701');
    expect(screen.queryByText('Hidden until dialog')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Export…' }));
    expect(await screen.findByText('Hidden until dialog')).toBeInTheDocument();
  });
});
