import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useReducer, type Dispatch } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LoadedFirmwarePatch } from '@core/firmware/releases/types.ts';
import { radioReportFrame } from '@core/radios/baofeng/uv-5r-mini/__fixtures__/radioReportFrame.ts';
import type { PreparedFirmwareImage } from '@core/services/firmware/prepareFirmwareImage.ts';
import {
  getFirmwareUpdater,
  RadioConfirmRequiredError,
  RadioInterlockError,
} from '@integrations/radio-io';

import { DEVELOPER_MODE_KEY, setDeveloperMode } from '@integrations/preferences/developerMode.ts';

import { DesignSystemV2Provider } from '../../../components/v2/index.ts';
import * as flash from '../../../services/firmwareFlash.ts';
import type { VerifiedStockFirmware } from '../../../services/firmwareFlash.ts';
import {
  canAdvance,
  firmwareWizardReducer,
  INITIAL_FIRMWARE_WIZARD_STATE,
  type FirmwareWizardAction,
  type FirmwareWizardState,
} from '../firmwareWizardState.ts';
import { radioCheckSetup } from '../radioCheck.ts';
import PrepareStep from './PrepareStep.tsx';
import RadioCheckStep, {
  RADIO_CHECK_PASSED,
  RADIO_CHECK_PASSED_RELEASE,
} from './RadioCheckStep.tsx';

vi.mock('../../../services/firmwareFlash.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof flash>();
  return {
    noFileForRadioMessage: actual.noFileForRadioMessage,
    releaseHasFileForLayout: actual.releaseHasFileForLayout,
    prepareFlash: vi.fn(),
    grantFirmwareRadioReportPort: vi.fn(),
    readFirmwareRadioReport: vi.fn(),
    listPublishedReleases: vi.fn(async () => []),
  };
});

const MINI = getFirmwareUpdater('baofeng-uv5rmini')!;
const STOCK = { via: 'files' } as unknown as VerifiedStockFirmware;
const LOADED = { provenance: 'published' } as unknown as LoadedFirmwarePatch;
/** The interlock's own words for a crossed pick. */
const OTHER_LAYOUT = "This file isn't for this radio's firmware; nothing was sent.";
const NO_REPORT =
  'Studio found no MM9PDY radio report: the radio runs stock firmware, or an MM9PDY build from before the report.';

/**
 * A decoded radio report (format 2), built like the firmware project's made-up example: `NRF` / `V0.27` / `V1.7`, or
 * `NRFB` / `V0.04` / `V1.7` with `v004`. `rf0` is made up too: never a real radio's value.
 */
function reportBlock(o: {
  vm?: readonly [number, number];
  bank0?: number;
  v004?: boolean;
  format?: number;
  name?: string;
  suffix?: string;
  version?: string;
  hardware?: string;
}): Uint8Array {
  const { v004, ...rest } = o;
  return radioReportFrame({ ...(v004 ? { suffix: 'NRFB', version: 'V0.04' } : {}), ...rest });
}
const L1: readonly [number, number] = [0x95000, 0x68000];
const STOCK_FLASH = new Uint8Array(64).fill(0xff);

let latest: FirmwareWizardState;
let dispatchLatest: Dispatch<FirmwareWizardAction>;

/**
 * The "Your radio" step, then Prepare once the test moves on (`toPrepare`): the answer is given on the check step and
 * Prepare builds the image from it, as in the wizard.
 */
function Harness({
  updater,
  loaded = LOADED,
  start = {},
}: {
  updater: typeof MINI;
  loaded?: LoadedFirmwarePatch;
  start?: Partial<FirmwareWizardState>;
}) {
  const [state, dispatch] = useReducer(firmwareWizardReducer, {
    ...INITIAL_FIRMWARE_WIZARD_STATE,
    step: 'check',
    radioId: updater.radioId,
    radioCheck: radioCheckSetup(updater),
    choice: { kind: 'user-patch', file: { name: 'p.json', bytes: new Uint8Array(0) } },
    loadedPatch: loaded,
    stock: STOCK,
    ...start,
  } satisfies FirmwareWizardState);
  // Mirror the state during render, not in an effect: an effect runs after the DOM shows the new state, so tests
  // reading `latest` straight after a findBy… saw the previous state and failed under CI load.
  /* eslint-disable react-hooks/globals -- test harness: exposes the reducer state to the test body */
  latest = state;
  dispatchLatest = dispatch;
  /* eslint-enable react-hooks/globals */
  return (
    <DesignSystemV2Provider>
      {state.step === 'prepare' ? (
        <PrepareStep state={state} dispatch={dispatch} updater={updater} />
      ) : (
        <RadioCheckStep state={state} dispatch={dispatch} updater={updater} />
      )}
    </DesignSystemV2Provider>
  );
}

