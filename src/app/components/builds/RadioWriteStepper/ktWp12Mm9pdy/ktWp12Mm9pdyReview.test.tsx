/** The whole Write, from Connect to Done, against the pretend radio: what Review says and when it lets go. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EgressPath } from '@core/models/egressPath.ts';
import { defaultRadioSettings, rangesText } from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import { memoryMapFromBytes } from '@integrations/radio-io/kit/memoryMap.ts';
import { createRadioSession } from '@integrations/radio-io/kit/session.ts';
import {
  FakeMm9pdyRadio,
  settle,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/__fixtures__/fakeMm9pdyRadio.ts';
import {
  FIXTURE_SETTINGS,
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
  sealBlock,
  storedSettings,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/__fixtures__/syntheticImage.ts';
import { OWN_BAND_LIMITS } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/calibrationCheck.ts';
import { encodeSettings } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/blocks.ts';
import { KT_WP12_MM9PDY_DESCRIPTOR as DESCRIPTOR } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/descriptor.ts';
import { ADDRESS } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/layout.ts';
import { KtWp12Mm9pdyProtocol } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/protocol.ts';
import { openRadioBackupZip } from '../../../../services/radioBackupRead.ts';
import { uploadPreparedRadioWrite } from '../../../../services/radioIoSession.ts';
import { radioWriteExtrasFor } from '../../../../services/egress/radioSettingsParts.ts';
import {
  clearKtWp12Mm9pdyRadioSettings,
  replaceSettings,
} from '../../../../state/ktWp12Mm9pdyRadioSettingsSession.ts';
import { reviewPauseReasons, reviewSectionsFor, type ReviewContext } from '../reviewSections.tsx';
import { KtWp12Mm9pdyLoadGate } from './ktWp12Mm9pdyLoadGate.ts';
import './registerKtWp12Mm9pdyReview.tsx';

type SaveOutcome = { status: 'saved' } | { status: 'failed'; fileName: string; message: string };
const downloads = vi.hoisted(() => [] as { bytes: Uint8Array; name: string }[]);
const save = vi.hoisted(() => ({ outcome: (() => null) as () => unknown }));
const pack = vi.hoisted(() => ({ change: null as ((image: Uint8Array) => Uint8Array) | null }));
vi.mock('@integrations/download/browserDownload.ts', async (original) => ({
  ...(await original<object>()),
  downloadZip: (bytes: Uint8Array, name: string) => {
    downloads.push({ bytes, name });
    return save.outcome();
  },
}));
vi.mock('../../../../services/radioBackupRead.ts', async (original) => {
  const real = await original<typeof import('../../../../services/radioBackupRead.ts')>();
  return {
    ...real,
    packLiveRadioBackup: (input: Parameters<typeof real.packLiveRadioBackup>[0]) => {
      if (!pack.change) return real.packLiveRadioBackup(input);
      const bytes = pack.change(input.image.get(0, input.image.size));
      return real.packLiveRadioBackup({ ...input, image: memoryMapFromBytes(bytes) });
    },
  };
});

const PROFILE = 'radio-io-kt-wp12-mm9pdy';
const egress = { id: 'e1', profileId: PROFILE, formatId: 'radio-io' } as EgressPath;

beforeEach(() => {
  vi.useFakeTimers();
  downloads.length = 0;
  save.outcome = () => Promise.resolve({ status: 'saved' } satisfies SaveOutcome);
  pack.change = null;
});
afterEach(() => {
  clearKtWp12Mm9pdyRadioSettings();
  vi.useRealTimers();
});

/** Open the write as the stepper does, stop at Review, and show its sections. */
async function atReview(image: Uint8Array, buildId = 'none') {
  const pipe = new FakeMm9pdyRadio(image);
  const radio = new KtWp12Mm9pdyProtocol();
  await settle(radio.connect(pipe));
  const session = createRadioSession({ descriptor: DESCRIPTOR, pipe, radio });
  let press!: () => void;
  const pressed = new Promise<void>((resolve) => (press = resolve));
  let gate!: KtWp12Mm9pdyLoadGate;
  let reasons: string[] = [];
  let atPause!: () => void;
  const paused = new Promise<void>((resolve) => (atPause = resolve));
  const write = uploadPreparedRadioWrite(session, egress, undefined, {
    channels: [],
    organisation: { ...radioWriteExtrasFor(PROFILE)!.organisation!(buildId) },
    beforeTransmit: async (tx) => {
      gate = radioWriteExtrasFor(PROFILE)!.createReviewGate!(session) as KtWp12Mm9pdyLoadGate;
      const ctx: ReviewContext = {
        identity: { ...tx.identity, ...gate.identity },
        parts: { codeplug: true, contacts: false, settings: false, keps: false },
        channelCount: tx.channelCount,
        contactsNote: null,
        kepsCount: null,
        estimateSeconds: null,
        identityOnly: tx.identityOnly,
        restartsAfterWrite: false,
        radioWarnings: tx.radioWarnings,
        gate,
      };
      reasons = reviewPauseReasons(DESCRIPTOR, ctx);
      render(<MantineProvider>{reviewSectionsFor(DESCRIPTOR, ctx)}</MantineProvider>);
      atPause();
      await pressed;
    },
  });
  const outcome = write.then(
    () => null,
    (err: unknown) => err,
  );
  await settle(paused);
  return { pipe, gate, reasons, finish: async () => (press(), settle(outcome)) };
}
const begins = (pipe: FakeMm9pdyRadio) =>
  pipe.frames.filter((f) => f.type === 0x11).map((f) => f.payload[0]);
