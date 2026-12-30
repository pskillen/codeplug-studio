import { mergeTrackingDashboardPrefs } from '@integrations/listPrefs/index.ts';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DesignSystemV2Provider } from '../../components/v2/index.ts';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import type { Satellite } from '@core/models/satellite.ts';
import { BuildLayoutProvider } from './BuildLayoutContext.tsx';
import BuildSatelliteKepsPage from './BuildSatelliteKepsPage.tsx';
import { persistence } from '../../state/persistence.ts';

/**
 * #1085 moved these behaviours here from `BuildRadioIoPanel.test.tsx`'s "Write Keps (#859)",
 * "capacity pre-flight (#1068)", and "satellite write preview (#1074)" describe blocks, which
 * covered the inline button/panel this page now replaces.
 */

const writeDialogState = vi.hoisted(() => ({
  open: vi.fn(),
  busy: false,
}));

vi.mock('../../components/builds/RadioWriteDialog/useRadioWriteDialog.tsx', () => ({
  useRadioWriteDialog: () => ({
    element: null,
    open: writeDialogState.open,
    get busy() {
      return writeDialogState.busy;
    },
  }),
}));

vi.mock('../../services/radioIoSession.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/radioIoSession.ts')>();
  return {
    ...actual,
    isRadioSerialSupported: () => true,
    getRadioSerialUnsupportedMessage: () => 'Web Serial not supported.',
  };
});

const kepsWriteFn = vi.fn(
  () => new Promise(() => {}), // never resolves — we only assert the disabled state mid-flight
);

let kepsPreviewStub:
  | ((satellites: readonly Satellite[], options?: { satelliteOverrides?: unknown[] }) => unknown[])
  | undefined;
let kepsExclusionsStub: ((satellites: readonly Satellite[]) => unknown[]) | undefined;

vi.mock('../../services/satelliteKepsWriteAdapters.ts', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../services/satelliteKepsWriteAdapters.ts')>();
  return {
    ...actual,
    hasSatelliteKepsWriteAdapter: (profileId: string) =>
      profileId === 'radio-io-at-d890uv' ||
      profileId === 'radio-io-opengd77-1701' ||
      profileId === 'radio-io-opengd77-md9600',
    getSatelliteKepsWriteAdapter: (profileId: string) =>
      profileId === 'radio-io-at-d890uv' ||
      profileId === 'radio-io-opengd77-1701' ||
      profileId === 'radio-io-opengd77-md9600'
        ? kepsWriteFn
        : undefined,
    getSatelliteKepsWriteCapacity: actual.getSatelliteKepsWriteCapacity,
    kepsWriteChecks: (...args: Parameters<typeof actual.kepsWriteChecks>) => {
      const checks = actual.kepsWriteChecks(...args);
      return {
        ...checks,
        entries:
          kepsPreviewStub?.(checks.satellites, {
            satelliteOverrides: args[2] ? [...args[2]] : [],
          }) ?? checks.entries,
        exclusions: kepsExclusionsStub?.(checks.satellites) ?? [],
      };
    },
  };
});

vi.mock('../../hooks/useUnsavedNavigationGuard.ts', () => ({
  useUnsavedNavigationGuard: () => ({ modalOpen: false, stay: vi.fn(), leave: vi.fn() }),
}));

vi.mock('../../state/useProjects.ts', () => ({
  useProjects: () => ({
    activeProjectId: 'project-1',
    activeProject: {
      name: 'Demo',
      revision: 1,
      satelliteLibraryLastUpdated: '2026-08-10T12:00:00.000Z',
    },
  }),
}));

const satellite: Satellite = {
  id: 'sat-1',
  projectId: 'project-1',
  revision: 1,
  updatedAt: '2024-01-01T00:00:00Z',
  name: 'ISS',
  noradId: 25544,
  enabled: true,
  source: 'celestrak',
  tleLine1: '1 25544U 98067A   24079.51782528  .00016717  00000-0  30721-3 0  9993',
  tleLine2: '2 25544  51.6416 335.6205 0006447  56.6529  36.3752 15.49560768 45087',
  epoch: '2024-01-01T00:00:00Z',
  classification: 'U',
  inclinationDeg: 51.6416,
  raanDeg: 335.6205,
  eccentricity: 0.0006447,
  argPerigeeDeg: 56.6529,
  meanAnomalyDeg: 36.3752,
  meanMotionRevPerDay: 15.4956,
  bstar: 0.00030721,
  elementSetNumber: 999,
  revolutionNumber: 4508,
  transmitters: [
    {
      id: 'tx-1',
      label: 'Voice',
      source: 'manual',
      includeInWrite: true,
      dismissed: false,
      mode: 'FM',
      uplinkHz: 145850000,
      downlinkHz: 436795000,
      uplinkToneHz: null,
      downlinkToneHz: null,
      satnogsUuid: null,
      satnogsAlive: null,
      satnogsStatus: null,
      satnogsSyncedAt: null,
    },
  ],
};