/** Move on to Prepare: allowed only once the check passes, as Continue is. */
function toPrepare() {
  expect(canAdvance(latest)).toBe(true);
  // Stock is supplied after the radio is identified, as in the wizard.
  act(() => {
    dispatchLatest({ type: 'stockVerified', stock: STOCK });
    dispatchLatest({ type: 'goTo', step: 'prepare' });
  });
  expect(latest.step).toBe('prepare');
}

/** Back to the check step, as Prepare's "Check your radio again" does. */
function backToCheck() {
  act(() => dispatchLatest({ type: 'goTo', step: 'check' }));
  expect(latest.step).toBe('check');
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

/** Enter the three stock Radio Info answers. */
const radioInfo = (hardware: string, suffix = 'NRF') => {
  type('Suffix', suffix);
  type('Radio Info: Hardware', hardware);
  type('Radio Info: Firmware', suffix === 'NRFB' ? 'V0.04' : 'V0.27');
};

/** Click Read the radio with the read answering `bytes`, or failing with `failure`. */
async function readRadio(answer: Uint8Array | { failure: string }) {
  vi.mocked(flash.readFirmwareRadioReport).mockResolvedValueOnce(
    answer instanceof Uint8Array
      ? { ok: true, bytes: answer }
      : { ok: false, code: 'timeout', message: answer.failure },
  );
  const calls = vi.mocked(flash.readFirmwareRadioReport).mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: /^Read the radio/ }));
  await waitFor(() =>
    expect(vi.mocked(flash.readFirmwareRadioReport).mock.calls.length).toBe(calls + 1),
  );
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Read the radio/ })).toBeEnabled(),
  );
}

it('ignores a report that finishes after the radio check is left', async () => {
  let finish!: (value: { ok: true; bytes: Uint8Array }) => void;
  vi.mocked(flash.grantFirmwareRadioReportPort).mockResolvedValueOnce({} as never);
  vi.mocked(flash.readFirmwareRadioReport).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = render(<Harness updater={MINI} />);
  fireEvent.click(screen.getByRole('button', { name: /^Read the radio/ }));
  await waitFor(() => expect(finish).toBeDefined());
  view.unmount();
  const next = render(<Harness updater={MINI} />);
  await act(async () => finish({ ok: true, bytes: reportBlock({ v004: true, vm: L1 }) }));
  expect(latest.radioRead).toBeNull();
  act(() => dispatchLatest({ type: 'radioRead', status: { kind: 'none' } }));
  radioInfo('V1.7', 'NRFB');
  type('Radio Info: Firmware', 'V0.05');
  expect(latest.radioInfo.firmware).toBe('V0.05');
  next.unmount();
});

const lastPrepare = () => vi.mocked(flash.prepareFlash).mock.calls.at(-1)!;

/** An image of whatever layout it is asked for, on the radio's base where it has one. */
const anyLayout = async (
  _r: unknown,
  _s: unknown,
  _c: unknown,
  _l: unknown,
  radioLayout?: string,
  _b?: unknown,
  _rc?: unknown,
  radioReported?: boolean,
  radioCodeBase?: string,
) =>
  ({
    provenance: 'published',
    title: `${radioLayout} build`,
    sha256: {},
    radioLayout,
    ...(radioReported ? { radioReported: true } : {}),
    ...(radioCodeBase ? { baseName: radioCodeBase } : {}),
  }) as unknown as PreparedFirmwareImage;

// Developer mode lives in localStorage and outlasts a test that fails before its own cleanup, which
// leaked into the next case under load. Every case starts and ends with it off.
afterEach(() => setDeveloperMode(false));

/** Prepare resolves through several awaited steps; under a loaded full run the 1 s default is too tight. */
const SLOW = { timeout: 5000 };

