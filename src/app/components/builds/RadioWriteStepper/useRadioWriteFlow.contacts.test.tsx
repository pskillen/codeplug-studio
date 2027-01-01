/**
 * What the Write dialog tells the user about the radio's contacts before anything is sent, with the
 * real services and radios that keep what they are sent.
 */
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibrarySlice } from '@core/services/assemble.ts';
import type { RadioSession } from '@integrations/radio-io/types.ts';
import DesignSystemV2Provider from '../../v2/DesignSystemV2Provider.tsx';
import { radios } from '../../../services/__fixtures__/openFirmwareRadios.ts';
import {
  contactAddress,
  contactRecord,
} from '../../../services/__fixtures__/openFirmwareTables.ts';
import {
  buildFor,
  descriptorFor,
  LIB_A,
  LIB_B,
  snapshot,
  type Lib,
} from '../../../services/__fixtures__/singlePartWrite.ts';
import { radioHoldingA } from '../../../services/__fixtures__/statefulD890.ts';
import { resolveWriteShellOptions } from '../../../services/egress/writeShellOptions.ts';
import { DoneBody } from './steps/DoneStep.tsx';
import { ReviewBody, ReviewFooter } from './steps/ReviewStep.tsx';
import { WhatToWriteBody } from './steps/WhatToWriteStep.tsx';
import { demoStepperConfig } from './stepperDemo.ts';
import { useRadioWriteFlow } from './useRadioWriteFlow.tsx';

const held = vi.hoisted(() => ({
  library: null as unknown,
  open: null as null | (() => Promise<unknown>),
}));
vi.mock('../../../state/persistence.ts', () => ({
  persistence: {
    getRadioBuild: vi.fn(async () => ({})),
    listSatellites: vi.fn(async () => []),
    listDigitalIdDirectoryEntries: vi.fn(async () => []),
  },
}));
vi.mock('../../../lib/loadLibrarySlice.ts', () => ({
  loadLibrarySlice: vi.fn(async () => held.library),
}));
vi.mock('../../../services/radioIoSession.ts', async (importActual) => ({
  ...(await importActual<object>()),
  grantRadioSerialPortForEgress: vi.fn(async () => ({ transport: 'web', port: {} })),
  openRadioSessionForEgress: vi.fn(async () => ({ session: await held.open!() })),
}));

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

const CODEPLUG = { codeplug: true, contacts: false, settings: false, keps: false };
const CONTACTS = { codeplug: false, contacts: true, settings: false, keps: false };

function dialog(
  profileId: string,
  lib: Lib,
  parts: typeof CODEPLUG,
  open: () => Promise<RadioSession>,
) {
  const { build, egress, library } = buildFor(profileId, lib);
  held.library = library satisfies LibrarySlice;
  held.open = open;
  const descriptor = descriptorFor(profileId);
  const { result } = renderHook(() =>
    useRadioWriteFlow({ build, egress, descriptor, activeProjectId: 'p1' }),
  );
  act(() => result.current.open(parts));
  const config = {
    ...demoStepperConfig({ radioLabel: 'Test radio' }),
    options: resolveWriteShellOptions(egress, descriptor),
  };
  /** The text of a step, as the user sees it now. */
  const text = (step: 'what' | 'review' | 'done') => {
    const props = { config, view: result.current.view, actions: result.current.actions };
    const { container, unmount } = render(
      <MemoryRouter>
        <DesignSystemV2Provider>
          {step === 'what' ? <WhatToWriteBody {...props} /> : null}
          {step === 'done' ? <DoneBody {...props} /> : null}
          {step === 'review' ? (
            <>
              <ReviewBody {...props} />
              <ReviewFooter {...props} />
            </>
          ) : null}
        </DesignSystemV2Provider>
      </MemoryRouter>,
    );
    const shown = container.textContent ?? '';
    const write = screen.queryByRole('button', { name: /^Write/ });
    const disabled = write?.hasAttribute('disabled') ?? null;
    unmount();
    return { shown, disabled };
  };
  const until = (...steps: string[]) =>
    waitFor(
      () => {
        const { step, errorOutcome, notice } = result.current.view;
        expect(errorOutcome ?? notice).toBeNull();
        expect(steps).toContain(step);
      },
      { timeout: 30_000 },
    );
  const finish = async () => {
    await until('restartCheck', 'done');
    if (result.current.view.step === 'restartCheck')
      await act(async () => result.current.actions.onSkipCheck());
    await until('done');
  };
  return { result, text, until, finish };
}

const MERGE_NOTE =
  'Contacts are added and updated. Contacts already on the radio are not removed. Channels, zones and talk groups stay as they are on the radio.';