const click = (el: HTMLElement) =>
  act(async () => {
    fireEvent.click(el);
    await Promise.resolve();
  });
const saveButton = () => screen.getByRole('button', { name: /Save (backup now|file again)/ });

describe('Review for a KT-WP12 MM9PDY load', () => {
  it.each([
    ['good', () => buildMm9pdyImage(), /complete MM9PDY codeplug/],
    ['half loaded', () => buildMm9pdyImage({ header: { complete: false } }), /never finished/],
  ])('over a memory that is %s offers a backup and doesn’t require it', async (_, make, says) => {
    const { pipe, gate, reasons, finish } = await atReview(make());
    expect(reasons).toContain('whole-load');
    expect(screen.getByText(says)).toBeInTheDocument();
    expect(screen.getByText('MM9PDY 0.1.0')).toBeInTheDocument();
    expect(screen.getByText(/tried this on a real radio/)).toBeInTheDocument();
    expect(screen.getByText(/^Calibration check: /)).toBeInTheDocument();
    expect(screen.getByText(/receives with its defaults and refuses/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(gate.canWrite()).toBe(true);
    await click(saveButton());
    expect(downloads).toHaveLength(1);
    expect(screen.getByText(`Saved as ${downloads[0]!.name}.`)).toBeInTheDocument();
    expect(await finish()).toBeNull();
    expect(begins(pipe)).toEqual([0]);
  });

  it.each([
    ['good', 'good', /Good: transmitting is allowed\. A write doesn’t change that\.$/],
    ['none', 'none', /won’t transmit after it either.*Use Allow transmitting/],
    ['differs', 'differs', /won’t transmit after it either: its calibration isn’t the one/],
  ] as const)('says how a check that is %s stands, before and after', async (_, check, says) => {
    const { gate, finish } = await atReview(buildMm9pdyImage({ check }));
    expect(screen.getByText(says)).toBeInTheDocument();
    expect(await finish()).toBeNull();
    expect(gate.doneNote()).toContain(gate.check.label);
  });

  it('doesn’t know the check over another memory, and says it when the load is in', async () => {
    const { gate, finish } = await atReview(buildForeignImage());
    expect(gate.check.state).toBe('no-codeplug');
    await click(saveButton());
    for (const box of screen.getAllByRole('checkbox')) await click(box);
    expect(await finish()).toBeNull();
    expect(gate.doneNote()).toMatch(/^Calibration check: (Not done|Differs)/);
  });

  it.each([
    [
      'blank',
      buildBlankImage,
      /memory is blank\. Studio doesn’t know whether the radio holds a calibration/,
    ],
    ['another firmware’s', buildForeignImage, /doesn’t hold an MM9PDY codeplug/],
    ['of another version', () => buildMm9pdyImage({ header: { major: 2 } }), /another version/],
  ])('over a memory that is %s wants the backup and both answers', async (_, make, says) => {
    const { pipe, gate, finish } = await atReview(make());
    const changes = vi.fn();
    gate.subscribe(changes);
    expect(screen.getByText(says)).toBeInTheDocument();
    expect(screen.getByText(/what Studio needs to put the old data back/)).toBeInTheDocument();
    const [saved, replace] = screen.getAllByRole('checkbox') as [HTMLElement, HTMLElement];
    expect(saved).toBeDisabled();
    await click(replace);
    expect(gate.canWrite()).toBe(false);

    await click(saveButton());
    expect(gate.canWrite()).toBe(false);
    const { image } = openRadioBackupZip(downloads[0]!.bytes);
    expect(image.get(0, image.size)).toEqual(make());
    await click(screen.getByRole('checkbox', { name: `I’ve saved ${downloads[0]!.name}` }));
    expect(gate.canWrite()).toBe(true);
    expect(changes).toHaveBeenCalledTimes(4);

    // Another file: the first answer was about the last one.
    await click(saveButton());
    expect(gate.canWrite()).toBe(false);
    await click(saved);
    expect(await finish()).toBeNull();
    expect(begins(pipe)).toEqual([1]);
  });

  const failed = (): Promise<SaveOutcome> =>
    Promise.resolve({ status: 'failed', fileName: 'x.zip', message: 'the device is full.' });
  it.each([
    ['failed', failed, /couldn’t save the backup: the device is full/],
    [
      'broke',
      () => Promise.reject(new Error('no storage.')),
      /couldn’t save the backup: no storage/,
    ],
    ['never ended', () => new Promise<never>(() => {}), /doesn’t count until that is done/],
  ])('a save that %s is no backup, required or not', async (_, outcome, says) => {
    save.outcome = outcome;
    const { pipe, gate, finish } = await atReview(buildForeignImage());
    const [saved, replace] = screen.getAllByRole('checkbox') as [HTMLElement, HTMLElement];
    await click(replace);
    await click(saveButton());
    expect(downloads).toHaveLength(1);
    expect(screen.getByText(says)).toBeInTheDocument();
    expect(saved).toBeDisabled();
    act(() => gate.setSaved(true));
    expect(gate.canWrite()).toBe(false);
    expect(await finish()).toMatchObject({ code: 'interlock', sent: 'nothing-sent' });
    expect(begins(pipe)).toEqual([]);

    cleanup();
    await atReview(buildMm9pdyImage());
    await click(saveButton());
    expect(screen.getByText(says)).toBeInTheDocument();
    expect(screen.queryByText(/^Saved as/)).toBeNull();
    expect(saveButton()).toHaveTextContent('Save backup now');
  });

  it('keeps an earlier file when saving again fails', async () => {
    const { gate } = await atReview(buildForeignImage());
    const [saved, replace] = screen.getAllByRole('checkbox') as [HTMLElement, HTMLElement];
    await click(saveButton());
    await click(saved);
    await click(replace);
    save.outcome = failed;
    await click(saveButton());
    expect(gate.canWrite()).toBe(true);
    expect(saved).toHaveAccessibleName(`I’ve saved ${downloads[0]!.name}`);
  });

  it('counts only the last save when it is pressed twice', async () => {
    const { gate } = await atReview(buildForeignImage());
    let end!: (outcome: SaveOutcome) => void;
    save.outcome = () => new Promise<SaveOutcome>((resolve) => (end = resolve));
    await click(saveButton());
    save.outcome = failed;
    await click(saveButton());
    await act(async () => end({ status: 'saved' }));
    expect(gate.getState()).toMatchObject({ fileName: null, saving: false });
  });

  it('judges the file by what it holds, not by what was packed into it', async () => {
    pack.change = (image) => {
      const other = image.slice();
      other[0x2000]! ^= 1;
      return other;
    };
    const { pipe, gate, finish } = await atReview(buildForeignImage());
    await click(saveButton());
    for (const box of screen.getAllByRole('checkbox')) await click(box);
    expect(gate.canWrite()).toBe(true);
    expect(await finish()).toMatchObject({
      code: 'interlock',
      message: expect.stringMatching(/saved file doesn’t hold/) as string,
    });
    expect(begins(pipe)).toEqual([]);
  });

  it('can’t be got round: a write pressed too early is refused where it is sent', async () => {
    const { pipe, finish } = await atReview(buildForeignImage());
    expect(await finish()).toMatchObject({ code: 'interlock', sent: 'nothing-sent' });
    expect(begins(pipe)).toEqual([]);
  });

  const settingsShown = () =>
    screen
      .queryAllByRole('listitem')
      .map((li) => li.textContent)
      .slice(0, 3);
  const sent = (pipe: FakeMm9pdyRadio) =>
    pipe.frames.filter((f) => f.type === 0x13).map((f) => f.payload);

  it('says the radio keeps its own settings when the build has none', async () => {
    await atReview(buildMm9pdyImage());
    expect(screen.getByText(/the radio keeps the ones it has\.$/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing in the radio’s settings changes/)).toBeInTheDocument();
    expect(settingsShown()).toEqual([]);
  });

  it('says what the radio doesn’t keep when it holds a value out of bounds', async () => {
    const image = buildMm9pdyImage();
    const block = storedSettings(FIXTURE_SETTINGS, 9);
    block[8] = 14;
    image.set(sealBlock(block), ADDRESS.SETTINGS_COPIES[1]);
    await atReview(image);
    expect(
      screen.getByText(/keeps the ones it has, apart from the changes below/),
    ).toBeInTheDocument();
    expect(settingsShown()).toEqual(['Light level: unknown value 14, which counts as 8 → 8']);
  });

  const settingsDamaged = (complete: boolean) => () => {
    const image = buildMm9pdyImage({ header: { complete } });
    for (const at of ADDRESS.SETTINGS_COPIES) image[at + 8]! ^= 0x55;
    return image;
  };
  it.each([
    ['is blank', buildBlankImage],
    ['has a good codeplug and damaged settings', settingsDamaged(true)],
    ['has half a load and damaged settings', settingsDamaged(false)],
  ])('warns that a radio that %s gets the defaults, and lists them', async (_, make) => {
    await atReview(make());
    const warning = screen.getByText('The radio gets the default settings').closest('[role=alert]');
    expect(warning).toHaveTextContent(/radio has none that are good, so it gets the defaults/);
    expect(warning).toHaveTextContent(
      `It may transmit on ${rangesText(defaultRadioSettings().transmitRanges)}. ${OWN_BAND_LIMITS}`,
    );
    expect(screen.queryByText(/^Transmit ranges: .*\.$/)).toBeNull();
    expect(screen.getAllByText(/gets the defaults/)).toHaveLength(1);
    expect(settingsShown()[0]).toBe('Transmit ranges: 144 to 146 MHz and 430 to 440 MHz');
    expect(screen.queryByText(/Wider than/)).toBeNull();
  });

  it('lists what the build’s settings change, ranges first, and sends them', async () => {
    const settings = {
      ...FIXTURE_SETTINGS,
      values: { ...FIXTURE_SETTINGS.values, backlight: 5 },
      transmitRanges: [{ lowHz: 144e6, highHz: 148e6 }],
    };
    replaceSettings('b1', settings);
    const { pipe, finish } = await atReview(buildMm9pdyImage(), 'b1');
    expect(screen.getByText(/sends the build’s settings/)).toBeInTheDocument();
    expect(settingsShown()).toEqual([
      'Transmit ranges: 144 to 146 MHz → 144 to 148 MHz',
      'Light level: 3 → 5',
    ]);
    expect(
      screen.getByText(`Transmit ranges: 144 to 148 MHz. ${OWN_BAND_LIMITS}`),
    ).toBeInTheDocument();
    expect(screen.getByText('Wider than Studio’s default ranges')).toBeInTheDocument();
    expect(await finish()).toBeNull();
    expect(sent(pipe)).toEqual([encodeSettings(settings).bytes]);
  });

  it('says a radio without a range will never transmit', async () => {
    replaceSettings('b2', { ...FIXTURE_SETTINGS, transmitRanges: [] });
    await atReview(buildMm9pdyImage(), 'b2');
    expect(screen.getByText('The radio will never transmit')).toBeInTheDocument();
  });

  it('is no gate for another radio', () => {
    expect(KtWp12Mm9pdyLoadGate.for({ radio: {} } as never)).toBeNull();
  });
});