beforeEach(() => {
  setDeveloperMode(false);
  vi.mocked(flash.prepareFlash).mockReset();
  vi.mocked(flash.readFirmwareRadioReport).mockReset();
  vi.mocked(flash.grantFirmwareRadioReportPort).mockReset();
  vi.mocked(flash.grantFirmwareRadioReportPort).mockResolvedValue(
    {} as Awaited<ReturnType<typeof flash.grantFirmwareRadioReportPort>>,
  );
  // An L2 file: the image interlock refuses any other layout, as `checkUv5rMiniImage` does for an L2 loader.
  vi.mocked(flash.prepareFlash).mockImplementation(async (_r, _s, _c, _l, radioLayout?: string) => {
    if (radioLayout !== 'L2') throw new RadioInterlockError(OTHER_LAYOUT);
    return {
      provenance: 'published',
      title: 'L2 build',
      sha256: {},
      radioLayout,
    } as unknown as PreparedFirmwareImage;
  });
});

describe('RadioCheckStep: a release with one file per flash layout and stock base', () => {
  /** A release file on today's base for its layout: L1 on nrfb-v0.04, L2 on nrf-v0.27. */
  const fileFor = (layout: string, base = layout === 'L1' ? 'nrfb-v0.04' : 'nrf-v0.27') =>
    ({
      provenance: 'published',
      layout,
      parsed: { description: { base } },
    }) as unknown as LoadedFirmwarePatch;

  /**
   * The radio is identified before Firmware (D133): a release chosen earlier (the wizard was gone back through) that has
   * no file for the radio as it now answers is dropped, never prepared, and Firmware offers the radio's own releases.
   */
  const expectDropped = () => {
    expect(latest.loadedPatch).toBeNull();
    expect(latest.choice).toBeNull();
    expect(flash.prepareFlash).not.toHaveBeenCalled();
    expect(latest.image).toBeNull();
    expect(screen.queryByText(/Not available in this release/)).toBeNull();
    expect(screen.getByText(RADIO_CHECK_PASSED)).toBeInTheDocument();
    expect(canAdvance(latest)).toBe(true);
  };

  it('1.0.0 on NRFB V0.04: the NRF-only release chosen earlier is dropped, and nothing is prepared', async () => {
    render(<Harness updater={MINI} loaded={fileFor('L2')} />);
    await readRadio(STOCK_FLASH);
    radioInfo('V1.7', 'NRFB');
    await waitFor(() => expect(latest.loadedPatch).toBeNull());
    expectDropped();
  });

  it('keeps a release chosen earlier for the identified stock base', async () => {
    vi.mocked(flash.prepareFlash).mockImplementation(anyLayout);
    const release = fileFor('L1');
    render(<Harness updater={MINI} loaded={release} />);
    await readRadio(STOCK_FLASH);
    radioInfo('V1.7', 'NRFB');
    expect(latest.loadedPatch).toBe(release);
    expect(screen.getByText(RADIO_CHECK_PASSED_RELEASE)).toBeInTheDocument();
    toPrepare();
    expect(await screen.findByText(/Ready to flash: L1 build/)).toBeInTheDocument();
    expect(lastPrepare()[8]).toBe('nrfb-v0.04');
  });

  it('never keeps the nearest build: an L2 file on another base is not this radio', async () => {
    render(<Harness updater={MINI} loaded={fileFor('L2', 'nrfb-v0.27')} />);
    await readRadio(STOCK_FLASH);
    radioInfo('V1.7', 'NRF');
    await waitFor(() => expect(latest.loadedPatch).toBeNull());
    expectDropped();
  });

  it('a report for a base the release has no file for drops it too', async () => {
    render(<Harness updater={MINI} loaded={fileFor('L2')} />);
    await readRadio(reportBlock({ vm: L1, v004: true, name: 'mm9pdy-L1-0.2.0' }));
    await waitFor(() => expect(latest.loadedPatch).toBeNull());
    expectDropped();
  });

  it('a report for a layout the release lacks on its base drops it, and names no layout, developer mode or not', async () => {
    for (const dev of [false, true]) {
      setDeveloperMode(dev);
      try {
        const { unmount } = render(<Harness updater={MINI} loaded={fileFor('L2')} />);
        await readRadio(reportBlock({ vm: L1, name: 'mm9pdy-L1-0.2.0' }));
        await waitFor(() => expect(latest.loadedPatch).toBeNull());
        expectDropped();
        expect(screen.queryByText(/Flash layout/)).toBeNull();
        unmount();
      } finally {
        localStorage.removeItem(DEVELOPER_MODE_KEY);
      }
    }
  });
});