describe.each(radios)('$profileId', ({ profileId, holding }) => {
  /** Fill the free slots, leaving the last `free` of the table. */
  const fill = (poke: (at: number, bytes: number[]) => void, free: number) => {
    for (let slot = 7; slot <= 1024 - free; slot += 1)
      poke(contactAddress(slot), contactRecord(`OWN ${slot}`, 1_000_000 + slot));
  };

  it('codeplug alone on a full table: Review stops, Cancel sends nothing, Write sends', async () => {
    const radio = await holding(LIB_A);
    fill(radio.poke, 0);
    const lib: Lib = {
      ...LIB_B,
      tgs: Array.from({ length: 9 }, (_, i) => [`TG-B${i + 1}`, 7001 + i]),
    };
    const before = snapshot(radio.memory());
    const { result, text, until, finish } = dialog(profileId, lib, CODEPLUG, radio.open);
    await act(async () => result.current.actions.onConnectAndRead());
    await until('review');
    const warning =
      /\d+ of the radio's own contacts will be removed: its contact list has no room for them beside this codeplug's talk groups\. Cancel to keep them\./;
    expect(text('review').shown).toMatch(warning);
    expect(snapshot(radio.memory())).toEqual(before);

    await act(async () => result.current.actions.onCancelReview());
    await waitFor(() => expect(result.current.view.open).toBe(false));
    expect(snapshot(radio.memory())).toEqual(before);

    act(() => result.current.open(CODEPLUG));
    await act(async () => result.current.actions.onConnectAndRead());
    await until('review');
    const count = /(\d+) of the radio's own/.exec(text('review').shown)![1];
    await act(async () => result.current.actions.onWrite());
    await finish();
    expect(text('done').shown).toContain(
      `${count} of the radio's own contacts were removed to make room.`,
    );
    expect(snapshot(radio.memory())).not.toEqual(before);
  }, 60_000);

  it('library contacts that do not fit: Review stops before anything is sent', async () => {
    const radio = await holding(LIB_A);
    fill(radio.poke, 1);
    const before = snapshot(radio.memory());
    const { result, text, until, finish } = dialog(profileId, LIB_B, CONTACTS, radio.open);
    expect(text('what').shown).toContain(MERGE_NOTE);
    await act(async () => result.current.actions.onConnectAndRead());
    await until('review');
    const { shown } = text('review');
    expect(shown).toContain(
      "2 contacts won't fit: the radio's contact list is full. They will be left out.",
    );
    expect(shown).toContain(
      '1 contact will be added and 0 updated. Contacts already on the radio are not removed.',
    );
    expect(snapshot(radio.memory())).toEqual(before);
    await act(async () => result.current.actions.onWrite());
    await finish();
    const done = text('done').shown;
    expect(done).toContain('Contacts written: 1 added, 0 updated.');
    expect(done).toContain('2 contacts did not fit and were left out.');
  }, 60_000);

  it('every contact already there: nothing to write, and Write is off', async () => {
    const radio = await holding(LIB_A);
    const { result, text, until } = dialog(profileId, LIB_A, CONTACTS, radio.open);
    await act(async () => result.current.actions.onConnectAndRead());
    await until('review');
    const { shown, disabled } = text('review');
    expect(shown).toContain('Every contact is already on the radio. Nothing to write.');
    expect(shown).not.toContain('to write, or Cancel');
    expect(disabled).toBe(true);
    expect(radio.sent()).toEqual([]);
  }, 60_000);

  it('codeplug alone with room: step 1 says what the radio keeps', async () => {
    const radio = await holding(LIB_A);
    const { text } = dialog(profileId, LIB_B, CODEPLUG, radio.open);
    const { shown } = text('what');
    expect(shown).toContain(
      'The radio keeps its own contacts, with the names they have on the radio.',
    );
    expect(shown).toContain(
      "Talk groups already on the radio keep their place, so the radio's list may be in a different order than your library.",
    );
  });
});

describe.each(['radio-io-at-d890uv', 'radio-io-at-d890uv-mm9pdy'])('%s', (profileId) => {
  const DIRECTORY =
    "The ID directory on the radio stays as it is. For an ID in both, the radio shows the directory's name.";

  it('library contacts alone: step 1 and Review say what stays', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const { result, text, until } = dialog(profileId, LIB_A, CONTACTS, open);
    const { shown } = text('what');
    expect(shown).toContain(MERGE_NOTE);
    expect(shown).toContain(DIRECTORY);
    await act(async () => result.current.actions.onConnectAndRead());
    await until('review');
    expect(text('review').shown).toContain('Nothing to write.');
    expect(pipe.written).toEqual([]);
  }, 60_000);

  it('added contacts reach the radio, and Done counts them', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const { result, text, until, finish } = dialog(profileId, LIB_B, CONTACTS, open);
    await act(async () => result.current.actions.onConnectAndRead());
    await until('review', 'restartCheck', 'done');
    if (result.current.view.step === 'review') {
      expect(pipe.written).toEqual([]);
      expect(text('review').shown).toContain(DIRECTORY);
      await act(async () => result.current.actions.onWrite());
    }
    await finish();
    expect(text('done').shown).toContain('Contacts written: 3 added, 0 updated.');
  }, 60_000);
});