vi.mock('../../state/persistence.ts', () => ({
  persistence: {
    applySpacecraftEdit: vi.fn(async (edit) => ({
      ...edit,
      before: {
        ...edit.before,
        builds: edit.builds.map((b: (typeof edit.builds)[number]) => ({ ...b, revision: 2 })),
      },
    })),
    listSatellites: vi.fn(async () => [satellite]),
    subscribe: vi.fn(() => () => {}),
    putRadioBuild: vi.fn(async () => ({ ok: true, revision: 2 })),
  },
}));

function renderPage(profileId = 'radio-io-at-d890uv') {
  const { build, egress, egressPaths } = newRadioBuildForProfile('project-1', profileId);
  const layoutValue = {
    build,
    buildId: build.id,
    egressPaths,
    activeEgress: egress,
    setActiveEgressId: vi.fn(),
    reloadEgressPaths: vi.fn(async () => {}),
  };
  return render(
    <MemoryRouter>
      <BuildLayoutProvider value={layoutValue}>
        <MantineProvider>
          <DesignSystemV2Provider>
            <BuildSatelliteKepsPage />
          </DesignSystemV2Provider>
        </MantineProvider>
      </BuildLayoutProvider>
    </MemoryRouter>,
  );
}

describe('BuildSatelliteKepsPage — Write Keps (#1085, moved from #859)', () => {
  it('shows keps last-updated with a library refresh link', () => {
    renderPage();
    expect(screen.getByText(/Last updated:/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Update in Library' })).toHaveAttribute(
      'href',
      '/library/satellite-keps',
    );
  });

  it('renders a Write Keps button for a build with a keps-capable egress', () => {
    renderPage();
    expect(screen.getByRole('button', { name: 'Review Keps write' })).toBeInTheDocument();
  });

  it('the keps tab opens the Write dialog with only keps ticked', async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Review Keps write' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Review Keps write' }));
    expect(writeDialogState.open).toHaveBeenCalledWith({
      codeplug: false,
      contacts: false,
      settings: false,
      keps: true,
    });
  });

  it('disables the Write Keps button while the Write dialog is busy', () => {
    writeDialogState.busy = true;
    try {
      renderPage();
      expect(screen.getByRole('button', { name: 'Review Keps write' })).toBeDisabled();
    } finally {
      writeDialogState.busy = false;
    }
  });
});

function previewEntry(overrides: Record<string, unknown> = {}) {
  return {
    satelliteId: 'sat-1',
    satelliteName: 'ISS',
    transmitterId: 'tx-1',
    transmitterLabel: 'FM',
    mode: 'FM',
    encodedName: 'ISS',
    satelliteWireName: 'ISS',
    generatedWireName: 'ISS',
    suggestedFamiliarEncoded: 'ISS',
    suggestedOscarEncoded: null,
    hasWireNameOverride: false,
    uplinkHz: 145_850_000,
    downlinkHz: 436_795_000,
    nameTruncated: false,
    ...overrides,
  };
}

