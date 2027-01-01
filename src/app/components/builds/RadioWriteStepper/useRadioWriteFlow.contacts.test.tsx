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
  LIB_NO_CONTACTS,
  LIB_NXDN_ONLY,
  snapshot,
  type Lib,
} from '../../../services/__fixtures__/singlePartWrite.ts';
import {
  contactList,
  orderTable,
  radioHoldingA,
  shownSlots,
} from '../../../services/__fixtures__/statefulD890.ts';
import { radioHoldingA as dm32HoldingA } from '../../../services/__fixtures__/statefulDm32.ts';
import { codeplugNotesForWrite } from '../../../services/radioIoSession.ts';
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
vi.mock('../../../state/persistence.ts', async () => {
  const { InMemoryProjectPersistence } = await import('@integrations/persistence/inMemory.ts');
  const persistence = new InMemoryProjectPersistence();
  await persistence.putDigitalIdDirectoryEntriesBatch([
    {
      projectId: 'p1',
      mode: 'dmr',
      digitalId: 3100001,
      name: 'Dir One',
      callsign: 'D1R',
      city: '',
      state: '',
      country: '',
    },
  ]);
  persistence.getRadioBuild = async () => ({}) as never;
  return { persistence };
});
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
const BOTH_PARTS = { ...CODEPLUG, contacts: true };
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
    codeplugContacts: codeplugNotesForWrite(build, egress, library)?.contacts,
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
    /** The box at the top of Review, above everything that scrolls. */
    const notice = screen.queryByTestId('review-not-written-alert')?.textContent ?? '';
    unmount();
    return { shown, notice, disabled };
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

