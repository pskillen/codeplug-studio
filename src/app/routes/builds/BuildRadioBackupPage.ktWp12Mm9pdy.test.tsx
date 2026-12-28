/** Restore and Allow transmitting for a KT-WP12 MM9PDY, from the page to the pretend radio and back. */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import { createRadioSession } from '@integrations/radio-io/kit/session.ts';
import {
  FakeMm9pdyRadio,
  type FakeRadioOptions,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/__fixtures__/fakeMm9pdyRadio.ts';
import { backupZip } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/__fixtures__/savedFile.ts';
import {
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
  onRadio,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/__fixtures__/syntheticImage.ts';
import { COMMAND } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/commands.ts';
import { KT_WP12_MM9PDY_DESCRIPTOR as DESCRIPTOR } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/descriptor.ts';
import { KtWp12Mm9pdyProtocol } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/protocol.ts';
import { DesignSystemV2Provider } from '../../components/v2/index.ts';
import { openRadioBackupZip } from '../../services/radioBackupRead.ts';
import { resetBackupsThisSession } from '../../state/radioSessionBackups.ts';
import { BuildLayoutProvider } from './BuildLayoutContext.tsx';
import BuildRadioBackupPage from './BuildRadioBackupPage.tsx';

const cable = vi.hoisted(() => ({ connect: null as null | (() => Promise<unknown>) }));
const downloads = vi.hoisted(() => [] as { bytes: Uint8Array; name: string }[]);
vi.mock('@integrations/download/browserDownload.ts', async (original) => ({
  ...(await original<object>()),
  downloadZip: (bytes: Uint8Array, name: string) => {
    downloads.push({ bytes, name });
    return Promise.resolve({ status: 'saved' });
  },
}));
vi.mock('../../services/radioIoSession.ts', async (original) => ({
  ...(await original<object>()),
  isRadioSerialSupported: () => true,
  openRadioSessionForEgress: () => cable.connect!(),
}));
vi.mock('../../hooks/useUnsavedNavigationGuard.ts', () => ({
  useUnsavedNavigationGuard: () => ({ modalOpen: false, stay: vi.fn(), leave: vi.fn() }),
}));

const ours = (check: 'good' | 'none' | 'differs' = 'none') => buildMm9pdyImage({ check });
const stockData = () => onRadio(buildForeignImage(), ours());
// Whole restores, page by page and drawn on screen: slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const sent = (pipe: FakeMm9pdyRadio, type: number) => pipe.frames.filter((f) => f.type === type);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  downloads.length = 0;
  resetBackupsThisSession();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function plugIn(image: Uint8Array, opts?: FakeRadioOptions): FakeMm9pdyRadio {
  const pipe = new FakeMm9pdyRadio(image, { ...opts });
  cable.connect = async () => {
    pipe.closed = false;
    const radio = new KtWp12Mm9pdyProtocol();
    await radio.connect(pipe);
    return { session: createRadioSession({ descriptor: DESCRIPTOR, pipe, radio }) };
  };
  return pipe;
}

function renderPage() {
  const { build, egress, egressPaths } = newRadioBuildForProfile(
    'project-1',
    'radio-io-kt-wp12-mm9pdy',
  );
  const value = {
    build,
    buildId: build.id,
    egressPaths,
    activeEgress: egress,
    setActiveEgressId: vi.fn(),
    reloadEgressPaths: vi.fn(async () => {}),
  };
  render(
    <MemoryRouter initialEntries={[`/builds/${build.id}/backup`]}>
      <Routes>
        <Route
          path="/builds/:id/backup"
          element={
            <BuildLayoutProvider value={value}>
              <DesignSystemV2Provider>
                <BuildRadioBackupPage />
              </DesignSystemV2Provider>
            </BuildLayoutProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (el: HTMLElement) =>
  act(async () => {
    fireEvent.click(el);
    await vi.advanceTimersByTimeAsync(1);
  });
/** Let the radio work until `found` finds something. */
async function until<T>(found: () => T | null): Promise<T> {
  for (let i = 0; i < 4_000; i++) {
    const it = found();
    if (it) return it;
    await act(() => vi.advanceTimersByTimeAsync(50));
  }
  throw new Error(`It never came. ${screen.queryByRole('dialog')?.textContent}`);
}
const text = (what: RegExp) => until(() => screen.queryByText(what));

async function choose(zip: Uint8Array, name = 'saved.zip') {
  const input = screen.getByLabelText('Backup file of this radio');
  const file = new File([new Uint8Array(zip)], name);
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
    await vi.advanceTimersByTimeAsync(1);
  });
}
async function toReview(file: Uint8Array) {
  renderPage();
  await choose(backupZip(file));
  await click(button('Restore this backup'));
  await until(() => screen.queryByRole('button', { name: 'Restore to this radio' }));
}
async function agree() {
  await click(button('Save backup now'));
  const [saved, replace] = within(screen.getByRole('dialog')).getAllByRole('checkbox') as [
    HTMLElement,
    HTMLElement,
  ];
  await click(saved);
  await click(replace);
}

describe('Restore on the page of a KT-WP12 MM9PDY', () => {
  it('saves what the radio holds, asks, and says what the restored memory means', async () => {
    const pipe = plugIn(ours());
    await toReview(stockData());
    expect(screen.getByText(/The radio now holds a complete MM9PDY codeplug/)).toBeInTheDocument();
    expect(screen.queryByText(/reads the radio only once/)).toBeNull();
    expect(button('Restore to this radio')).toBeDisabled();
    await agree();
    const { image } = openRadioBackupZip(downloads[0]!.bytes);
    expect(image.get(0, image.size)).toEqual(ours());
    expect(sent(pipe, COMMAND.RESTORE)).toEqual([]);
    await click(button('Restore to this radio'));
    await text(/The radio asks “Restore a backup\?”/);
    await text(/The backup is back on the radio/);
    expect(screen.getByTestId('egress-step-label')).toHaveTextContent('4 of 4 · Done');
    expect(screen.getByText(/belongs to the firmware the radio ran/)).toBeInTheDocument();
    expect(screen.getAllByText(/Calibration check: Not known/)).not.toHaveLength(0);
    expect(pipe.image).toEqual(stockData());
  });

  it.each([0, 1])('needs both answers: only answer %i isn’t enough', async (only) => {
    plugIn(ours());
    await toReview(stockData());
    await click(button('Save backup now'));
    await click(screen.getAllByRole('checkbox')[only]!);
    expect(button('Restore to this radio')).toBeDisabled();
  });

  const ONLY_RECEIVES = /will only receive until you write a codeplug/;
  const READ_ONCE = /reads the radio only once.*misread a channel/;
  const [OWN, STOCK] = ['QYT KT-WP12 MM9PDY', 'QYT KT-WP12'];
  it.each<[string, string, () => Uint8Array, RegExp | null]>([
    ['stock data', OWN, stockData, /isn’t an MM9PDY codeplug/],
    ['stock data', STOCK, stockData, /isn’t an MM9PDY codeplug/],
    ['a blank memory', OWN, () => onRadio(buildBlankImage(), ours()), /holds a blank/],
    [
      'a half loaded memory',
      OWN,
      () => buildMm9pdyImage({ check: 'none', header: { complete: false } }),
      /a load that never finished/,
    ],
    [
      'another version',
      OWN,
      () => buildMm9pdyImage({ check: 'none', header: { major: 2 } }),
      /this firmware doesn’t use/,
    ],
    ['a good codeplug', OWN, ours, null],
    ['a good codeplug', STOCK, ours, null],
  ])('Review of %s, saved as %s, says what follows from it', async (_, modelId, inFile, why) => {
    plugIn(ours());
    renderPage();
    await choose(backupZip(inFile(), { modelId }));
    await click(button('Restore this backup'));
    await until(() => screen.queryByRole('button', { name: 'Restore to this radio' }));
    expect(button('Restore to this radio')).toBeDisabled();
    expect(screen.queryAllByText(READ_ONCE)).toHaveLength(modelId === STOCK ? 1 : 0);
    expect(screen.queryAllByText(ONLY_RECEIVES)).toHaveLength(why ? 1 : 0);
    if (why) expect(screen.getByText(why)).toHaveTextContent(/refuses to transmit until/);
    else expect(screen.queryByText(/refuses to transmit until/)).toBeNull();
  });

  it('no longer shows the calibration check it saw before a restore that was cut off', async () => {
    const pipe = plugIn(ours());
    renderPage();
    await click(button('Backup radio'));
    await text(/Clone image is saved on this build/);
    await click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    await until(() => screen.queryByTestId('kt-wp12-mm9pdy-calibration-check'));
    await choose(backupZip(stockData()));
    await click(button('Restore this backup'));
    await until(() => screen.queryByRole('button', { name: 'Restore to this radio' }));
    await agree();
    await click(button('Restore to this radio'));
    await until(() =>
      new Set(sent(pipe, COMMAND.RESTORE).map((f) => f.payload.join())).size > 20 ? true : null,
    );
    await click(button('Cancel'));
    await text(/^Restore cancelled.*restore the same backup again/);
    expect(screen.queryByTestId('kt-wp12-mm9pdy-calibration-check')).toBeNull();
  });

  it('refuses another radio’s backup before Review, with no way to go on', async () => {
    const pipe = plugIn(ours());
    renderPage();
    await choose(backupZip(buildForeignImage()));
    await click(button('Restore this backup'));
    await until(() => screen.queryByTestId('kt-wp12-mm9pdy-job-error'));
    expect(screen.queryByRole('button', { name: 'Restore to this radio' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(sent(pipe, COMMAND.RESTORE)).toEqual([]);
  });

  it('says that nothing changed after a no at the radio', async () => {
    const pipe = plugIn(ours(), { person: 'no' });
    await toReview(stockData());
    await agree();
    await click(button('Restore to this radio'));
    await text(/Nothing was restored: the radio’s memory is as it was/);
    expect(screen.getByText('Memory unchanged')).toBeInTheDocument();
    expect(pipe.image).toEqual(ours());
  });

  it('can be cancelled while the radio asks, and started again', async () => {
    const pipe = plugIn(ours(), { person: 'nobody' });
    await toReview(stockData());
    await agree();
    await click(button('Restore to this radio'));
    await text(/Answer on the radio/);
    await click(button('Cancel'));
    await text(/Restore cancelled\. Nothing was restored/);
    expect(pipe.image).toEqual(ours());
    await click(button('Start again'));
    await until(() => screen.queryByRole('button', { name: 'Restore to this radio' }));
    expect(screen.getAllByRole('checkbox')[1]).not.toBeChecked();
  });

  it('cancelled on the way says what state the radio is in, and restores from the start', async () => {
    const pipe = plugIn(ours());
    await toReview(stockData());
    await agree();
    await click(button('Restore to this radio'));
    await until(() =>
      new Set(sent(pipe, COMMAND.RESTORE).map((f) => f.payload.join())).size > 20 ? true : null,
    );
    await click(button('Cancel'));
    await text(/^Restore cancelled.*restore the same backup again/);
    expect(screen.getByText('The restore isn’t finished')).toBeInTheDocument();
    expect(pipe.image).not.toEqual(stockData());
    const connect = cable.connect;
    cable.connect = async () => {
      throw new Error('No answer. Nothing was sent.');
    };
    await click(button('Reconnect and try again'));
    await text(/^No answer\. This try sent nothing, but .* part of the earlier restore/);
    expect(screen.queryByText('Nothing was restored')).toBeNull();
    cable.connect = connect;
    await click(button('Reconnect and try again'));
    await until(() => screen.queryByRole('button', { name: 'Restore to this radio' }));
    expect(screen.getByText(/may still hold part of the earlier restore/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing has been sent yet/)).toBeNull();
    await agree();
    await click(button('Restore to this radio'));
    await text(/The backup is back on the radio/);
    expect(pipe.image).toEqual(stockData());
  });
});

describe('Allow transmitting on the page of a KT-WP12 MM9PDY', () => {
  const allow = async (file: Uint8Array) => {
    renderPage();
    await choose(backupZip(file));
    await click(button('Allow transmitting'));
  };

  it('asks at the radio and shows what the radio says then', async () => {
    const pipe = plugIn(ours());
    await allow(stockData());
    await text(/The radio asks “Allow transmit\?”/);
    await text(/asks for about half a minute.*nothing has changed and you can start again/);
    await text(/It was agreed at the radio, and the radio says its check is good/);
    await text(/If a VFO says “Set frequency”, type a frequency or pick a channel/);
    expect(screen.getByTestId('egress-step-label')).toHaveTextContent('3 of 3 · Done');
    expect(sent(pipe, COMMAND.RESTORE)).toEqual([]);
    await click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(screen.getByTestId('kt-wp12-mm9pdy-calibration-check')).toHaveTextContent(
      /Good: transmitting is allowed.*own band limits, and answers “Out of range” outside them/,
    );
  });

  it('says so when it was allowed already', async () => {
    const pipe = plugIn(ours('good'));
    await allow(stockData());
    await text(/was good already/);
    expect(sent(pipe, COMMAND.SEAL)).toEqual([]);
  });

  it('says that nothing changed after a no', async () => {
    plugIn(ours(), { person: 'no' });
    await allow(stockData());
    await text(/the radio still won’t transmit/);
    expect(screen.getByText('Nothing changed')).toBeInTheDocument();
  });

  it('a changed calibration is refused, and no new backup is suggested', async () => {
    const pipe = plugIn(ours(), { calibrationCrc: 0x12345678 });
    await allow(stockData());
    const panel = await until(() => screen.queryByTestId('kt-wp12-mm9pdy-job-error'));
    expect(panel).toHaveTextContent(/calibration has changed since/);
    expect(panel).not.toHaveTextContent(/new backup/i);
    expect(sent(pipe, COMMAND.SEAL)).toHaveLength(1);
  });

  it('starts nothing over a cable that isn’t chosen', async () => {
    cable.connect = () => Promise.reject(new DOMException('No port selected', 'NotFoundError'));
    await allow(stockData());
    await text(/No port chosen, so nothing happened\./);
  });
});

describe('The page of a KT-WP12 MM9PDY', () => {
  it('takes no file that isn’t a whole backup', async () => {
    renderPage();
    expect(button('Allow transmitting')).toBeDisabled();
    await choose(backupZip(ours()));
    expect(button('Allow transmitting')).toBeEnabled();
    await choose(backupZip(ours()).slice(0, 400));
    expect(screen.getByRole('alert', { name: '' })).toBeInTheDocument();
    expect(button('Allow transmitting')).toBeDisabled();
    expect(button('Restore this backup')).toBeDisabled();
  });

  it('shows how the check stands after a backup, and points to its own restore', async () => {
    plugIn(ours('differs'));
    renderPage();
    expect(screen.queryByTestId('kt-wp12-mm9pdy-calibration-check')).toBeNull();
    expect(screen.getByText(/on a real radio yet/)).toBeInTheDocument();
    await click(button('Backup radio'));
    const note = await until(() => screen.queryByTestId('kt-wp12-mm9pdy-calibration-check'));
    expect(note).toHaveTextContent('Differs: the radio won’t transmit');
    await text(/This radio has its own restore/);
  });

  it('has neither job where the radio type is hidden, and doesn’t point to them', async () => {
    vi.stubGlobal('__BUILD_ENV__', 'prod');
    plugIn(ours('none'));
    renderPage();
    expect(button('Backup radio')).toBeInTheDocument();
    expect(screen.queryByText('Use a saved backup')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Allow transmitting' })).toBeNull();
    await click(button('Backup radio'));
    const note = await until(() => screen.queryByTestId('kt-wp12-mm9pdy-calibration-check'));
    expect(note).toHaveTextContent('Not done: the radio won’t transmit');
    expect(document.body).not.toHaveTextContent(/Allow transmitting|own restore/);
  });
});
