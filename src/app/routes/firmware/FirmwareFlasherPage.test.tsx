import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FirmwareError } from '@core/firmware/errors.ts';
import {
  L1_VM,
  radioReportFrame,
} from '@core/radios/baofeng/uv-5r-mini/__fixtures__/radioReportFrame.ts';
import { DEVELOPER_MODE_KEY, setDeveloperMode } from '@integrations/preferences/developerMode.ts';
import type {
  PublishedFirmwareRelease,
  FirmwareReleaseSummary,
  LoadedFirmwarePatch,
} from '@core/firmware/releases/types.ts';
import type { PreparedFirmwareImage } from '@core/services/firmware/prepareFirmwareImage.ts';
import * as radioIo from '@integrations/radio-io';
import { getFirmwareUpdater } from '@integrations/radio-io';

import * as envGate from '../../services/firmwareFlashEnvGate.ts';
import * as flash from '../../services/firmwareFlash.ts';
import FirmwareFlasherPage, {
  FIRMWARE_DESKTOP_ONLY,
  FIRMWARE_UNAVAILABLE_ON_SITE,
} from './FirmwareFlasherPage.tsx';

vi.mock('@integrations/radio-io', async (importOriginal) => {
  const actual = await importOriginal<typeof radioIo>();
  return {
    ...actual,
    isWebSerialSupported: vi.fn(() => true),
    isCapacitorSerialSupported: vi.fn(() => false),
  };
});

vi.mock('../../services/firmwareFlashEnvGate.ts', () => ({
  listOfferedFirmwareUpdaters: vi.fn(),
}));

vi.mock('../../services/firmwareFlash.ts', async (importOriginal) => ({
  // Pure helpers the UV-5R Mini's Prepare step uses.
  releaseHasFileForLayout: (await importOriginal<typeof flash>()).releaseHasFileForLayout,
  noFileForRadioMessage: (await importOriginal<typeof flash>()).noFileForRadioMessage,
  filesToNamedBytes: vi.fn(async (files: File[]) =>
    files.map((f) => ({ name: f.name, bytes: new Uint8Array(1) })),
  ),
  verifyStockFiles: vi.fn(),
  prepareFlash: vi.fn(),
  listPublishedReleases: vi.fn(),
  listPublishedToStock: vi.fn(async () => []),
  loadPublishedToStock: vi.fn(),
  loadChosenPatch: vi.fn(),
  grantFirmwarePort: vi.fn(),
  grantFirmwarePreflightPort: vi.fn(),
  runFirmwarePreflightProbe: vi.fn(),
  grantFirmwareSafetyBackupPort: vi.fn(),
  runFirmwareSafetyBackup: vi.fn(),
  findFirmwareSafetyBackupRecord: vi.fn(() => null),
  grantFirmwareRadioReportPort: vi.fn(),
  readFirmwareRadioReport: vi.fn(),
  recordFirmwareSafetyBackupSaved: vi.fn(() => true),
  recordFirmwareSafetyBackupFile: vi.fn(),
  runFirmwareFlash: vi.fn(),
  formatFirmwareFlashSummary: vi.fn(() => 'SUMMARY TEXT'),
}));

vi.mock('../../state/useFormatBuilds.ts', () => ({
  useFormatBuilds: () => ({ projectId: null, builds: [], loading: false }),
}));

const DM32 = getFirmwareUpdater('baofeng-dm32uv')!;
const IMAGE = {
  radioId: 'baofeng-dm32uv',
  provenance: 'stock',
  stockVersion: DM32.stock.version,
  title: `stock firmware ${DM32.stock.version}`,
  package: { radioId: 'baofeng-dm32uv', files: {} },
  sha256: { bin: 'cd'.repeat(32) },
  verifyHint: 'The radio boots to its normal screen.',
} as unknown as PreparedFirmwareImage;

function release(tag: string, channel: 'final' | 'rc'): PublishedFirmwareRelease {
  return {
    radioId: 'baofeng-dm32uv',
    tag,
    patchName: 'baofeng-dm32-firmware',
    channel,
    patchFile: `synthetic-${tag}.patch.json`,
    patchSha256: 'ee'.repeat(32),
    stockVersion: DM32.stock.version,
    publishedOn: '2026-01-01',
    summary: `Summary of ${tag}.`,
    verifyHint: `Release ${tag} verify hint.`,
    resultSha256: { bin: 'ff'.repeat(32) },
    loadBytes: async () => new Uint8Array(0),
    loadNotes: async () => `**What's in it**\n\n- Notes for ${tag}`,
  };
}

function summaryOf(r: PublishedFirmwareRelease): FirmwareReleaseSummary {
  return {
    radioId: r.radioId,
    key: r.tag,
    label: r.tag,
    title: `MM9PDY modded firmware ${r.tag}`,
    channel: r.channel,
    provenance: 'published',
    release: r,
  };
}

const FINAL = summaryOf(release('1.0.0', 'final'));
const RC = summaryOf(release('1.1.0-rc.1', 'rc'));

function loadedFor(r: PublishedFirmwareRelease): LoadedFirmwarePatch {
  return {
    bytes: new Uint8Array(0),
    sha256: r.patchSha256,
    parsed: { description: { version: r.tag } } as unknown as LoadedFirmwarePatch['parsed'],
    provenance: 'published',
    release: r,
  };
}

const UNREVIEWED: LoadedFirmwarePatch = {
  bytes: new Uint8Array(0),
  sha256: '12'.repeat(32),
  parsed: {
    description: { name: 'baofeng-dm32-firmware', version: '7.7.7' },
  } as unknown as LoadedFirmwarePatch['parsed'],
  provenance: 'unreviewed',
};

function renderPage() {
  const router = createMemoryRouter([{ path: '/firmware', element: <FirmwareFlasherPage /> }], {
    initialEntries: ['/firmware'],
  });
  return render(<RouterProvider router={router} />);
}

const cont = () => fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

async function walkToFlashStep({ tickChecks = true } = {}) {
  renderPage();
  fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
  cont();
  expect(screen.getByText(/Stock firmware \(v1\.01\.048\)/)).toBeInTheDocument();
  cont();
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File(['x'], 'stock.zip')] },
  });
  await screen.findByText(/verified/);
  cont();
  await screen.findByText(/Ready to flash/);
  cont();
  const checks = screen.getAllByRole('checkbox');
  expect(checks).toHaveLength(4);
  if (!tickChecks) return;
  for (const c of checks) fireEvent.click(c);
  cont();
  expect(screen.getByText(DM32.stock.bootloaderEntry.steps[0]!)).toBeInTheDocument();
  cont();
}

/** The "Your radio" step's sub-heading. */
const RADIO_CHECK_SUB = 'Check Studio can update this radio before you find any files.';

/** Pick the UV-5R Mini and continue to the "Your radio" step, which comes before Firmware (D133). */
async function walkMiniToCheck() {
  fireEvent.click(screen.getByRole('radio', { name: /UV-5R Mini/ }));
  cont();
  expect(screen.getByText(RADIO_CHECK_SUB)).toBeInTheDocument();
}

/** The Firmware step's sub-heading. */
const FIRMWARE_SUB = 'Choose what to put on the radio.';

/** On the Firmware step: drop a patch file, accept it, and continue to the Stock firmware step. */
async function chooseMiniPatch() {
  expect(screen.getByText(FIRMWARE_SUB)).toBeInTheDocument();
  // The last .json dropzone is Advanced's patch file; the Mini's Back to stock has one above it.
  const patch = Array.from(
    document.querySelectorAll<HTMLInputElement>('input[type="file"][accept=".json"]'),
  ).at(-1)!;
  fireEvent.change(patch, { target: { files: [new File(['{}'], 'mine.patch.json')] } });
  await waitFor(() => expect(flash.loadChosenPatch).toHaveBeenCalled());
  const understand = await screen.findByRole('checkbox', { name: 'I understand' });
  fireEvent.click(understand);
  cont();
}

/** On the Stock firmware step: supply a file, wait for it to verify, and continue. */
async function supplyStock() {
  const stock = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(stock, { target: { files: [new File(['x'], 'stock.ufw')] } });
  await screen.findByText(/verified/);
  cont();
}