describe('RadioCheckStep: reading the UV-5R Mini', () => {
  it('reads the radio first, and asks nothing and prepares nothing before it', () => {
    render(<Harness updater={MINI} />);
    expect(screen.getByRole('button', { name: 'Read the radio' })).toBeInTheDocument();
    expect(screen.getByText(/The read writes nothing/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Radio Info: Firmware')).toBeNull();
    expect(screen.queryByText(/Preparing/)).toBeNull();
    expect(flash.readFirmwareRadioReport).not.toHaveBeenCalled();
    expect(flash.prepareFlash).not.toHaveBeenCalled();
    expect(canAdvance(latest)).toBe(false);
  });

  it('a report for L2 asks no question and prepares the L2 file with the build name', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(reportBlock({}));
    expect(flash.readFirmwareRadioReport).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Radio Info: Firmware')).toBeNull();
    expect(screen.getByText('MM9PDY build: mm9pdy-L2-0.2.0-rc.1')).toBeInTheDocument();
    expect(screen.getByText('RF chip register 0: 0x1234')).toBeInTheDocument();
    toPrepare();
    expect(await screen.findByText(/Ready to flash: L2 build/)).toBeInTheDocument();
    expect(lastPrepare()[4]).toBe('L2');
    expect(lastPrepare()[5]).toBe('mm9pdy-L2-0.2.0-rc.1');
    expect(screen.getByText('Code base: nrf-v0.27')).toBeInTheDocument();
    expect(screen.queryByText(/Flash layout/)).toBeNull();
    expect(lastPrepare()[8]).toBe('nrf-v0.27');
    expect(canAdvance(latest)).toBe(true);
  });

  it('a report with an empty name is prepared as reported, with no build name', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(reportBlock({ name: '' }));
    toPrepare();
    expect(await screen.findByText(/Ready to flash: L2 build/)).toBeInTheDocument();
    expect(lastPrepare()[4]).toBe('L2');
    expect(lastPrepare()[5]).toBeUndefined();
    expect(lastPrepare()[7]).toBe(true);
  });

  it('a report for L1 on the v0.04 code base shows the flag as information only, and passes the code base on', async () => {
    vi.mocked(flash.prepareFlash).mockImplementation(anyLayout);
    render(<Harness updater={MINI} />);
    await readRadio(reportBlock({ vm: L1, v004: true, name: 'mm9pdy-L1-0.2.0' }));
    expect(screen.getByText('Code base: nrfb-v0.04')).toBeInTheDocument();
    // No file moves a radio between code bases: there is no one-way warning any more.
    expect(screen.queryByText(/for good|never to V0\.04/)).toBeNull();
    toPrepare();
    expect(await screen.findByText(/Ready to flash: L1 build/)).toBeInTheDocument();
    expect(lastPrepare()[4]).toBe('L1');
    expect(lastPrepare()[8]).toBe('nrfb-v0.04');
    expect(canAdvance(latest)).toBe(true);
  });

  it('a report for L1 on the v0.27 code base passes that code base on', async () => {
    vi.mocked(flash.prepareFlash).mockImplementation(anyLayout);
    render(<Harness updater={MINI} />);
    await readRadio(reportBlock({ vm: L1, name: 'mm9pdy-L1-0.2.0' }));
    toPrepare();
    expect(await screen.findByText(/Ready to flash: L1 build/)).toBeInTheDocument();
    expect(screen.getByText('Code base: nrf-v0.27')).toBeInTheDocument();
    expect(lastPrepare()[8]).toBe('nrf-v0.27');
  });

  it('a crossed pick from the report is refused before Connect', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(reportBlock({ vm: L1, name: 'mm9pdy-L1-0.2.0' }));
    toPrepare();
    expect(
      await screen.findByText(new RegExp(OTHER_LAYOUT.replace(/[.;]/g, '.'))),
    ).toBeInTheDocument();
    expect(lastPrepare()[4]).toBe('L1');
    expect(latest.image).toBeNull();
    expect(canAdvance(latest)).toBe(false);
  });

  it('shows a vm_bank0 mismatch and still decides on the VM pair', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(reportBlock({ bank0: 0x95000 }));
    expect(screen.getByText(/settings store starts at 0x95000/)).toBeInTheDocument();
    toPrepare();
    expect(await screen.findByText(/Ready to flash: L2 build/)).toBeInTheDocument();
  });

  it('refuses an unsupported VM pair and builds nothing', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(reportBlock({ vm: [0x96000, 0x66000] }));
    expect(
      screen.getByText("This radio reports firmware Studio doesn't support. Nothing was sent."),
    ).toBeInTheDocument();
    // What the radio reported is an internal detail (#1670): shown only with developer mode on.
    expect(screen.queryByText(/VM entry/)).toBeNull();
    expect(screen.queryByText(/flash layout/i)).toBeNull();
    expect(screen.queryByLabelText('Radio Info: Firmware')).toBeNull();
    expect(flash.prepareFlash).not.toHaveBeenCalled();
    expect(canAdvance(latest)).toBe(false);
  });

  it('with developer mode on, also shows what the radio reported for an unsupported VM pair', async () => {
    setDeveloperMode(true);
    try {
      render(<Harness updater={MINI} />);
      await readRadio(reportBlock({ vm: [0x96000, 0x66000] }));
      expect(
        screen.getByText('VM entry at 0x96000, 0x66000 bytes: no flash layout Studio knows.'),
      ).toBeInTheDocument();
      expect(flash.prepareFlash).not.toHaveBeenCalled();
      expect(canAdvance(latest)).toBe(false);
    } finally {
      localStorage.removeItem(DEVELOPER_MODE_KEY);
    }
  });

  it('refuses an unknown report format by name, format 1 included, and builds nothing', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(reportBlock({ format: 1 }));
    expect(screen.getByText(/answers in report format 1,/)).toBeInTheDocument();
    expect(flash.prepareFlash).not.toHaveBeenCalled();
  });

  it('a report whose strings name no stock base, or an unproven Hardware, is refused before anything is prepared', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(reportBlock({ suffix: 'NRFB' }));
    expect(
      screen.getByText(
        'There is no MM9PDY build for this radio (NRFB V0.27) yet; nothing was sent.',
      ),
    ).toBeInTheDocument();
    await readRadio(reportBlock({ hardware: 'V1.8 ' }));
    expect(
      screen.getByText(
        "Studio hasn't been proven on this radio's Hardware version; nothing was sent.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Radio Info: Firmware')).toBeNull();
    expect(flash.prepareFlash).not.toHaveBeenCalled();
    expect(canAdvance(latest)).toBe(false);
  });

  it('a same-build report asks for the explicit confirm', async () => {
    const WARNING =
      'This radio already runs mm9pdy-L2-0.2.0-rc.1. Writing it again rewrites the same firmware; use this to repair a radio. The usual power-cut risk applies.';
    vi.mocked(flash.prepareFlash).mockImplementation(
      async (_r, _s, _c, _l, radioLayout, radioBuild, reinstallConfirmed) => {
        if (radioBuild === 'mm9pdy-L2-0.2.0-rc.1' && !reinstallConfirmed) {
          throw new RadioConfirmRequiredError(WARNING);
        }
        return {
          provenance: 'published',
          title: 'L2 build',
          sha256: {},
          radioLayout,
        } as unknown as PreparedFirmwareImage;
      },
    );
    render(<Harness updater={MINI} />);
    await readRadio(reportBlock({}));
    toPrepare();
    expect(await screen.findByText(WARNING)).toBeInTheDocument();
    expect(canAdvance(latest)).toBe(false);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Write it again anyway' }));
    expect(await screen.findByText(/Ready to flash: L2 build/)).toBeInTheDocument();
    // The step reports its state in an effect after the render that shows the text.
    await waitFor(() => expect(canAdvance(latest)).toBe(true));
  });

  it('reading again drops the prepared image and the confirm', async () => {
    vi.mocked(flash.prepareFlash).mockImplementation(
      async (_r, _s, _c, _l, radioLayout, radioBuild, reinstallConfirmed) => {
        if (radioBuild !== undefined && !reinstallConfirmed) {
          throw new RadioConfirmRequiredError('This radio already runs it.');
        }
        return anyLayout(_r, _s, _c, _l, radioLayout);
      },
    );
    render(<Harness updater={MINI} />);
    await readRadio(reportBlock({}));
    toPrepare();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Write it again anyway' }));
    await screen.findByText(/Ready to flash: L2 build/);
    // The step reports its state in an effect after the render that shows the text.
    await waitFor(() => {
      expect(latest.reinstallConfirmed).toBe(true);
      expect(latest.image).not.toBeNull();
    });
    backToCheck();
    await readRadio(STOCK_FLASH);
    await waitFor(() => {
      expect(latest.image).toBeNull();
      expect(latest.reinstallConfirmed).toBe(false);
    });
    expect(screen.getByText(NO_REPORT)).toBeInTheDocument();
    expect(screen.getByLabelText('Radio Info: Firmware')).toBeInTheDocument();
    expect(screen.getByLabelText('Suffix')).toBeInTheDocument();
  });
});