/** Review must show `says` with nothing sent; Cancel then sends nothing, and only Write sends. */
async function stopsForReview(
  { result, text, until, finish }: ReturnType<typeof dialog>,
  parts: typeof CODEPLUG,
  sent: () => readonly number[],
  says: string,
  source: 'library' | 'both' = 'library',
) {
  const read = async () => {
    act(() => result.current.actions.onContactSourceChange(source));
    await act(async () => result.current.actions.onConnectAndRead());
    await until('review', 'restartCheck', 'done');
    expect(result.current.view.step).toBe('review');
    expect(text('review').shown).toContain(says);
    expect(text('review').disabled).toBe(false);
    expect(sent()).toEqual([]);
  };
  await read();
  await act(async () => result.current.actions.onCancelReview());
  await waitFor(() => expect(result.current.view.open).toBe(false));
  expect(sent()).toEqual([]);

  act(() => result.current.open(parts));
  await read();
  await act(async () => result.current.actions.onWrite());
  await finish();
  expect(sent().length).toBeGreaterThan(0);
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
      /\d+ of the radio's own contacts will be removed: its contact list has no room for them beside this codeplug's talk groups\./;
    expect(text('review').notice).toMatch(warning);
    expect(text('review').shown.match(/will be removed/g)).toHaveLength(1);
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
    const { shown, notice } = text('review');
    expect(notice).toContain(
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
    expect(shown).toContain('Every contact is already on the radio.');
    expect(shown).toContain('The radio already has everything this Write would send.');
    expect(shown).not.toContain('to write, or Cancel');
    expect(disabled).toBe(true);
    expect(radio.sent()).toEqual([]);
  }, 60_000);

  it('a full list and only new contacts: Review says that is why nothing can be sent', async () => {
    const radio = await holding(LIB_A);
    fill(radio.poke, 0);
    const { result, text, until } = dialog(profileId, LIB_B, CONTACTS, radio.open);
    await act(async () => result.current.actions.onConnectAndRead());
    await until('review');
    const { shown, notice, disabled } = text('review');
    expect(notice).toContain("3 contacts won't fit and will be left out.");
    expect(shown).not.toContain('No contact will be added or updated.');
    expect(notice).toContain(
      "There is nothing this Write can send: the radio's contact list is full. Press Cancel to close.",
    );
    expect(shown).not.toContain('already has everything');
    expect(disabled).toBe(true);
    expect(radio.sent()).toEqual([]);
  }, 60_000);

  it('only a contact with the number of another one is left: Review says why', async () => {
    const radio = await holding(LIB_A);
    const contacts: Lib['contacts'] = [...LIB_A.contacts, ['PRIV-A1 OLD', 5000001]];
    const { result, text, until } = dialog(profileId, { ...LIB_A, contacts }, CONTACTS, radio.open);
    await act(async () => result.current.actions.onConnectAndRead());
    await until('review');
    const { shown, notice, disabled } = text('review');
    expect(notice).toContain(
      '1 contact will be left out: another contact in your library has the same number.',
    );
    expect(notice).toContain('There is nothing this Write can send. Press Cancel to close.');
    expect(shown).not.toMatch(/already has everything|already on the radio/);
    expect(disabled).toBe(true);
    expect(radio.sent()).toEqual([]);
  }, 60_000);

  it.each(['library', 'both'] as const)(
    'library contacts that all fit (%s): Review stops with the counts',
    async (source) => {
      const radio = await holding(LIB_A);
      await stopsForReview(
        dialog(profileId, LIB_B, CONTACTS, radio.open),
        CONTACTS,
        radio.sent,
        '3 contacts will be added and 0 updated.',
        source,
      );
    },
    60_000,
  );

  it('codeplug alone, talk groups in another order: Review stops', async () => {
    const radio = await holding(LIB_A);
    const lib: Lib = { ...LIB_A, tgs: [...LIB_A.tgs].reverse(), calls: [...LIB_A.calls].reverse() };
    await stopsForReview(
      dialog(profileId, lib, CODEPLUG, radio.open),
      CODEPLUG,
      radio.sent,
      'Talk groups will be listed in a different order on the radio than in your library.',
    );
  }, 60_000);

  it('codeplug alone, a kept contact with another name in the library: Review stops', async () => {
    const radio = await holding(LIB_A);
    const contacts: Lib['contacts'] = [
      ['PRIV-A1 NEW', 5000001],
      ['PRIV-A2', 5000002],
    ];
    await stopsForReview(
      dialog(profileId, { ...LIB_A, baseHz: LIB_B.baseHz, contacts }, CODEPLUG, radio.open),
      CODEPLUG,
      radio.sent,
      'The radio keeps 2 contacts of its own, with the names they have on the radio. Your library has another name for 1 of them.',
    );
  }, 60_000);

  it('codeplug alone, kept contacts and nothing different: no stop', async () => {
    const radio = await holding(LIB_A);
    const lib = { ...LIB_A, baseHz: LIB_B.baseHz };
    const { result, until } = dialog(profileId, lib, CODEPLUG, radio.open);
    await act(async () => result.current.actions.onConnectAndRead());
    await until('review', 'restartCheck', 'done');
    expect(result.current.view.step).not.toBe('review');
    expect(radio.sent().length).toBeGreaterThan(0);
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

  it('the codeplug replaces the contact list: step 1 and Review say so', async () => {
    const REPLACED =
      "Replaces the radio's contact list with this build's talk groups and contacts.";
    const { open } = await radioHoldingA(profileId);
    const { result, text, until } = dialog(profileId, LIB_B, CODEPLUG, open);
    expect(text('what').shown).toContain(REPLACED);
    await act(async () => result.current.actions.onConnectAndRead());
    await until('review', 'restartCheck', 'done');
    expect(result.current.view.step).toBe('review');
    expect(text('review').shown).toContain(REPLACED);
  }, 60_000);

  it.each([
    ['no talk groups or contacts, codeplug alone', LIB_NO_CONTACTS, CODEPLUG],
    ['no talk groups or contacts, codeplug and contacts', LIB_NO_CONTACTS, BOTH_PARTS],
    ['only NXDN ones, codeplug alone', LIB_NXDN_ONLY, CODEPLUG],
    ['only NXDN ones, codeplug and contacts', LIB_NXDN_ONLY, BOTH_PARTS],
  ])(
    '%s: step 1 and Review say the list stays, and it does',
    async (_, lib, parts) => {
      const STAYS =
        "This build has no DMR talk groups or contacts, so the radio's contact list stays as it is.";
      const REPLACED = "Replaces the radio's contact list";
      const { pipe, open } = await radioHoldingA(profileId);
      pipe.erases = true;
      const list = () => [contactList(pipe), orderTable(pipe), shownSlots(pipe)];
      const before = list();
      expect(before[0]).toHaveLength(LIB_A.tgs.length + LIB_A.contacts.length);
      const { result, text, until, finish } = dialog(profileId, lib, parts, open);
      expect(text('what').shown).toContain(STAYS);
      expect(text('what').shown).not.toContain(REPLACED);
      await act(async () => result.current.actions.onConnectAndRead());
      await until('review', 'restartCheck', 'done');
      // A list that stays is no reason to stop. MM9PDY has another one here, and so has an NXDN
      // build: its talk groups and contacts are left out of the DMR list.
      const stops = profileId.endsWith('mm9pdy') || Boolean(lib.nxdn);
      expect(result.current.view.step === 'review').toBe(stops);
      if (stops) {
        expect(text('review').shown).toContain(STAYS);
        expect(text('review').shown).not.toContain(REPLACED);
        await act(async () => result.current.actions.onWrite());
      }
      await finish();
      expect(pipe.written.length).toBeGreaterThan(0);
      expect(list()).toEqual(before);
    },
    60_000,
  );

  it('library contacts alone: step 1 and Review say what stays', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const { result, text, until } = dialog(profileId, LIB_A, CONTACTS, open);
    const { shown } = text('what');
    expect(shown).toContain(MERGE_NOTE);
    expect(shown).toContain(DIRECTORY);
    await act(async () => result.current.actions.onConnectAndRead());
    await until('review');
    expect(text('review').shown).toContain('Every contact is already on the radio.');
    expect(pipe.written).toEqual([]);
  }, 60_000);

  it.each(['library', 'both'] as const)(
    'added contacts (%s): Review stops with the counts, and Done repeats them',
    async (source) => {
      const { pipe, open } = await radioHoldingA(profileId);
      const shown = dialog(profileId, LIB_B, CONTACTS, open);
      await stopsForReview(
        shown,
        CONTACTS,
        () => pipe.written,
        `3 contacts will be added and 0 updated. Contacts already on the radio are not removed. Channels, zones and talk groups stay as they are on the radio.${source === 'library' ? DIRECTORY : "The radio's ID directory will be replaced."}`,
        source,
      );
      expect(shown.text('done').shown).toContain('Contacts written: 3 added, 0 updated.');
    },
    60_000,
  );
});

describe.each(['radio-io-dm32uv', 'radio-io-dm32uv-mm9pdy'])('%s', (profileId) => {
  it('the address book alone: Review stops with the count', async () => {
    const { pipe, open } = await dm32HoldingA(profileId);
    await stopsForReview(
      dialog(profileId, LIB_B, CONTACTS, open),
      CONTACTS,
      () => pipe.written,
      "3 contacts will replace the radio's address book.",
    );
  }, 60_000);
});