describe('BuildSatelliteKepsPage — satellite write preview (#1074)', () => {
  it('renders the live preview table when a preview function is registered for the profile', async () => {
    kepsPreviewStub = (satellites) => satellites.map(() => previewEntry());
    try {
      renderPage();
      expect(screen.getByText('Preview satellites to write')).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getAllByText('ISS').length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText('FM').length).toBeGreaterThanOrEqual(1);
      });
    } finally {
      kepsPreviewStub = undefined;
    }
  });

  it('shows a truncation indicator on a row hard-cut to the name budget (#1075, #1217)', async () => {
    // 8 chars — fills the whole write budget (nameLength: 8, stubbed above), so the shared
    // severity marker (wire-preview rework phase 6) classifies this as a hard cut, not a clean
    // shorten — see `satelliteNameRemediation`.
    kepsPreviewStub = () => [
      previewEntry({
        encodedName: 'CUBESAT2',
        satelliteWireName: 'CUBESAT2',
        generatedWireName: 'CUBESAT2',
        suggestedFamiliarEncoded: 'CUBESAT2',
        nameTruncated: true,
      }),
    ];
    try {
      renderPage();
      await waitFor(() => expect(screen.getByLabelText('Name truncated')).toBeInTheDocument());
    } finally {
      kepsPreviewStub = undefined;
    }
  });

  it('shows a dimmed shortened marker, not the orange triangle, for a clean shorten (#1217)', async () => {
    // Under the 8-char budget — the shared severity marker (phase 6) treats this as clean
    // dictionary shortening, not a damaging cut. The pre-#1217 behaviour put the orange
    // triangle on every `nameTruncated: true` row regardless of the result; that's the
    // over-severity this phase fixes.
    kepsPreviewStub = () => [
      previewEntry({
        encodedName: 'CUBESAT',
        satelliteWireName: 'CUBESAT',
        generatedWireName: 'CUBESAT',
        suggestedFamiliarEncoded: 'CUBESAT',
        nameTruncated: true,
      }),
    ];
    try {
      renderPage();
      await waitFor(() => expect(screen.getByLabelText('Name shortened')).toBeInTheDocument());
      expect(screen.queryByLabelText('Name truncated')).not.toBeInTheDocument();
    } finally {
      kepsPreviewStub = undefined;
    }
  });

  it('passes build satelliteOverrides to the preview function', async () => {
    const previewSpy = vi.fn(
      (satellites: readonly Satellite[], options?: { satelliteOverrides?: unknown[] }) => {
        void satellites;
        void options;
        return [previewEntry({ uplinkHz: null, downlinkHz: null })];
      },
    );
    kepsPreviewStub = previewSpy;
    try {
      renderPage();
      await waitFor(() => expect(previewSpy).toHaveBeenCalled());
      expect(previewSpy.mock.calls[0]?.[1]).toEqual({ satelliteOverrides: [] });
    } finally {
      kepsPreviewStub = undefined;
    }
  });

  it('pins Familiar suggestion from inline encoded-name editor after Apply', async () => {
    kepsPreviewStub = () => [
      previewEntry({
        encodedName: 'GEOSCA 1',
        satelliteWireName: 'GEOSCA 1',
        generatedWireName: 'GEOSCA 1',
        suggestedFamiliarEncoded: 'GEOSCA 1',
        nameTruncated: true,
      }),
    ];
    try {
      renderPage();
      await waitFor(() => expect(screen.getByText('GEOSCA 1')).toBeInTheDocument());
      fireEvent.click(screen.getByRole('button', { name: 'Edit encoded name' }));
      // Suggestion fills draft only — Apply commits the override.
      fireEvent.click(screen.getByRole('button', { name: 'GEOSCA 1' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save wire name' }));
      await waitFor(() =>
        expect(persistence.putRadioBuild).toHaveBeenCalledWith(
          expect.objectContaining({
            satelliteOverrides: expect.arrayContaining([
              expect.objectContaining({ libraryEntityId: 'tx-1', wireName: 'GEOSCA 1' }),
            ]),
          }),
          expect.anything(),
        ),
      );
    } finally {
      kepsPreviewStub = undefined;
    }
  });

  it('shows a non-blocking warning when encoded names collide', async () => {
    kepsPreviewStub = () => [
      previewEntry({ transmitterId: 'tx-1', transmitterLabel: 'FM A', encodedName: 'SAME' }),
      previewEntry({ transmitterId: 'tx-2', transmitterLabel: 'FM B', encodedName: 'SAME' }),
    ];
    try {
      renderPage();
      await waitFor(() => expect(screen.getByText('Duplicate encoded names')).toBeInTheDocument());
      expect(screen.getByText(/"SAME"/)).toBeInTheDocument();
    } finally {
      kepsPreviewStub = undefined;
    }
  });

  it('does not treat OpenGD77 slot siblings sharing a spacecraft name as a collision', async () => {
    kepsPreviewStub = () => [
      previewEntry({
        transmitterId: 'tx-fm',
        transmitterLabel: 'FM',
        encodedName: 'ISS',
        slot: 'fm',
      }),
      previewEntry({
        transmitterId: 'tx-aprs',
        transmitterLabel: 'APRS',
        encodedName: 'ISS',
        slot: 'aprs',
      }),
    ];
    try {
      renderPage('radio-io-opengd77-1701');
      await waitFor(() =>
        expect(screen.getByText('Preview satellites to write')).toBeInTheDocument(),
      );
      expect(screen.queryByText('Duplicate encoded names')).not.toBeInTheDocument();
    } finally {
      kepsPreviewStub = undefined;
    }
  });

  it('pins OpenGD77 encoded-name override to the satellite id', async () => {
    kepsPreviewStub = () => [
      previewEntry({
        encodedName: 'ISS',
        suggestedFamiliarEncoded: 'ISS',
        slot: 'fm',
      }),
    ];
    try {
      renderPage('radio-io-opengd77-1701');
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Edit encoded name' })).toBeInTheDocument(),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Edit encoded name' }));
      fireEvent.click(screen.getByRole('button', { name: 'ISS' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save wire name' }));
      await waitFor(() =>
        expect(persistence.putRadioBuild).toHaveBeenCalledWith(
          expect.objectContaining({
            satelliteOverrides: expect.arrayContaining([
              expect.objectContaining({ libraryEntityId: 'sat-1', wireName: 'ISS' }),
            ]),
          }),
          expect.anything(),
        ),
      );
    } finally {
      kepsPreviewStub = undefined;
    }
  });

  it('does not show a Slot column on D890 preview', async () => {
    kepsPreviewStub = () => [previewEntry()];
    try {
      renderPage();
      await waitFor(() =>
        expect(screen.getByText('Preview satellites to write')).toBeInTheDocument(),
      );
      expect(screen.queryByRole('columnheader', { name: 'Slot' })).not.toBeInTheDocument();
    } finally {
      kepsPreviewStub = undefined;
    }
  });

  it('shows OpenGD77 Freq 1/2/3 slot rows', async () => {
    kepsPreviewStub = () => [
      previewEntry({
        slot: 'fm',
        slotCandidates: [{ transmitterId: 'tx-1', label: 'FM', mode: 'FM' }],
      }),
      previewEntry({
        slot: 'aprs',
        transmitterId: '',
        transmitterLabel: '',
        mode: null,
        uplinkHz: null,
        downlinkHz: null,
        slotCandidates: [],
      }),
      previewEntry({
        slot: 'beacon',
        transmitterId: '',
        transmitterLabel: '',
        mode: null,
        uplinkHz: null,
        downlinkHz: null,
        slotCandidates: [],
      }),
    ];
    try {
      renderPage('radio-io-opengd77-1701');
      await waitFor(() =>
        expect(screen.getByRole('columnheader', { name: 'Slot' })).toBeInTheDocument(),
      );
      expect(screen.getByText('FM slot')).toBeInTheDocument();
      expect(screen.getByText('APRS slot')).toBeInTheDocument();
      expect(screen.getByText('Beacon slot')).toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: 'Radio' })).toBeInTheDocument();
      expect(screen.getAllByText('(none)').length).toBeGreaterThanOrEqual(2);
    } finally {
      kepsPreviewStub = undefined;
    }
  });

  it('shows a contested OpenGD77 slot picker', async () => {
    kepsPreviewStub = () => [
      previewEntry({
        transmitterId: 'tx-1',
        transmitterLabel: 'FM A',
        slot: 'fm',
        slotCandidates: [
          { transmitterId: 'tx-1', label: 'FM A', mode: 'FM' },
          { transmitterId: 'tx-2', label: 'FM B', mode: 'FM' },
        ],
      }),
    ];
    try {
      renderPage('radio-io-opengd77-1701');
      expect(
        await screen.findByRole('combobox', {
          name: 'Choose transmitter for FM slot',
        }),
      ).toBeInTheDocument();
    } finally {
      kepsPreviewStub = undefined;
    }
  });
});