describe('RadioCheckStep: the UV-5R Mini Radio Info question, with no report', () => {
  it('shows the Mini compatibility table before the read, and marks no row yet', async () => {
    render(<Harness updater={MINI} />);
    expect(
      screen.getByRole('heading', { name: 'Is your Baofeng UV-5R Mini supported?' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/MENU → Radio Info/)).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(4);
    expect(flash.readFirmwareRadioReport).not.toHaveBeenCalled();
    expect(screen.queryByRole('row', { current: true })).toBeNull();
    await waitFor(() => expect(screen.getAllByText('Not yet')).toHaveLength(3));
  });

  it('marks the row for the radio in hand once its Radio Info lines are answered', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(STOCK_FLASH);
    radioInfo('V1.7', 'NRF');
    const marked = screen.getByRole('row', { current: true });
    expect(marked).toHaveTextContent('NRF');
    expect(marked).toHaveTextContent('V0.27');
    expect(marked).toHaveTextContent('Your radio');
  });

  it('a stock radio is asked all three identity values', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(STOCK_FLASH);
    expect(screen.getByText(NO_REPORT)).toBeInTheDocument();
    expect(screen.getByLabelText('Radio Info: Firmware')).toBeInTheDocument();
    expect(screen.getByLabelText('Suffix')).toBeInTheDocument();
    expect(screen.getByLabelText('Radio Info: Hardware')).toBeInTheDocument();
    expect(screen.queryByLabelText(/MM9PDY build/)).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText(/hardware layout/i)).toBeNull();
    expect(screen.getByText('Answer each line to go on.')).toBeInTheDocument();
    expect(flash.prepareFlash).not.toHaveBeenCalled();
    expect(canAdvance(latest)).toBe(false);
  });

  it('an NRF stock radio selects its L2 file, prepared with no build name', async () => {
    vi.mocked(flash.prepareFlash).mockImplementation(anyLayout);
    render(<Harness updater={MINI} />);
    await readRadio(STOCK_FLASH);
    radioInfo('V1.7');
    toPrepare();
    expect(
      await screen.findByText(/Ready to flash: L2 build/, undefined, SLOW),
    ).toBeInTheDocument();
    expect(lastPrepare()[4]).toBe('L2');
    expect(lastPrepare()[8]).toBe('nrf-v0.27');
    expect(lastPrepare()[5]).toBeUndefined();
    expect(lastPrepare()[7]).toBe(false);
    // The flash layout is an internal detail (#1670): shown only with developer mode on.
    expect(screen.queryByText(/Flash layout/)).toBeNull();
    expect(canAdvance(latest)).toBe(true);
  });

  it('with developer mode on, shows the flash layout and nothing else changes', async () => {
    setDeveloperMode(true);
    try {
      vi.mocked(flash.prepareFlash).mockImplementation(anyLayout);
      render(<Harness updater={MINI} />);
      await readRadio(STOCK_FLASH);
      radioInfo('V1.7');
      toPrepare();
      expect(
        await screen.findByText(/Ready to flash: L2 build/, undefined, SLOW),
      ).toBeInTheDocument();
      expect(screen.getByText('Flash layout: L2')).toBeInTheDocument();
      expect(lastPrepare()[4]).toBe('L2');
      expect(canAdvance(latest)).toBe(true);
    } finally {
      localStorage.removeItem(DEVELOPER_MODE_KEY);
    }
  });

  it('with developer mode on and a radio report, shows the flash layout once', async () => {
    setDeveloperMode(true);
    try {
      vi.mocked(flash.prepareFlash).mockImplementation(anyLayout);
      render(<Harness updater={MINI} />);
      await readRadio(reportBlock({}));
      toPrepare();
      expect(
        await screen.findByText(/Ready to flash: L2 build/, undefined, SLOW),
      ).toBeInTheDocument();
      expect(screen.getAllByText('Flash layout: L2')).toHaveLength(1);
      expect(lastPrepare()[4]).toBe('L2');
      expect(canAdvance(latest)).toBe(true);
    } finally {
      localStorage.removeItem(DEVELOPER_MODE_KEY);
    }
  });

  it('stock NRFB V0.04 is L1 on nrfb-v0.04; an L2 file is refused before Connect', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(STOCK_FLASH);
    radioInfo('V1.7', 'NRFB');
    toPrepare();
    expect(
      await screen.findByText(new RegExp(OTHER_LAYOUT.replace(/[.;]/g, '.'))),
    ).toBeInTheDocument();
    expect(lastPrepare()[4]).toBe('L1');
    expect(lastPrepare()[8]).toBe('nrfb-v0.04');
    expect(latest.image).toBeNull();
    expect(canAdvance(latest)).toBe(false);
    expect(screen.queryByRole('button', { name: 'Connect and flash' })).toBeNull();
  });

  it('asks with dropdowns of the supported values, under the warning about a wrong pick', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(STOCK_FLASH);
    const options = (label: string) =>
      [...(screen.getByLabelText(label) as HTMLSelectElement).options]
        .filter((o) => !o.disabled)
        .map((o) => o.value);
    expect(options('Radio Info: Firmware')).toEqual(['V0.27', 'V0.04', 'V0.05', 'Other']);
    expect(options('Suffix')).toEqual(['NRF', 'NRFB', 'Other']);
    expect(options('Radio Info: Hardware')).toEqual(['V1.7', 'Other']);
    expect(screen.getAllByText('From Radio Info (MENU → Radio Info).')).toHaveLength(1);
    expect(
      screen.getByText(/hold 8 while switching it on.*film the screen with your phone/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Pick the suffix, Firmware and Hardware lines the radio shows. Unsupported combinations stop the update.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/FM presets|volume/)).toBeNull();
  });

  it('resolves NRF V0.27 to its own base', async () => {
    vi.mocked(flash.prepareFlash).mockImplementation(anyLayout);
    render(<Harness updater={MINI} />);
    await readRadio(STOCK_FLASH);
    radioInfo('V1.7', 'NRF');
    toPrepare();
    expect(
      await screen.findByText(/Ready to flash: L2 build/, undefined, SLOW),
    ).toBeInTheDocument();
    expect(lastPrepare()[4]).toBe('L2');
    expect(lastPrepare()[8]).toBe('nrf-v0.27');
    expect(screen.queryByText(/no MM9PDY build/)).toBeNull();
  });

  it('v0.04 and v0.05 crossed choices are rejected before Prepare in both directions', async () => {
    for (const [firmware, crossedBase] of [
      ['V0.04', 'nrfb-v0.05'],
      ['V0.05', 'nrfb-v0.04'],
    ] as const) {
      for (const kind of ['user-patch', 'back-to-stock'] as const) {
        const loaded = {
          provenance: 'unreviewed',
          parsed: { description: { base: crossedBase } },
        } as unknown as LoadedFirmwarePatch;
        const view = render(<Harness updater={MINI} start={{ choice: null, loadedPatch: null }} />);
        await readRadio(STOCK_FLASH);
        radioInfo('V1.7', 'NRFB');
        type('Radio Info: Firmware', firmware);
        act(() => dispatchLatest({ type: 'next' }));
        expect(latest.step).toBe('firmware');
        act(() =>
          dispatchLatest({
            type: 'chooseFirmware',
            choice: { kind, file: { name: 'crossed.json', bytes: new Uint8Array() } },
            loadedPatch: loaded,
          }),
        );
        act(() => dispatchLatest({ type: 'setRiskAccepted', value: true }));
        expect(canAdvance(latest)).toBe(false);
        act(() => dispatchLatest({ type: 'next' }));
        expect(latest.step).toBe('firmware');
        expect(flash.prepareFlash).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: 'Connect and flash' })).toBeNull();
        view.unmount();
      }
    }
  });

  it('refuses suffix Other as not supported', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(STOCK_FLASH);
    radioInfo('V1.7', 'Other');
    expect(
      screen.getByText("Studio doesn't support this radio's suffix; nothing was sent."),
    ).toBeInTheDocument();
    expect(flash.prepareFlash).not.toHaveBeenCalled();
  });

  it('waits for the Firmware line before identifying a stock radio', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(STOCK_FLASH);
    type('Suffix', 'NRFB');
    type('Radio Info: Hardware', 'V1.7');
    expect(canAdvance(latest)).toBe(false);
    type('Radio Info: Firmware', 'V0.05');
    expect(canAdvance(latest)).toBe(true);
  });

  it('refuses Hardware Other, without building anything', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(STOCK_FLASH);
    radioInfo('Other');
    expect(
      screen.getByText(
        "Studio hasn't been proven on this radio's Hardware version; nothing was sent.",
      ),
    ).toBeInTheDocument();
    expect(flash.prepareFlash).not.toHaveBeenCalled();
    expect(canAdvance(latest)).toBe(false);
  });

  it('a failed read says why and falls back to the question', async () => {
    vi.mocked(flash.prepareFlash).mockImplementation(anyLayout);
    render(<Harness updater={MINI} />);
    await readRadio({ failure: 'The radio did not answer.' });
    expect(
      screen.getByText(/Studio couldn't read the radio: The radio did not answer\./),
    ).toBeInTheDocument();
    radioInfo('V1.7');
    toPrepare();
    expect(
      await screen.findByText(/Ready to flash: L2 build/, undefined, SLOW),
    ).toBeInTheDocument();
  });

  it('drops the confirm when the Radio Info answers change', async () => {
    vi.mocked(flash.prepareFlash).mockImplementation(
      async (_r, _s, _c, _l, radioLayout, _b, reinstallConfirmed) => {
        if (!reinstallConfirmed) throw new RadioConfirmRequiredError('This radio may run it.');
        return {
          provenance: 'published',
          title: 'L2 build',
          sha256: {},
          radioLayout,
        } as unknown as PreparedFirmwareImage;
      },
    );
    render(<Harness updater={MINI} />);
    await readRadio(STOCK_FLASH);
    radioInfo('V1.7');
    toPrepare();
    await screen.findByText('This radio may run it.');
    expect(
      screen.getByText('Nothing is sent to the radio unless you confirm.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Write it again anyway' }));
    await screen.findByText(/Ready to flash/);
    backToCheck();
    type('Suffix', 'NRFB');
    await waitFor(() => expect(latest.reinstallConfirmed).toBe(false));
    expect(latest.image).toBeNull();
  });
});

