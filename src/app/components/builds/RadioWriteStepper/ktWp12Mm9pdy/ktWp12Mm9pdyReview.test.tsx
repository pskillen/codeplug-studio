/** The whole Write, from Connect to Done, against the pretend radio: what Review says and when it lets go. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EgressPath } from '@core/models/egressPath.ts';
import { createRadioSession } from '@integrations/radio-io/kit/session.ts';
import {
  FakeMm9pdyRadio,
  settle,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/__fixtures__/fakeMm9pdyRadio.ts';
import {
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/__fixtures__/syntheticImage.ts';
import { KT_WP12_MM9PDY_DESCRIPTOR as DESCRIPTOR } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/descriptor.ts';
import { KtWp12Mm9pdyProtocol } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/protocol.ts';
import { openRadioBackupZip } from '../../../../services/radioBackupRead.ts';
import { uploadPreparedRadioWrite } from '../../../../services/radioIoSession.ts';
import { radioWriteExtrasFor } from '../../../../services/egress/radioSettingsParts.ts';
import { reviewPauseReasons, reviewSectionsFor, type ReviewContext } from '../reviewSections.tsx';
import { KtWp12Mm9pdyLoadGate } from './ktWp12Mm9pdyLoadGate.ts';
import './registerKtWp12Mm9pdyReview.tsx';

const downloads = vi.hoisted(() => [] as { bytes: Uint8Array; name: string }[]);
vi.mock('@integrations/download/browserDownload.ts', async (original) => ({
  ...(await original<object>()),
  downloadZip: (bytes: Uint8Array, name: string) => downloads.push({ bytes, name }),
}));

const PROFILE = 'radio-io-kt-wp12-mm9pdy';
const egress = { id: 'e1', profileId: PROFILE, formatId: 'radio-io' } as EgressPath;

beforeEach(() => {
  vi.useFakeTimers();
  downloads.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

/** Open the write as the stepper does, stop at Review, and show its sections. */
async function atReview(image: Uint8Array) {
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
    organisation: {},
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
const click = (el: HTMLElement) => act(() => fireEvent.click(el));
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
    expect(screen.getByText(/won’t transmit after this write/)).toBeInTheDocument();
    expect(screen.getByText(/receives with its defaults and refuses/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(gate.canWrite()).toBe(true);
    click(saveButton());
    expect(downloads).toHaveLength(1);
    expect(await finish()).toBeNull();
    expect(begins(pipe)).toEqual([0]);
  });

  it.each([
    ['blank', buildBlankImage, /memory is blank/],
    ['another firmware’s', buildForeignImage, /doesn’t hold an MM9PDY codeplug/],
    ['of another version', () => buildMm9pdyImage({ header: { major: 2 } }), /another version/],
  ])('over a memory that is %s wants the backup and both answers', async (_, make, says) => {
    const { pipe, gate, finish } = await atReview(make());
    const changes = vi.fn();
    gate.subscribe(changes);
    expect(screen.getByText(says)).toBeInTheDocument();
    expect(screen.getByText(/can’t put the old data back yet\. Save/)).toBeInTheDocument();
    const [saved, replace] = screen.getAllByRole('checkbox') as [HTMLElement, HTMLElement];
    expect(saved).toBeDisabled();
    click(replace);
    expect(gate.canWrite()).toBe(false);

    click(saveButton());
    expect(gate.canWrite()).toBe(false);
    const { image } = openRadioBackupZip(downloads[0]!.bytes);
    expect(image.get(0, image.size)).toEqual(make());
    click(screen.getByRole('checkbox', { name: `I’ve saved ${downloads[0]!.name}` }));
    expect(gate.canWrite()).toBe(true);
    expect(changes).toHaveBeenCalledTimes(3);

    // Another file: the first answer was about the last one.
    click(saveButton());
    expect(gate.canWrite()).toBe(false);
    click(saved);
    expect(await finish()).toBeNull();
    expect(begins(pipe)).toEqual([1]);
  });

  it('can’t be got round: a write pressed too early is refused where it is sent', async () => {
    const { pipe, finish } = await atReview(buildForeignImage());
    expect(await finish()).toMatchObject({ code: 'interlock', sent: 'nothing-sent' });
    expect(begins(pipe)).toEqual([]);
  });

  it('is no gate for another radio', () => {
    expect(KtWp12Mm9pdyLoadGate.for({ radio: {} } as never)).toBeNull();
  });
});