describe('BuildSatelliteKepsPage — Excluded from write (#1085 follow-up)', () => {
  it('does not render the Excluded from write panel when nothing is excluded', async () => {
    kepsExclusionsStub = () => [];
    try {
      renderPage();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Review Keps write' })).toBeInTheDocument(),
      );
      expect(screen.queryByText('Excluded from write')).not.toBeInTheDocument();
    } finally {
      kepsExclusionsStub = undefined;
    }
  });

  it('renders excluded satellites/transmitters with their reason, collapsed by default', async () => {
    kepsExclusionsStub = (satellites) =>
      satellites.map((s) => ({
        satelliteId: s.id,
        transmitterId: 'tx-1',
        reason: 'SSTV not supported by Anytone D890.',
      }));
    try {
      renderPage();
      await waitFor(() => expect(screen.getByText('Excluded from write')).toBeInTheDocument());
      // Collapsed by default — reason text is not visible until expanded.
      expect(screen.queryByText('SSTV not supported by Anytone D890.')).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Excluded from write'));
      await waitFor(() =>
        expect(screen.getByText('SSTV not supported by Anytone D890.')).toBeInTheDocument(),
      );
    } finally {
      kepsExclusionsStub = undefined;
    }
  });
});

describe('BuildSatelliteKepsPage — no keps-capable egress', () => {
  it('redirects to Export when the build has no egress with a registered adapter', () => {
    const { build, egress, egressPaths } = newRadioBuildForProfile('project-1', 'neonplug-dm32uv');
    const layoutValue = {
      build,
      buildId: build.id,
      egressPaths,
      activeEgress: egress,
      setActiveEgressId: vi.fn(),
      reloadEgressPaths: vi.fn(async () => {}),
    };
    render(
      <MemoryRouter initialEntries={[`/builds/${build.id}/satellite-keps`]}>
        <BuildLayoutProvider value={layoutValue}>
          <MantineProvider>
            <DesignSystemV2Provider>
              <BuildSatelliteKepsPage />
            </DesignSystemV2Provider>
          </MantineProvider>
        </BuildLayoutProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByText('Satellite keps')).not.toBeInTheDocument();
  });
});