describe('FirmwareFlasherPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([DM32]);
    vi.mocked(radioIo.isWebSerialSupported).mockReturnValue(true);
    vi.mocked(radioIo.isCapacitorSerialSupported).mockReturnValue(false);
    vi.mocked(flash.verifyStockFiles).mockResolvedValue({
      descriptor: DM32.stock,
      package: { radioId: 'baofeng-dm32uv', files: {} },
      sha256: { bin: 'ab'.repeat(32) },
      via: 'zip',
      zipMismatchNoted: false,
    });
    vi.mocked(flash.prepareFlash).mockResolvedValue(IMAGE);
    vi.mocked(flash.listPublishedReleases).mockImplementation(async (_radioId, includeRc) =>
      includeRc ? [FINAL, RC] : [FINAL],
    );
    vi.mocked(flash.loadChosenPatch).mockImplementation(async (_radioId, choice) =>
      choice.kind === 'release' ? loadedFor(choice.summary.release!) : UNREVIEWED,
    );
    vi.mocked(flash.grantFirmwarePort).mockResolvedValue({} as radioIo.SerialPortLike);
    vi.mocked(flash.grantFirmwarePreflightPort).mockResolvedValue({} as radioIo.SerialPortLike);
    vi.mocked(flash.grantFirmwareSafetyBackupPort).mockResolvedValue({} as radioIo.SerialPortLike);
  });

  it('shows compatibility below the radio cards on the first step, and before the release browser', async () => {
    const view = renderPage();
    expect(
      screen
        .getByRole('radio', { name: /Baofeng DM-32UV/ })
        .compareDocumentPosition(screen.getByRole('table')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await screen.findByText('1.0.0');
    view.unmount();
    vi.mocked(radioIo.isWebSerialSupported).mockReturnValue(false);
    renderPage();
    expect(
      screen
        .getByRole('table')
        .compareDocumentPosition(screen.getByText(/This browser can't flash firmware/)) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows the all-radios table on the first step only', async () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Firmware compatibility' })).toBeInTheDocument();
    await screen.findByText('1.0.0');
    fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
    cont();
    expect(screen.queryByRole('heading', { name: 'Firmware compatibility' })).toBeNull();
    expect(screen.queryByLabelText('Firmware compatibility table')).toBeNull();
  });

  it("points the Mini's card at the table instead of listing every version", () => {
    const mini = getFirmwareUpdater('baofeng-uv5rmini')!;
    vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([mini]);
    renderPage();
    const card = screen.getByRole('radio', { name: /UV-5R Mini/ });
    expect(card).toHaveTextContent('Supported versions: see Firmware compatibility below.');
    expect(card).not.toHaveTextContent(mini.stock.supportedRadios!);
  });

  it("shows the chosen Mini's own table on Your radio, before any read", async () => {
    const mini = getFirmwareUpdater('baofeng-uv5rmini')!;
    vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([mini]);
    renderPage();
    fireEvent.click(screen.getByRole('radio', { name: /UV-5R Mini/ }));
    cont();
    expect(
      screen.getByRole('heading', { name: 'Is your Baofeng UV-5R Mini supported?' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Firmware compatibility' })).toBeNull();
    expect(screen.getAllByRole('row')).toHaveLength(4);
    expect(flash.readFirmwareRadioReport).not.toHaveBeenCalled();
  });

  it('matches each Mini row to its own published final', async () => {
    const mini = getFirmwareUpdater('baofeng-uv5rmini')!;
    vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([mini]);
    const row = (base: string) => ({
      ...FINAL,
      radioId: mini.radioId,
      release: { ...FINAL.release!, radioId: mini.radioId, base },
    });
    vi.mocked(flash.listPublishedReleases).mockResolvedValue([
      row('nrfb-v0.04'),
      row('nrfb-v0.05'),
    ]);
    renderPage();
    await waitFor(() =>
      expect(
        within(screen.getByRole('row', { name: /V0.05/ })).getByText('1.0.0'),
      ).toBeInTheDocument(),
    );
    expect(
      within(screen.getByRole('row', { name: /V0.04/ })).getByText('1.0.0'),
    ).toBeInTheDocument();
  });

  it('shows Not yet for a known Mini base without a final', async () => {
    const mini = getFirmwareUpdater('baofeng-uv5rmini')!;
    vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([mini]);
    vi.mocked(flash.listPublishedReleases).mockResolvedValue([
      {
        ...FINAL,
        radioId: mini.radioId,
        release: { ...FINAL.release!, radioId: mini.radioId, base: 'nrfb-v0.04' },
      },
    ]);
    renderPage();
    await waitFor(() =>
      expect(
        within(screen.getByRole('row', { name: /V0.05/ })).getByText('Not yet'),
      ).toBeInTheDocument(),
    );
    expect(
      within(screen.getByRole('row', { name: /V0.04/ })).getByText('1.0.0'),
    ).toBeInTheDocument();
  });

  it('shows index failure separately from unsupported', async () => {
    vi.mocked(flash.listPublishedReleases).mockRejectedValue(new Error('offline'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load firmware availability',
    );
    expect(screen.getByText('Availability unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Not yet')).toBeNull();
  });

  it('leaves hardware and suffix blank where a model has no variant data', async () => {
    renderPage();
    const cells = within(screen.getByRole('row', { name: /Baofeng DM-32UV/ })).getAllByRole('cell');
    expect(cells[0]).toBeEmptyDOMElement();
    expect(cells[1]).toBeEmptyDOMElement();
    expect(cells[2]).toHaveTextContent(DM32.stock.version);
    await screen.findByText('1.0.0');
  });

  it('renders the radio card', () => {
    renderPage();
    expect(screen.getByRole('radio', { name: /Baofeng DM-32UV/ })).toHaveTextContent(
      DM32.stock.version,
    );
  });

  it("links to the firmware project, and to the radio's user guide once the radio is chosen", async () => {
    renderPage();
    const project = screen.getByRole('link', { name: 'MM9PDY firmware: user guides and releases' });
    expect(project).toHaveAttribute('href', 'https://github.com/pskillen/mm9pdy-firmware');
    expect(project).toHaveAttribute('target', '_blank');
    expect(project).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('link', { name: 'User guide' })).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
    cont();
    await screen.findByText('Summary of 1.0.0.');
    const guide = screen.getByRole('link', { name: 'User guide' });
    expect(guide).toHaveAttribute(
      'href',
      'https://github.com/pskillen/mm9pdy-firmware/blob/main/docs/baofeng-dm32uv/README.md',
    );
    expect(guide).toHaveAttribute('target', '_blank');
    expect(guide).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('says which radios are supported on the card and above every later step, for a radio that says so', async () => {
    const supported = 'radios whose Radio Info shows Firmware V9.99.';
    vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([
      { ...DM32, stock: { ...DM32.stock, supportedRadios: supported } },
    ]);
    renderPage();
    expect(screen.getByRole('radio', { name: /Baofeng DM-32UV/ })).toHaveTextContent(
      `Supported: ${supported}`,
    );
    fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
    cont();
    await screen.findByText('Summary of 1.0.0.');
    expect(screen.getByText(`Supported: ${supported}`)).toBeInTheDocument();
  });

  it('shows no supported-radios line for a radio without one', async () => {
    renderPage();
    expect(screen.queryByText(/Supported:/)).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
    cont();
    await screen.findByText('Summary of 1.0.0.');
    expect(screen.queryByText(/Supported:/)).toBeNull();
  });

  it('requires a patch and shows own-image instructions for a radio without stock flash', async () => {
    const stock = {
      ...DM32.stock,
      zip: undefined,
      stockFlashOffered: false,
      stockSources: [
        {
          kind: 'own-image' as const,
          label: 'Your image',
          instructions: 'Build it from your radio.',
        },
      ],
      members: [{ ...DM32.stock.members[0]!, fileName: 'stock.ufw' }],
    };
    vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([{ ...DM32, stock }]);
    renderPage();
    fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
    cont();
    expect(screen.queryByText(/Stock firmware \(v1/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.click(await screen.findByRole('radio', { name: /MM9PDY modded firmware 1.0.0/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
    cont();
    expect(screen.getByText(/Build it from your radio/)).toBeInTheDocument();
    expect(screen.getByText('Drop stock.ufw')).toBeInTheDocument();
    expect(screen.queryByText(/Files Studio needs from the zip/)).not.toBeInTheDocument();
  });

  describe('a radio whose way back to stock is a to-stock patch', () => {
    const stock = {
      ...DM32.stock,
      stockFlashOffered: false,
      baseName: 'syn-v1',
      stockReturn: { help: 'Use the to-stock file from the release artifact.' },
    };
    const toStockLoaded = (buildName: string): LoadedFirmwarePatch => ({
      bytes: new Uint8Array(0),
      sha256: '34'.repeat(32),
      parsed: {
        description: { name: 'baofeng-dm32-firmware', version: '0.1', base: 'syn-v1', buildName },
      } as unknown as LoadedFirmwarePatch['parsed'],
      provenance: 'unreviewed',
    });
    const dropToStock = (name: string) => {
      const card = screen.getByText('Back to stock').closest('div')!;
      const input = card.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(input, { target: { files: [new File(['{}'], name)] } });
    };

    beforeEach(() => {
      vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([{ ...DM32, stock }]);
    });

    it('offers "Back to stock" with its help line, and never the plain stock', async () => {
      renderPage();
      fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
      cont();
      expect(screen.getByText('Back to stock')).toBeInTheDocument();
      expect(
        screen.getByText('Use the to-stock file from the release artifact.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: /Stock firmware/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    });

    it('takes a to-stock patch with no risk tick and names the stock it puts back', async () => {
      vi.mocked(flash.loadChosenPatch).mockResolvedValue(toStockLoaded('syn-v1'));
      renderPage();
      fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
      cont();
      dropToStock('uv5rmini-fw-to-stock-syn-v1.patch.json');
      expect(
        await screen.findByText(`This file puts back the stock firmware ${stock.version}.`),
      ).toBeInTheDocument();
      expect(vi.mocked(flash.loadChosenPatch).mock.calls[0]![1]).toMatchObject({
        kind: 'back-to-stock',
      });
      expect(screen.queryByText('I understand')).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
    });

    it('selects a published to-stock patch and enables Continue', async () => {
      const row = { ...FINAL.release!, base: 'syn-v1' };
      vi.mocked(flash.listPublishedToStock).mockResolvedValue([row]);
      const loaded = { ...toStockLoaded('syn-v1'), provenance: 'published' as const };
      vi.mocked(flash.loadPublishedToStock).mockResolvedValue({
        choice: { kind: 'back-to-stock', file: { name: 'patch.json', bytes: new Uint8Array() } },
        loaded,
      });
      renderPage();
      fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
      cont();
      fireEvent.click(
        await screen.findByRole('radio', { name: `Puts back stock firmware ${stock.version}` }),
      );
      await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
      expect(flash.loadPublishedToStock).toHaveBeenCalledWith(DM32.radioId, row);
    });

    it('refuses a file that is not a to-stock patch', async () => {
      vi.mocked(flash.loadChosenPatch).mockRejectedValue(
        new FirmwareError('patch-not-to-stock', "This file isn't a to-stock patch."),
      );
      renderPage();
      fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
      cont();
      dropToStock('mm9pdy.patch.json');
      expect(await screen.findByText("This file isn't a to-stock patch.")).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    });
  });

  it('shows the unavailable message when nothing is offered', () => {
    vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([]);
    renderPage();
    expect(screen.getByText(FIRMWARE_UNAVAILABLE_ON_SITE)).toBeInTheDocument();
  });

  it('needs every preflight box ticked, including the risk acknowledgement', async () => {
    await walkToFlashStep({ tickChecks: false });
    expect(screen.getByText(/flash at your own risk/)).toBeInTheDocument();
    const continueButton = screen.getByRole('button', { name: 'Continue' });
    const checks = screen.getAllByRole('checkbox');
    for (const c of checks.slice(0, 3)) fireEvent.click(c);
    expect(continueButton).toBeDisabled();
    fireEvent.click(checks[3]!);
    expect(continueButton).not.toBeDisabled();
  });

  it('lists the stock sources on the Stock step', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
    cont();
    cont();
    expect(screen.getByText('Where to get it:')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: DM32.stock.zip!.fileName })).toHaveAttribute(
      'href',
      expect.stringMatching(/^https:/),
    );
  });

  describe('a radio with its own pre-flight', () => {
    const WITH_PREFLIGHT = {
      ...DM32,
      preflight: {
        attestations: [
          { id: 'one', label: 'Attestation one', help: 'Look at the screen.' },
          { id: 'two', label: 'Attestation two' },
        ],
        probe: {
          title: 'Check the radio',
          steps: ['Switch the radio on normally.'],
          link: DM32.link,
          run: vi.fn(),
        },
      },
    } as unknown as typeof DM32;

    async function walkToPreflight() {
      vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([WITH_PREFLIGHT]);
      renderPage();
      fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
      cont();
      cont();
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(input, { target: { files: [new File(['x'], 'stock.zip')] } });
      await screen.findByText(/verified/);
      cont();
      await screen.findByText(/Ready to flash/);
      cont();
    }

    const SKIP_LABEL = "I've already tested this radio with Codeplug Studio";
    /** Tick every box except the opt-in to skip the radio check. */
    const tickAcknowledgements = () => {
      for (const c of screen.getAllByRole('checkbox')) {
        if (c !== screen.getByLabelText(SKIP_LABEL)) fireEvent.click(c);
      }
    };

    it('blocks Continue until every attestation is ticked and the probe passed', async () => {
      vi.mocked(flash.runFirmwarePreflightProbe).mockResolvedValue({
        ok: true,
        summary: 'Model X',
      });
      await walkToPreflight();
      expect(screen.getByText('Look at the screen.')).toBeInTheDocument();
      const continueButton = screen.getByRole('button', { name: 'Continue' });
      tickAcknowledgements();
      expect(continueButton).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Check the radio' }));
      expect(await screen.findByText(/Radio checked: Model X/)).toBeInTheDocument();
      expect(continueButton).not.toBeDisabled();
    });

    it('leaves the skip box unticked by default and lets it replace the radio check', async () => {
      await walkToPreflight();
      const skip = screen.getByLabelText(SKIP_LABEL);
      expect(skip).not.toBeChecked();
      tickAcknowledgements();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      fireEvent.click(skip);
      expect(screen.getByRole('button', { name: 'Check the radio' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Continue' })).not.toBeDisabled();
      expect(flash.runFirmwarePreflightProbe).not.toHaveBeenCalled();
    });

    it('still needs the acknowledgements when the radio check is skipped', async () => {
      await walkToPreflight();
      fireEvent.click(screen.getByLabelText(SKIP_LABEL));
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    });

    it('shows the refusal and keeps Continue disabled when the probe fails', async () => {
      vi.mocked(flash.runFirmwarePreflightProbe).mockResolvedValue({
        ok: false,
        code: 'wrongIdent',
        message: 'This radio reports something else.',
      });
      await walkToPreflight();
      tickAcknowledgements();
      fireEvent.click(screen.getByRole('button', { name: 'Check the radio' }));
      expect(await screen.findByText('This radio reports something else.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    });
  });

  describe('a radio that requires a safety backup', () => {
    const SAFETY = {
      title: 'Safety backup of the radio',
      why: 'Calibration cannot be rebuilt.',
      steps: ['Switch on normally.'],
      link: DM32.link,
      expectedDuration: '1 minute',
      recordFamily: 'fake',
      serialHint: 'On the label.',
      normaliseSerial: (t: string) => t.trim().toUpperCase(),
      run: vi.fn(),
      verifyFile: vi.fn(),
    };
    const WITH = {
      ...DM32,
      preflight: { attestations: [], probe: undefined, safetyBackup: SAFETY },
    } as unknown as typeof DM32;
    const BUTTON = 'Check / take safety backup';
    beforeEach(() => {
      vi.mocked(flash.findFirmwareSafetyBackupRecord).mockReset().mockReturnValue(null);
    });

    async function walk(descriptor: typeof DM32 = WITH) {
      vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([descriptor]);
      renderPage();
      fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
      cont();
      cont();
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(input, { target: { files: [new File(['x'], 'stock.zip')] } });
      await screen.findByText(/verified/);
      cont();
      await screen.findByText(/Ready to flash/);
      cont();
      for (const c of screen.getAllByRole('checkbox')) fireEvent.click(c);
    }
    const typeSerial = (v: string) =>
      fireEvent.change(screen.getByLabelText('Radio serial number'), { target: { value: v } });
    const continueButton = () => screen.getByRole('button', { name: 'Continue' });

    it('needs the serial, and keeps Continue disabled until done', async () => {
      await walk();
      expect(screen.getByText('Calibration cannot be rebuilt.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: BUTTON })).toBeDisabled();
      expect(continueButton()).toBeDisabled();
    });

    it('a recorded serial passes the step with no radio I/O', async () => {
      vi.mocked(flash.findFirmwareSafetyBackupRecord).mockImplementation((_r, serial) =>
        serial.trim().toUpperCase() === 'AB 1'
          ? { radioKey: 'AB 1', fileName: 'cal-AB1.zip', fingerprint: '1a2b3c4d' }
          : null,
      );
      await walk();
      expect(continueButton()).toBeDisabled();
      typeSerial('ab 1');
      expect(await screen.findByText(/already saved/)).toBeInTheDocument();
      expect(continueButton()).not.toBeDisabled();
      expect(flash.grantFirmwareSafetyBackupPort).not.toHaveBeenCalled();
      expect(flash.runFirmwareSafetyBackup).not.toHaveBeenCalled();
    });

    it('a picked backup file for the typed serial completes the step with no radio I/O', async () => {
      vi.mocked(flash.recordFirmwareSafetyBackupFile).mockResolvedValue({
        ok: true,
        recorded: true,
        info: {
          radioKey: 'AB 1',
          region: 'cal',
          fileName: 'cal-AB1.zip',
          sha256: 'aa',
          fingerprint: '1a2b3c4d',
          summary: 's',
        },
      });
      await walk();
      typeSerial('AB 1');
      fireEvent.change(screen.getByTestId('safety-backup-file'), {
        target: { files: [new File(['x'], 'cal-AB1.zip')] },
      });
      expect(await screen.findByText(/already saved/)).toBeInTheDocument();
      expect(continueButton()).not.toBeDisabled();
      expect(flash.runFirmwareSafetyBackup).not.toHaveBeenCalled();
    });

    it('a picked backup file for another serial does not complete the step', async () => {
      vi.mocked(flash.recordFirmwareSafetyBackupFile).mockResolvedValue({
        ok: true,
        recorded: true,
        info: {
          radioKey: 'ZZ 9',
          region: 'cal',
          fileName: 'cal-ZZ9.zip',
          sha256: 'aa',
          fingerprint: '1a2b3c4d',
          summary: 's',
        },
      });
      await walk();
      typeSerial('AB 1');
      fireEvent.change(screen.getByTestId('safety-backup-file'), {
        target: { files: [new File(['x'], 'cal-ZZ9.zip')] },
      });
      expect(await screen.findByText(/not the serial typed/)).toBeInTheDocument();
      expect(continueButton()).toBeDisabled();
    });

    it('a taken backup needs the tick, which records it', async () => {
      vi.mocked(flash.runFirmwareSafetyBackup).mockResolvedValue({
        ok: true,
        outcome: {
          kind: 'taken',
          radioKey: 'AB 1',
          summary: 'RT V100',
          region: 'cal',
          fileName: 'cal-AB1.zip',
          zipBytes: new Uint8Array(1),
          sha256: 'aa',
          fingerprint: '1a2b3c4d',
        },
      });
      await walk();
      typeSerial('AB 1');
      fireEvent.click(screen.getByRole('button', { name: BUTTON }));
      const tick = await screen.findByRole('checkbox', {
        name: "I've saved cal-AB1.zip (fingerprint 1a2b3c4d)",
      });
      expect(flash.recordFirmwareSafetyBackupSaved).not.toHaveBeenCalled();
      expect(continueButton()).toBeDisabled();
      fireEvent.click(tick);
      expect(flash.recordFirmwareSafetyBackupSaved).toHaveBeenCalledTimes(1);
      expect(continueButton()).not.toBeDisabled();
    });

    it('shows a refusal and the probe skip does not stand in for it', async () => {
      vi.mocked(flash.runFirmwareSafetyBackup).mockResolvedValue({
        ok: false,
        code: 'wrongIdent',
        message: 'Not an RT95.',
      });
      await walk({
        ...WITH,
        preflight: {
          attestations: [],
          probe: { title: 'Check the radio', steps: [], link: DM32.link, run: vi.fn() },
          safetyBackup: SAFETY,
        },
      } as unknown as typeof DM32);
      fireEvent.click(screen.getByLabelText("I've already tested this radio with Codeplug Studio"));
      expect(continueButton()).toBeDisabled();
      typeSerial('AB 1');
      fireEvent.click(screen.getByRole('button', { name: BUTTON }));
      expect(await screen.findByText('Not an RT95.')).toBeInTheDocument();
      expect(continueButton()).toBeDisabled();
    });

    it('shows no safety backup section for a radio without one', async () => {
      await walk(DM32);
      expect(screen.queryByLabelText('Radio serial number')).not.toBeInTheDocument();
    });
  });

  it('asks for the update-mode confirmation before Connect and flash when the radio has one', async () => {
    const CONFIRM = 'The screen is blank. It does not say UPDATE THE RF CPU.';
    vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([
      { ...DM32, preflight: { attestations: [], updateModeConfirm: CONFIRM } } as typeof DM32,
    ]);
    await walkToFlashStep();
    const connect = screen.getByRole('button', { name: 'Connect and flash' });
    expect(connect).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: CONFIRM }));
    expect(connect).not.toBeDisabled();
  });

  it('shows the done screen with the verify hint', async () => {
    vi.mocked(flash.runFirmwareFlash).mockResolvedValue({
      ok: true,
      radioId: 'baofeng-dm32uv',
      image: IMAGE,
      ident: { radioId: 'baofeng-dm32uv', model: 'M', raw: new Uint8Array(0) },
      result: { framesSent: 1, dataFrames: 1, elapsedMs: 1, end: 'eot-sent' },
      startedAt: 'now',
    });
    await walkToFlashStep();
    fireEvent.click(screen.getByRole('button', { name: 'Connect and flash' }));
    expect(await screen.findByText(/then check: The radio boots/)).toBeInTheDocument();
    expect(screen.getByTestId('firmware-flash-summary')).toHaveTextContent('SUMMARY TEXT');
  });

  it('shows the connect-step warnings beside "Connect and flash"', async () => {
    await walkToFlashStep();
    expect(screen.getByRole('button', { name: 'Connect and flash' })).toBeInTheDocument();
    expect(screen.getByText(DM32.stock.bootloaderEntry.warnings[0]!)).toBeInTheDocument();
  });

  it.each([
    ['port-closed-by-radio', /The radio restarted into the new firmware/],
    ['acknowledged', /Power-cycle the radio if it hasn't restarted, then check: The radio boots/],
    ['eot-sent', /Power-cycle the radio if it hasn't restarted, then check: The radio boots/],
    ['no-reply', /Every block was accepted, but the radio didn't confirm the end/],
  ] as const)('renders the %s end state as success', async (end, message) => {
    vi.mocked(flash.runFirmwareFlash).mockResolvedValue({
      ok: true,
      radioId: 'baofeng-dm32uv',
      image: IMAGE,
      ident: { radioId: 'baofeng-dm32uv', model: 'M', raw: new Uint8Array(0) },
      result: { framesSent: 1, dataFrames: 1, elapsedMs: 1, end },
      startedAt: 'now',
    });
    await walkToFlashStep();
    fireEvent.click(screen.getByRole('button', { name: 'Connect and flash' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Done' })).toBeInTheDocument();
    expect(screen.queryByText(/Don't keep power-cycling the radio/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Nothing was written/)).not.toBeInTheDocument();
  });

  it('offers Start over after step 1, resets the wizard, and hides it while a flash runs', async () => {
    vi.mocked(flash.runFirmwareFlash).mockReturnValue(new Promise(() => {}));
    await walkToFlashStep();
    expect(screen.getByRole('button', { name: 'Start over' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect and flash' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Start over' })).toBeNull());
  });

  it('Start over returns to step 1 with the choices cleared', async () => {
    await walkToFlashStep();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.queryByRole('button', { name: 'Start over' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('shows the recovery screen after a failure that touched the radio', async () => {
    vi.mocked(flash.runFirmwareFlash).mockResolvedValue({
      ok: false,
      radioId: 'baofeng-dm32uv',
      image: IMAGE,
      code: 'timeout',
      message: 'The radio stopped answering.',
      position: 'block#57',
      radioTouched: true,
      startedAt: 'now',
    });
    await walkToFlashStep();
    fireEvent.click(screen.getByRole('button', { name: 'Connect and flash' }));
    expect(await screen.findByText(/Don't keep power-cycling the radio/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing was written/)).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'recovering a radio after a failed flash' }),
    ).toHaveAttribute(
      'href',
      'https://github.com/pskillen/codeplug-studio/blob/main/docs/features/firmware-flashing/README.md#recovery',
    );
  });

  it('says nothing was written after a failure before touch', async () => {
    vi.mocked(flash.runFirmwareFlash).mockResolvedValue({
      ok: false,
      radioId: 'baofeng-dm32uv',
      image: IMAGE,
      code: 'wrongIdent',
      message: 'Wrong model.',
      position: 'identify',
      radioTouched: false,
      startedAt: 'now',
    });
    await walkToFlashStep();
    fireEvent.click(screen.getByRole('button', { name: 'Connect and flash' }));
    expect(await screen.findByText(/Nothing was written/)).toBeInTheDocument();
  });

  it('asks before cancelling once the radio has been touched', async () => {
    vi.mocked(flash.runFirmwareFlash).mockImplementation(async (input) => {
      input.onProgress({
        cur: 10,
        max: 100,
        msg: 'Transfer 8/840',
        phase: 'transfer',
        radioTouched: true,
      });
      return new Promise((r) => {
        input.signal.addEventListener('abort', () =>
          r({
            ok: false,
            radioId: 'baofeng-dm32uv',
            image: IMAGE,
            code: 'aborted',
            message: 'Stopped.',
            position: 'block#8',
            radioTouched: true,
            startedAt: 'now',
          }),
        );
      });
    });
    await walkToFlashStep();
    fireEvent.click(screen.getByRole('button', { name: 'Connect and flash' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(
      await screen.findByText('Stopping now leaves the radio needing a re-flash.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(await screen.findByText(/Don't keep power-cycling the radio/)).toBeInTheDocument();
  });

  describe('in the Android app (#1657)', () => {
    /** A granted device as the Capacitor plugin lists it: no Web Serial port anywhere. */
    const CAPACITOR_PORT: flash.FirmwarePort = {
      transport: 'capacitor',
      device: {
        deviceId: 7,
        vendorId: 0x1a86,
        productId: 0x7523,
      } as unknown as radioIo.UsbDeviceLike,
    };

    beforeEach(() => {
      vi.mocked(radioIo.isWebSerialSupported).mockReturnValue(false);
      vi.mocked(radioIo.isCapacitorSerialSupported).mockReturnValue(true);
      vi.mocked(flash.grantFirmwarePort).mockResolvedValue(CAPACITOR_PORT);
    });

    it('says desktop only when no radio is offered', () => {
      vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([]);
      renderPage();
      expect(screen.getByText(FIRMWARE_DESKTOP_ONLY)).toBeInTheDocument();
    });

    it('shows the wizard, not the release browser, when a radio is offered', () => {
      renderPage();
      expect(screen.getByRole('radio', { name: /Baofeng DM-32UV/ })).toBeInTheDocument();
      expect(screen.queryByText(/This browser can't flash firmware/)).not.toBeInTheDocument();
    });

    it('lets the stock picker take any file: the pinned hashes decide', () => {
      renderPage();
      fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
      cont();
      cont();
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      expect(input).not.toHaveAttribute('accept');
    });

    it('flashes through the Capacitor port, with the phone copy', async () => {
      vi.mocked(flash.runFirmwareFlash).mockResolvedValue({
        ok: true,
        radioId: 'baofeng-dm32uv',
        image: IMAGE,
        ident: { radioId: 'baofeng-dm32uv', model: 'M', raw: new Uint8Array(0) },
        result: { framesSent: 1, dataFrames: 1, elapsedMs: 1, end: 'eot-sent' },
        startedAt: 'now',
      });
      await walkToFlashStep();
      expect(screen.getByText(/through a USB-OTG adapter, tap the button/)).toBeInTheDocument();
      expect(screen.getByText(/Keep the app in front and the screen on/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Connect and flash' }));
      expect(await screen.findByText(/then check: The radio boots/)).toBeInTheDocument();
      expect(flash.runFirmwareFlash).toHaveBeenCalledWith(
        expect.objectContaining({ radioId: 'baofeng-dm32uv', port: CAPACITOR_PORT }),
      );
    });

    it('shows why no cable was found, and sends nothing', async () => {
      vi.mocked(flash.grantFirmwarePort).mockRejectedValueOnce(
        new Error('More than one programming cable is connected. Unplug the others and try again.'),
      );
      await walkToFlashStep();
      fireEvent.click(screen.getByRole('button', { name: 'Connect and flash' }));
      expect(
        await screen.findByText(/More than one programming cable is connected/),
      ).toBeInTheDocument();
      expect(flash.runFirmwareFlash).not.toHaveBeenCalled();
    });

    describe('with developer mode on', () => {
      beforeEach(async () => {
        const actual = await vi.importActual<typeof envGate>(
          '../../services/firmwareFlashEnvGate.ts',
        );
        vi.mocked(envGate.listOfferedFirmwareUpdaters).mockImplementation(
          actual.listOfferedFirmwareUpdaters,
        );
        setDeveloperMode(true);
        vi.mocked(flash.grantFirmwareRadioReportPort).mockResolvedValue(CAPACITOR_PORT);
        vi.mocked(flash.readFirmwareRadioReport).mockResolvedValue({
          ok: true,
          bytes: radioReportFrame({}),
        });
        vi.mocked(flash.loadChosenPatch).mockResolvedValue(UNREVIEWED);
      });
      afterEach(() => localStorage.removeItem(DEVELOPER_MODE_KEY));

      it('offers the developer-mode radios only (#1674)', () => {
        renderPage();
        const offered = screen.getAllByRole('radio');
        expect(offered).toHaveLength(4);
        expect(screen.getByRole('radio', { name: /Baofeng DM-32UV/ })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: /AnyTone AT-D890UV/ })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: /RT95 front panel/ })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: /UV-5R Mini/ })).toBeInTheDocument();
      });

      it('reads the radio on "Your radio" through the Capacitor port', async () => {
        renderPage();
        await walkMiniToCheck();

        expect(flash.readFirmwareRadioReport).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Read the radio' }));
        expect(await screen.findByText('MM9PDY build: mm9pdy-L2-0.2.0-rc.1')).toBeInTheDocument();
        expect(flash.grantFirmwareRadioReportPort).toHaveBeenCalledWith('baofeng-uv5rmini');
        expect(flash.readFirmwareRadioReport).toHaveBeenCalledTimes(1);
        expect(flash.readFirmwareRadioReport).toHaveBeenCalledWith(
          expect.objectContaining({ radioId: 'baofeng-uv5rmini', port: CAPACITOR_PORT }),
        );
        cont();
        await chooseMiniPatch();
        await supplyStock();
        await waitFor(() => expect(flash.prepareFlash).toHaveBeenCalled());
        expect(vi.mocked(flash.prepareFlash).mock.calls.at(-1)![4]).toBe('L2');
        expect(flash.readFirmwareRadioReport).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe.each([
    { platform: 'a desktop browser', web: true },
    { platform: 'the Android app', web: false },
  ])('the UV-5R Mini\'s "Your radio" step, in $platform (#1670)', ({ web }) => {
    beforeEach(async () => {
      const actual = await vi.importActual<typeof envGate>(
        '../../services/firmwareFlashEnvGate.ts',
      );
      vi.mocked(envGate.listOfferedFirmwareUpdaters).mockImplementation(
        actual.listOfferedFirmwareUpdaters,
      );
      // The Android app offers the Mini only with developer mode on; the step is the same either way.
      setDeveloperMode(true);
      vi.mocked(radioIo.isWebSerialSupported).mockReturnValue(web);
      vi.mocked(radioIo.isCapacitorSerialSupported).mockReturnValue(!web);
      vi.mocked(flash.grantFirmwareRadioReportPort).mockResolvedValue(
        {} as Awaited<ReturnType<typeof flash.grantFirmwareRadioReportPort>>,
      );
      vi.mocked(flash.loadChosenPatch).mockResolvedValue(UNREVIEWED);
    });
    afterEach(() => localStorage.removeItem(DEVELOPER_MODE_KEY));

    const readAs = async (bytes: Uint8Array) => {
      vi.mocked(flash.readFirmwareRadioReport).mockResolvedValueOnce({ ok: true, bytes });
      fireEvent.click(screen.getByRole('button', { name: /^Read the radio/ }));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /^Read the radio/ })).toBeEnabled(),
      );
    };
    /** Firmware comes after "Your radio": nothing is offered until the radio is identified. */
    const firmwareStepShown = () => screen.queryByText(FIRMWARE_SUB) !== null;

    it.each(['manual', 'report'])(
      'a wrong Mini stock file names both variants and keeps Continue disabled (%s)',
      async (method) => {
        renderPage();
        await walkMiniToCheck();
        if (method === 'manual') {
          await readAs(new Uint8Array(64).fill(0xff));
          fireEvent.change(screen.getByLabelText('Suffix'), { target: { value: 'NRFB' } });
          fireEvent.change(screen.getByLabelText('Radio Info: Hardware'), {
            target: { value: 'V1.7' },
          });
          fireEvent.change(screen.getByLabelText('Radio Info: Firmware'), {
            target: { value: 'V0.05' },
          });
        } else {
          await readAs(
            radioReportFrame({
              suffix: 'NRFB',
              version: 'V0.05',
              vm: L1_VM,
              name: 'v0.05-NRFB-1.1.0',
            }),
          );
        }
        cont();
        await chooseMiniPatch();
        vi.mocked(flash.verifyStockFiles).mockRejectedValueOnce(
          new FirmwareError(
            'stock-wrong-version',
            'This is the v0.27 (NRF) stock file. Your radio needs stock-nrfb-v0.05.ufw.',
          ),
        );
        const stock = document.querySelector('input[type="file"]') as HTMLInputElement;
        fireEvent.change(stock, { target: { files: [new File(['x'], 'renamed.ufw')] } });
        expect(await screen.findByText(/This is the v0.27/)).toHaveTextContent(
          'stock-nrfb-v0.05.ufw',
        );
        expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
        expect(flash.verifyStockFiles).toHaveBeenCalledWith(
          'baofeng-uv5rmini',
          expect.anything(),
          'nrfb-v0.05',
        );
      },
    );

    it('comes between Radio and Firmware in the steps (D133)', async () => {
      renderPage();
      await walkMiniToCheck();
      const steps = screen.getByLabelText('Firmware flasher steps').textContent ?? '';
      expect(steps.indexOf('Radio')).toBeLessThan(steps.indexOf('Your radio'));
      expect(steps.indexOf('Your radio')).toBeLessThan(steps.indexOf('Firmware'));
      expect(steps.indexOf('Firmware')).toBeLessThan(steps.indexOf('Stock firmware'));
      await waitFor(() =>
        expect(flash.listPublishedReleases).toHaveBeenCalledWith('baofeng-uv5rmini', false),
      );
      expect(firmwareStepShown()).toBe(false);
      expect(flash.loadChosenPatch).not.toHaveBeenCalled();
    });

    it("offers only the releases built on the radio's base, and says when its variant is behind", async () => {
      const mini = (tag: string, base: string, stockVersion: string): FirmwareReleaseSummary => ({
        ...summaryOf({
          ...release(tag, 'final'),
          radioId: 'baofeng-uv5rmini',
          patchName: 'baofeng-uv5rmini-firmware',
          stockVersion,
          base,
        }),
        key: `${base}:${tag}`,
        supports: [stockVersion],
      });
      vi.mocked(flash.listPublishedReleases).mockResolvedValue([
        mini('1.1.0', 'nrf-v0.27', 'v0.27 (NRF)'),
        mini('1.0.0', 'nrfb-v0.04', 'v0.04 (NRFB)'),
        mini('1.0.0', 'nrf-v0.27', 'v0.27 (NRF)'),
      ]);
      renderPage();
      await walkMiniToCheck();
      await readAs(radioReportFrame({ vm: [0x95000, 0x68000], suffix: 'NRFB', version: 'V0.04' }));
      cont();
      expect(firmwareStepShown()).toBe(true);
      expect(await screen.findAllByRole('radio', { name: /MM9PDY modded firmware/ })).toHaveLength(
        1,
      );
      expect(
        screen.getByRole('radio', { name: /MM9PDY modded firmware 1\.0\.0/ }),
      ).toBeInTheDocument();
      expect(
        screen.getByText('For the Baofeng UV-5R Mini on stock v0.04 (NRFB)'),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          'MM9PDY modded firmware 1.1.0 is out for radios on stock v0.27 (NRF), but not yet for stock v0.04 (NRFB). Your radio gets it once its own release is published.',
        ),
      ).toBeInTheDocument();
    });

    it('stock v0.04 and v0.05 each offer only their own published release', async () => {
      const mini = (base: string, stockVersion: string): FirmwareReleaseSummary => ({
        ...summaryOf({
          ...release('1.1.0', 'final'),
          radioId: 'baofeng-uv5rmini',
          patchName: 'baofeng-uv5rmini-firmware',
          stockVersion,
          base,
        }),
        key: `${base}:1.1.0`,
        supports: [stockVersion],
      });
      const rows = [mini('nrfb-v0.04', 'v0.04 (NRFB)'), mini('nrfb-v0.05', 'v0.05 (NRFB)')];
      for (const [version, expected, available] of [
        ['V0.04', 'nrfb-v0.04', rows],
        ['V0.05', 'nrfb-v0.05', rows],
        ['V0.05', 'nrfb-v0.05', [rows[0]!]],
      ] as const) {
        vi.mocked(flash.listPublishedReleases).mockResolvedValue(available);
        vi.mocked(flash.loadChosenPatch).mockClear();
        const view = renderPage();
        await walkMiniToCheck();
        await readAs(new Uint8Array(64).fill(0xff));
        fireEvent.change(screen.getByLabelText('Suffix'), { target: { value: 'NRFB' } });
        fireEvent.change(screen.getByLabelText('Radio Info: Hardware'), {
          target: { value: 'V1.7' },
        });
        fireEvent.change(screen.getByLabelText('Radio Info: Firmware'), {
          target: { value: version },
        });
        cont();
        if (available.length === 1) {
          expect(
            await screen.findByText(/No firmware release is published.*v0\.05/),
          ).toBeInTheDocument();
          expect(
            screen.queryByRole('radio', { name: /MM9PDY modded firmware 1\.1\.0/ }),
          ).toBeNull();
        } else {
          const choices = await screen.findAllByRole('radio', {
            name: /MM9PDY modded firmware 1\.1\.0/,
          });
          expect(choices).toHaveLength(1);
          fireEvent.click(choices[0]!);
          await waitFor(() =>
            expect(flash.loadChosenPatch).toHaveBeenCalledWith(
              'baofeng-uv5rmini',
              expect.objectContaining({
                summary: expect.objectContaining({ key: `${expected}:1.1.0` }),
              }),
            ),
          );
        }
        view.unmount();
      }
    });

    it("says no release is published for the radio's firmware when its base has none", async () => {
      vi.mocked(flash.listPublishedReleases).mockResolvedValue([]);
      renderPage();
      await walkMiniToCheck();
      await readAs(radioReportFrame({ vm: [0x95000, 0x68000], suffix: 'NRFB', version: 'V0.04' }));
      cont();
      expect(
        await screen.findByText(
          /No firmware release is published for the Baofeng UV-5R Mini on stock v0\.04 \(NRFB\) yet\./,
        ),
      ).toBeInTheDocument();
    });

    it('explains a crossed local patch before allowing Continue', async () => {
      vi.mocked(flash.loadChosenPatch).mockResolvedValue({
        ...UNREVIEWED,
        parsed: {
          description: { base: 'nrfb-v0.05', name: 'mini', version: '1.1.0' },
        } as LoadedFirmwarePatch['parsed'],
      });
      renderPage();
      await walkMiniToCheck();
      await readAs(new Uint8Array(64).fill(0xff));
      fireEvent.change(screen.getByLabelText('Suffix'), { target: { value: 'NRFB' } });
      fireEvent.change(screen.getByLabelText('Radio Info: Hardware'), {
        target: { value: 'V1.7' },
      });
      fireEvent.change(screen.getByLabelText('Radio Info: Firmware'), {
        target: { value: 'V0.04' },
      });
      cont();
      const patch = Array.from(
        document.querySelectorAll<HTMLInputElement>('input[type="file"][accept=".json"]'),
      ).at(-1)!;
      fireEvent.change(patch, { target: { files: [new File(['{}'], 'crossed.patch.json')] } });
      expect(await screen.findByText(/Not available in this release:/)).toHaveTextContent(
        'Nothing was prepared or sent to the radio.',
      );
      fireEvent.click(await screen.findByRole('checkbox', { name: 'I understand' }));
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      expect(flash.prepareFlash).not.toHaveBeenCalled();
    });

    it('stops an unsupported Mini before any release is offered', async () => {
      renderPage();
      await walkMiniToCheck();
      await readAs(new Uint8Array(64).fill(0xff));
      expect(screen.getByLabelText('Radio Info: Firmware')).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Radio Info: Firmware'), {
        target: { value: 'V0.27' },
      });
      fireEvent.change(screen.getByLabelText('Suffix'), { target: { value: 'Other' } });
      fireEvent.change(screen.getByLabelText('Radio Info: Hardware'), {
        target: { value: 'V1.7' },
      });
      expect(
        screen.getByText("Studio doesn't support this radio's suffix; nothing was sent."),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      cont();
      expect(screen.getByText(RADIO_CHECK_SUB)).toBeInTheDocument();
      expect(firmwareStepShown()).toBe(false);
      expect(flash.verifyStockFiles).not.toHaveBeenCalled();
    });

    it('stops a Mini reporting firmware Studio does not know before any release is offered', async () => {
      renderPage();
      await walkMiniToCheck();
      await readAs(radioReportFrame({ vm: [0x96000, 0x66000] }));
      expect(
        screen.getByText("This radio reports firmware Studio doesn't support. Nothing was sent."),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      expect(firmwareStepShown()).toBe(false);
    });

    it('lets a supported Mini on, and Prepare shows its answer with a way back', async () => {
      renderPage();
      await walkMiniToCheck();
      await readAs(radioReportFrame({}));
      expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
      cont();
      expect(firmwareStepShown()).toBe(true);
      await chooseMiniPatch();
      await supplyStock();
      await waitFor(() => expect(flash.prepareFlash).toHaveBeenCalled());
      expect(screen.getByText('Your radio, as it reported itself:')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Read the radio/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Check your radio again' }));
      expect(screen.getByText(RADIO_CHECK_SUB)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Read the radio again' })).toBeInTheDocument();
    });
  });
});

describe('FirmwareFlasherPage — releases and patch files', () => {
  async function toFirmwareStep() {
    renderPage();
    fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
    cont();
    await screen.findByText('Summary of 1.0.0.');
  }

  function dropPatch() {
    const input = document.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['{}'], 'mine.patch.json')] } });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([DM32]);
    vi.mocked(radioIo.isWebSerialSupported).mockReturnValue(true);
    vi.mocked(radioIo.isCapacitorSerialSupported).mockReturnValue(false);
    vi.mocked(flash.listPublishedReleases).mockImplementation(async (_radioId, includeRc) =>
      includeRc ? [FINAL, RC] : [FINAL],
    );
    vi.mocked(flash.loadChosenPatch).mockImplementation(async (_radioId, choice) =>
      choice.kind === 'release' ? loadedFor(choice.summary.release!) : UNREVIEWED,
    );
  });

  describe('without Web Serial (phones, tablets, other browsers)', () => {
    beforeEach(() => {
      vi.mocked(radioIo.isWebSerialSupported).mockReturnValue(false);
    });

    it('lists the published releases, with notes and RCs, but no way to flash', async () => {
      renderPage();
      expect(screen.getByText(/This browser can't flash firmware/)).toBeInTheDocument();
      expect(await screen.findByText('Summary of 1.0.0.')).toBeInTheDocument();
      expect(screen.getAllByText(DM32.stock.label).length).toBeGreaterThan(0);
      expect(screen.queryByText(/1\.1\.0-rc\.1/)).not.toBeInTheDocument();
      expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Show release candidates'));
      const rc = await screen.findByText(/MM9PDY modded firmware 1\.1\.0-rc\.1/);
      expect(rc).toHaveTextContent('Pre-release');

      const details = screen.getAllByText('Release notes')[0]!.closest('details')!;
      details.open = true;
      fireEvent(details, new Event('toggle'));
      expect(
        await screen.findByText(/Notes for 1\.1\.0-rc\.1|Notes for 1\.0\.0/),
      ).toBeInTheDocument();
      expect(flash.loadChosenPatch).not.toHaveBeenCalled();
    });

    it("links to the project and to each radio's user guide", async () => {
      renderPage();
      expect(
        screen.getByRole('link', { name: 'MM9PDY firmware: user guides and releases' }),
      ).toHaveAttribute('href', 'https://github.com/pskillen/mm9pdy-firmware');
      const guide = screen.getByRole('link', { name: 'User guide' });
      expect(guide).toHaveAttribute(
        'href',
        'https://github.com/pskillen/mm9pdy-firmware/blob/main/docs/baofeng-dm32uv/README.md',
      );
      expect(guide).toHaveAttribute('target', '_blank');
      expect(guide).toHaveAttribute('rel', 'noopener noreferrer');
      expect(await screen.findByText('Summary of 1.0.0.')).toBeInTheDocument();
    });

    it('says which radios are supported, for a radio that says so', async () => {
      vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([
        { ...DM32, stock: { ...DM32.stock, supportedRadios: 'radios on V9.99.' } },
      ]);
      vi.mocked(flash.listPublishedReleases).mockResolvedValue([
        { ...FINAL, supports: ['v9.9 (A)'] },
      ]);
      renderPage();
      expect(screen.getByText('Supported: radios on V9.99.')).toBeInTheDocument();
      expect(await screen.findByText('Summary of 1.0.0.')).toBeInTheDocument();
      expect(screen.getByText('For the Baofeng DM-32UV on stock v9.9 (A)')).toBeInTheDocument();
    });

    it('says when the list cannot be downloaded, and retries', async () => {
      vi.mocked(flash.listPublishedReleases)
        .mockResolvedValueOnce([FINAL])
        .mockImplementationOnce(async () => {
          throw new FirmwareError('patch-unreadable', 'The list is unavailable.');
        });
      renderPage();
      expect(await screen.findByText('The list is unavailable.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('Summary of 1.0.0.')).toBeInTheDocument();
    });
  });

  it('takes both files of a release with one file per flash layout, without naming the layouts', async () => {
    const layouts = { layouts: ['L1', 'L2'], fromBuildName: () => undefined };
    vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([
      { ...DM32, stock: { ...DM32.stock, releaseLayouts: layouts } },
    ]);
    vi.mocked(flash.loadChosenPatch).mockResolvedValue({
      ...UNREVIEWED,
      layout: 'L1',
      otherLayouts: [{ ...UNREVIEWED, layout: 'L2' }],
    });
    await toFirmwareStep();
    expect(
      screen.getByText(
        /Pick the file for your radio's firmware\. Each radio firmware has its own release file/,
      ),
    ).toBeInTheDocument();
    const input = document.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement;
    expect(input.multiple).toBe(true);
    fireEvent.change(input, {
      target: {
        files: [new File(['{}'], 'fw-L1.patch.json'), new File(['{}'], 'fw-L2.patch.json')],
      },
    });
    await waitFor(() => expect(flash.loadChosenPatch).toHaveBeenCalled());
    // The flash layout is an internal detail (#1670): named only with developer mode on.
    expect(screen.queryByText(/Flash layouts/)).toBeNull();
    const choice = vi.mocked(flash.loadChosenPatch).mock.calls[0]![1];
    expect(choice.kind === 'user-patch' && choice.file.name).toBe('fw-L1.patch.json');
    expect(choice.kind === 'user-patch' && choice.otherFiles?.map((f) => f.name)).toEqual([
      'fw-L2.patch.json',
    ]);
  });

  it('names the layouts of the patch files with developer mode on', async () => {
    setDeveloperMode(true);
    try {
      const layouts = { layouts: ['L1', 'L2'], fromBuildName: () => undefined };
      vi.mocked(envGate.listOfferedFirmwareUpdaters).mockReturnValue([
        { ...DM32, stock: { ...DM32.stock, releaseLayouts: layouts } },
      ]);
      vi.mocked(flash.loadChosenPatch).mockResolvedValue({
        ...UNREVIEWED,
        layout: 'L1',
        otherLayouts: [{ ...UNREVIEWED, layout: 'L2' }],
      });
      await toFirmwareStep();
      const input = document.querySelector(
        'input[type="file"][accept=".json"]',
      ) as HTMLInputElement;
      fireEvent.change(input, { target: { files: [new File(['{}'], 'fw-L1.patch.json')] } });
      expect(await screen.findByText('Flash layouts: L1, L2.')).toBeInTheDocument();
    } finally {
      localStorage.removeItem(DEVELOPER_MODE_KEY);
    }
  });

  it('takes one patch file for a radio without layouts', async () => {
    await toFirmwareStep();
    const input = document.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement;
    expect(input.multiple).toBe(false);
    dropPatch();
    await waitFor(() => expect(flash.loadChosenPatch).toHaveBeenCalled());
    const choice = vi.mocked(flash.loadChosenPatch).mock.calls[0]![1];
    expect(choice.kind === 'user-patch' && choice.otherFiles).toBeUndefined();
  });

  it('says which radios a release is for, where the summary names its stock versions', async () => {
    vi.mocked(flash.listPublishedReleases).mockResolvedValue([
      { ...FINAL, supports: ['v9.9 (A)', 'v8.8 (B)'] },
    ]);
    await toFirmwareStep();
    expect(
      screen.getByText('For the Baofeng DM-32UV on stock v9.9 (A) or v8.8 (B)'),
    ).toBeInTheDocument();
  });

  it('adds no such line to a release without stock versions', async () => {
    await toFirmwareStep();
    expect(screen.queryByText(/^For the Baofeng DM-32UV on stock/)).toBeNull();
  });

  it('lists finals, and adds release candidates on request', async () => {
    await toFirmwareStep();
    expect(
      screen.getByRole('radio', { name: /MM9PDY modded firmware 1\.0\.0/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/1\.1\.0-rc\.1/)).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Stock firmware/ })).toBeChecked();
    fireEvent.click(screen.getByText('Show release candidates'));
    const rc = await screen.findByRole('radio', { name: /MM9PDY modded firmware 1\.1\.0-rc\.1/ });
    expect(rc.closest('label')).toHaveTextContent('Pre-release');
  });

  it('says when the release list cannot be downloaded, and retries', async () => {
    vi.mocked(flash.listPublishedReleases)
      .mockResolvedValueOnce([FINAL])
      .mockImplementationOnce(async () => {
        throw new FirmwareError('patch-unreadable', 'The list is unavailable.');
      });
    renderPage();
    fireEvent.click(screen.getByRole('radio', { name: /Baofeng DM-32UV/ }));
    cont();
    expect(await screen.findByText(/The list is unavailable\. Stock firmware/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Stock firmware/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('radio', { name: /MM9PDY modded firmware 1\.0\.0/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/The list is unavailable/)).not.toBeInTheDocument();
  });

  it('expands the release notes', async () => {
    await toFirmwareStep();
    const details = screen.getAllByText('Release notes')[0]!.closest('details')!;
    details.open = true;
    fireEvent(details, new Event('toggle'));
    expect(await screen.findByText('Notes for 1.0.0')).toBeInTheDocument();
    expect(screen.getByText("What's in it").tagName).toBe('STRONG');
  });

  it('selects a published release and shows its verify hint when done', async () => {
    const image = {
      ...IMAGE,
      provenance: 'published',
      releaseTag: '1.0.0',
      title: 'MM9PDY modded firmware 1.0.0',
      versionStamp: '1.0.0',
      verifyHint: FINAL.release!.verifyHint,
    } as unknown as PreparedFirmwareImage;
    vi.mocked(flash.verifyStockFiles).mockResolvedValue({
      descriptor: DM32.stock,
      package: { radioId: 'baofeng-dm32uv', files: {} },
      sha256: { bin: 'ab'.repeat(32) },
      via: 'zip',
      zipMismatchNoted: false,
    });
    vi.mocked(flash.prepareFlash).mockResolvedValue(image);
    vi.mocked(flash.grantFirmwarePort).mockResolvedValue({} as radioIo.SerialPortLike);
    vi.mocked(flash.runFirmwareFlash).mockResolvedValue({
      ok: true,
      radioId: 'baofeng-dm32uv',
      image,
      ident: { radioId: 'baofeng-dm32uv', model: 'M', raw: new Uint8Array(0) },
      result: { framesSent: 1, dataFrames: 1, elapsedMs: 1, end: 'eot-sent' },
      startedAt: 'now',
    });
    await toFirmwareStep();
    fireEvent.click(screen.getByRole('radio', { name: /MM9PDY modded firmware 1\.0\.0/ }));
    await screen.findByRole('radio', { name: /MM9PDY modded firmware 1\.0\.0/, checked: true });
    cont();
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['x'], 'stock.zip')] },
    });
    await screen.findByText(/verified/);
    cont();
    expect(
      await screen.findByText(/MM9PDY modded firmware 1\.0\.0 \(published\)/),
    ).toBeInTheDocument();
    expect(screen.getByText('Version stamp: 1.0.0')).toBeInTheDocument();
    const [, , , last] = vi.mocked(flash.prepareFlash).mock.calls[0]!;
    expect(last?.release?.tag).toBe('1.0.0');
    cont();
    expect(
      screen.getByText(/You are flashing the MM9PDY modded firmware 1\.0\.0 to the/),
    ).toBeInTheDocument();
    for (const c of screen.getAllByRole('checkbox')) fireEvent.click(c);
    cont();
    cont();
    expect(
      screen.getByText(/Flashing the MM9PDY modded firmware 1\.0\.0 to the/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect and flash' }));
    expect(await screen.findByText(/Release 1\.0\.0 verify hint/)).toBeInTheDocument();
    expect(
      screen.getByText(/The MM9PDY modded firmware 1\.0\.0 is on the radio\./),
    ).toBeInTheDocument();
  });

  it('treats a dropped file identical to a published release as that release', async () => {
    vi.mocked(flash.loadChosenPatch).mockImplementation(async (_radioId, choice) =>
      choice.kind === 'user-patch' ? loadedFor(FINAL.release!) : loadedFor(FINAL.release!),
    );
    await toFirmwareStep();
    dropPatch();
    expect(
      await screen.findByText('This is the MM9PDY modded firmware 1.0.0 (published).'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/not one of the firmware project's published releases/),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /MM9PDY modded firmware 1\.0\.0/ })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Continue' })).not.toBeDisabled();
  });

  it('needs "I understand" before continuing with an unreviewed patch', async () => {
    await toFirmwareStep();
    dropPatch();
    expect(
      await screen.findByText(/not one of the firmware project's published releases/),
    ).toBeInTheDocument();
    expect(screen.getByText('MM9PDY modded firmware 7.7.7')).toBeInTheDocument();
    const continueButton = screen.getByRole('button', { name: 'Continue' });
    expect(continueButton).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I understand' }));
    expect(continueButton).not.toBeDisabled();
  });

  it("shows a wrong-radio patch's error", async () => {
    vi.mocked(flash.loadChosenPatch).mockRejectedValue(
      new FirmwareError('patch-wrong-radio', 'This patch is for the AnyTone AT-D890UV.'),
    );
    await toFirmwareStep();
    dropPatch();
    expect(await screen.findByText('This patch is for the AnyTone AT-D890UV.')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Stock firmware/ })).toBeChecked();
  });
});