describe('RadioCheckStep: saying the check passed', () => {
  it('says so once the radio is supported and the chosen release has a file for it', async () => {
    render(<Harness updater={MINI} />);
    expect(screen.queryByText(RADIO_CHECK_PASSED_RELEASE)).toBeNull();
    await readRadio(reportBlock({}));
    expect(screen.getByText(RADIO_CHECK_PASSED_RELEASE)).toBeInTheDocument();
    expect(canAdvance(latest)).toBe(true);
    expect(flash.prepareFlash).not.toHaveBeenCalled();
  });

  it('with no release chosen, says only that the radio is supported', async () => {
    render(<Harness updater={MINI} start={{ choice: { kind: 'stock' }, loadedPatch: null }} />);
    await readRadio(STOCK_FLASH);
    radioInfo('V1.7', 'NRFB');
    expect(screen.getByText(RADIO_CHECK_PASSED)).toBeInTheDocument();
    expect(canAdvance(latest)).toBe(true);
  });

  it('says nothing of the kind for a refused radio', async () => {
    render(<Harness updater={MINI} />);
    await readRadio(STOCK_FLASH);
    radioInfo('V1.7', 'Other');
    expect(screen.queryByText(RADIO_CHECK_PASSED_RELEASE)).toBeNull();
    expect(screen.queryByText(RADIO_CHECK_PASSED)).toBeNull();
  });
});