it('offers Stale only and reviewed exclusion on the dedicated build page', async () => {
  vi.mocked(persistence.listSatellites).mockResolvedValueOnce([
    satellite,
    { ...satellite, id: 'recent', name: 'Fresh', epoch: new Date().toISOString() },
    { ...satellite, id: 'unknown', name: 'Unknown', epoch: 'broken' },
  ]);
  renderPage();
  fireEvent.click(await screen.findByLabelText('Select Fresh'));
  fireEvent.click(screen.getByRole('button', { name: 'Stale only' }));
  expect(screen.queryByRole('button', { name: 'Exclude' })).toBeNull();
  expect(screen.queryByLabelText('Select Fresh')).toBeNull();
  expect(screen.queryByLabelText('Select Unknown')).toBeNull();
  fireEvent.click(screen.getByText('Select all matches (1)'));
  fireEvent.click(screen.getByRole('button', { name: 'Exclude' }));
  expect(await screen.findByText(/1 of 1 selected will change/)).toBeVisible();
  expect(screen.getByText(/3 → 2 \/ 25 slots/)).toBeVisible();
  fireEvent.click(screen.getByText('Apply to 1'));
  await screen.findByRole('button', { name: 'Undo' });
  expect(persistence.applySpacecraftEdit).toHaveBeenCalledWith(
    expect.objectContaining({
      rows: [],
      builds: [
        expect.objectContaining({
          satelliteOverrides: [
            expect.objectContaining({ libraryEntityId: 'sat-1', excluded: true }),
          ],
        }),
      ],
    }),
  );
});

it('shows all three choices on each level and protects an included pair while the spacecraft is excluded', async () => {
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Stale only' }));
  const [parent, pair] = screen.getAllByRole('radiogroup');
  const options = (group: HTMLElement) => Array.from(group.querySelectorAll('input'));
  expect(options(parent!).map((el) => el.value)).toEqual(['exclude', 'inherit', 'include']);
  fireEvent.click(options(pair!)[2]!);
  await waitFor(() => expect(options(pair!)[2]).toBeChecked());
  fireEvent.click(options(parent!)[0]!);
  await waitFor(() => expect(options(pair!)[2]).toBeDisabled());
  expect(options(pair!)[2]).toBeChecked();
  expect(screen.getByText('Spacecraft off · pair choice saved')).toBeVisible();
  fireEvent.click(options(parent!)[1]!);
  await waitFor(() => expect(options(pair!)[2]).toBeEnabled());
  expect(options(pair!)[2]).toBeChecked();
});

it('uses this project’s local stale threshold for the selection', async () => {
  mergeTrackingDashboardPrefs('project-1', { orbitAgeDays: 3 });
  try {
    const epoch = new Date(Date.now() - 4 * 86400000).toISOString();
    vi.mocked(persistence.listSatellites).mockResolvedValueOnce([
      { ...satellite, name: 'Recent', epoch },
    ]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Stale only' }));
    expect(screen.getByLabelText('Select Recent')).toBeVisible();
    expect(screen.getByText('Select all matches (1)')).toBeVisible();
  } finally {
    mergeTrackingDashboardPrefs('project-1', { orbitAgeDays: 14 });
  }
});
