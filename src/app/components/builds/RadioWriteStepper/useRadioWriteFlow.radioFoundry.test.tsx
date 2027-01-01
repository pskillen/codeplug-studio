/** What the Write dialog says the radio holds after a RadioFoundry write that stops, with the real services and a scripted radio. */
import { MantineProvider } from '@mantine/core';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newChannel, newOwnDigitalId, newRadioBuildForProfile } from '@core/domain/factories.ts';
import type { Satellite } from '@core/models/satellite.ts';
import * as radioIo from '@integrations/radio-io/index.ts';
import { decodeDebugFrame } from '@integrations/radio-io/kit/codecs/radioFoundryDebugLink.ts';
import { FakeSatelliteRadio } from '@integrations/radio-io/radios/radiofoundry/__fixtures__/fakeSatelliteRadio.ts';
import {
  CODEPLUG_COMMAND,
  OP_BEGIN,
  OP_BLOCK,
  OP_COMMIT,
  OP_DATA,
  OP_END,
  OP_SUMS,
} from '@integrations/radio-io/radios/radiofoundry/constants.ts';
import { DM32_RADIOFOUNDRY_DESCRIPTOR } from '@integrations/radio-io/radios/radiofoundry/descriptor.ts';
import { ScriptedPipe } from '@integrations/radio-io/radios/radiofoundry/__fixtures__/scriptedPipe.ts';
import {
  SAT_OP_COMMIT,
  SAT_OP_DATA,
  SAT_OP_INFO,
  SATELLITE_COMMAND,
} from '@integrations/radio-io/radios/radiofoundry/satellite.ts';
import type { BytePipe } from '@integrations/radio-io/types.ts';
import { MemoryRouter } from 'react-router-dom';
import * as review from './reviewSections.tsx';
import { WhatToWriteBody } from './steps/WhatToWriteStep.tsx';
import { DoneBody } from './steps/DoneStep.tsx';
import { demoStepperConfig, noopActions } from './stepperDemo.ts';
import { useRadioWriteFlow } from './useRadioWriteFlow.tsx';

const { satellites } = vi.hoisted(() => ({ satellites: [] as Satellite[] }));

vi.mock('../../../state/persistence.ts', () => ({
  persistence: {
    getRadioBuild: vi.fn(async () => ({})),
    listSatellites: vi.fn(async () => satellites),
  },
}));
vi.mock('../../../lib/loadLibrarySlice.ts', () => ({
  loadLibrarySlice: vi.fn(async () => ({
    channels: [{ ...newChannel('p1', 'ONE'), rxFrequency: 145500000, txFrequency: 145500000 }],
    zones: [],
    scanLists: [],
    talkGroups: [],
    digitalContacts: [],
    analogContacts: [],
    rxGroupLists: [],
    aprsConfiguration: null,
    ownDigitalIds: [{ ...newOwnDigitalId('p1', 'dmr', 'T', 2_351_234), isDefault: true }],
  })),
}));

function satellite(): Satellite {
  return {
    id: 'sat-1',
    projectId: 'p1',
    revision: 1,
    updatedAt: '2024-01-01T00:00:00Z',
    name: 'ISS',
    noradId: 25544,
    enabled: true,
    source: 'celestrak',
    tleLine1: '1 25544U 98067A   24079.51782528  .00016717  00000-0  30721-3 0  9993',
    tleLine2: '2 25544  51.6416 335.6205 0006447  56.6529  36.3752 15.49560768 45087',
    epoch: '2024-03-19T12:25:40Z',
    transmitters: [
      {
        id: 'tx-1',
        label: 'FM',
        mode: 'FM',
        uplinkHz: 145_850_000,
        downlinkHz: 436_795_000,
        uplinkToneHz: null,
        downlinkToneHz: null,
        source: 'manual',
        dismissed: false,
        includeInWrite: true,
      },
    ],
  } as unknown as Satellite;
}

let codeplugOps: number[];
let satelliteRadio: FakeSatelliteRadio;
/** Called with each codeplug op before the radio acts on it. */
let onCodeplugOp: ((op: number) => void) | null;

beforeEach(() => {
  vi.setSystemTime(new Date('2024-03-20'));
  satellites.length = 0;
  codeplugOps = [];
  onCodeplugOp = null;
  satelliteRadio = new FakeSatelliteRadio();
  const codeplugRadio = new ScriptedPipe(0xff);
  let answering: BytePipe = codeplugRadio;
  const pipe: BytePipe = {
    write: async (data) => {
      const frame = decodeDebugFrame(data);
      answering = frame.command === SATELLITE_COMMAND ? satelliteRadio : codeplugRadio;
      if (frame.command === CODEPLUG_COMMAND) {
        codeplugOps.push(frame.payload[0]!);
        onCodeplugOp?.(frame.payload[0]!);
      }
      await answering.write(data);
    },
    readExact: (n, timeoutMs) => answering.readExact(n, timeoutMs),
    close: async () => {},
  };
  vi.spyOn(radioIo, 'requestWebSerialPort').mockResolvedValue({} as never);
  vi.spyOn(radioIo, 'openWebSerialPipe').mockImplementation(async () => pipe);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mount(parts: { codeplug: boolean; keps: boolean }, kepsLastUpdatedIso?: string) {
  const { build, egress } = newRadioBuildForProfile('p1', 'radio-io-dm32uv-radiofoundry');
  const { result } = renderHook(() =>
    useRadioWriteFlow({
      build,
      egress,
      descriptor: DM32_RADIOFOUNDRY_DESCRIPTOR,
      activeProjectId: 'p1',
      kepsLastUpdatedIso,
      link: 'serial',
    }),
  );
  act(() => result.current.open({ contacts: false, settings: false, ...parts }));
  return result;
}

async function writeToEnd(
  result: ReturnType<typeof mount>,
  start: 'onConnectAndRead' | 'onWriteAnother' = 'onConnectAndRead',
) {
  const stopped = () => {
    const { errorOutcome, notice, step } = result.current.view;
    return errorOutcome !== null || !!notice || step === 'done';
  };
  if (result.current.view.parts.keps)
    await waitFor(() => expect(result.current.view.kepsSummary).toBeTruthy());
  await act(async () => result.current.actions[start]());
  await waitFor(() => expect(stopped() || result.current.view.step === 'review').toBe(true), {
    timeout: 30_000,
  });
  if (result.current.view.step === 'review') {
    await act(async () => result.current.actions.onWrite());
  }
  await waitFor(() => expect(stopped()).toBe(true), { timeout: 30_000 });
  return result.current.view;
}

function doneText(result: ReturnType<typeof mount>): string {
  const { container, unmount } = render(
    <MantineProvider>
      <DoneBody
        config={demoStepperConfig({ radioLabel: 'Test radio' })}
        view={result.current.view}
        actions={noopActions(() => () => {})}
      />
    </MantineProvider>,
  );
  const text = container.textContent ?? '';
  unmount();
  return text;
}

/** Press Cancel the first time `op` goes out. */
function cancelAt(result: ReturnType<typeof mount>, op: number) {
  let armed = true;
  return (seen: number) => {
    if (seen !== op || !armed) return;
    armed = false;
    result.current.actions.onAbort();
  };
}

describe('codeplug: Cancel', () => {
  it.each([
    ['DATA', OP_DATA],
    ['END', OP_END],
  ])(
    'at the first block %s: the radio may hold part',
    async (_name, op) => {
      const result = mount({ codeplug: true, keps: false });
      onCodeplugOp = cancelAt(result, op);
      const view = await writeToEnd(result);
      expect(codeplugOps).not.toContain(OP_COMMIT);
      expect(view.notice).toBeNull();
      expect(view.errorOutcome).toMatchObject({
        sent: 'may-hold-part',
        message:
          'Write stopped by Cancel after data was sent. The radio may hold part of the write.',
      });
      expect(view.earlierTryStopped).toBe(true);
    },
    60_000,
  );

  it.each([
    ['during the read', OP_SUMS, OP_BEGIN],
    ['at BEGIN, before the first block', OP_BEGIN, OP_BLOCK],
  ])(
    '%s: nothing was written',
    async (_name, op, neverSent) => {
      const result = mount({ codeplug: true, keps: false });
      onCodeplugOp = cancelAt(result, op);
      const view = await writeToEnd(result);
      expect(codeplugOps).not.toContain(neverSent);
      expect(view.errorOutcome).toBeNull();
      expect(view.notice).toContain('Nothing was written.');
      expect(view.earlierTryStopped).toBe(false);
    },
    60_000,
  );
});

describe('keps alone', () => {
  beforeEach(() => void satellites.push(satellite()));

  it('Cancel before COMMIT: the radio keeps its set', async () => {
    const result = mount({ codeplug: false, keps: true });
    satelliteRadio.onOp = cancelAt(result, SAT_OP_DATA);
    const view = await writeToEnd(result);
    expect(satelliteRadio.inventory).toEqual([]);
    expect(view.errorOutcome).toBeNull();
    expect(view.notice).toBe('Write cancelled. The radio keeps the satellites it had.');
  }, 60_000);

  it('Cancel at COMMIT: the new set is in, and it says so', async () => {
    const result = mount({ codeplug: false, keps: true });
    satelliteRadio.onOp = cancelAt(result, SAT_OP_COMMIT);
    const view = await writeToEnd(result);
    expect(satelliteRadio.inventory).toHaveLength(1);
    expect(view.notice).toBeNull();
    expect(view.errorOutcome).toMatchObject({
      sent: 'write-complete',
      message:
        'Write cancelled after the radio saved the new satellites. Studio did not finish checking them.',
    });
    expect(view.retryLabel).toBe('Write keps again');
  }, 60_000);

  it('no answer to DATA: nothing was saved', async () => {
    const result = mount({ codeplug: false, keps: true });
    satelliteRadio.silentOp = SAT_OP_DATA;
    const view = await writeToEnd(result);
    expect(view.errorOutcome?.sent).toBe('nothing-saved');
    expect(view.earlierTryStopped).toBe(false);
  }, 60_000);

  it('no answer to COMMIT: the radio may hold either set', async () => {
    const result = mount({ codeplug: false, keps: true });
    satelliteRadio.silentOp = SAT_OP_COMMIT;
    const view = await writeToEnd(result);
    expect(view.errorOutcome?.sent).toBe('may-hold-part');
    expect(view.errorOutcome?.message).toContain(
      'The radio may hold the new satellites or the ones it had.',
    );
    expect(view.retryLabel).toBe('Write keps again');
    expect(view.earlierTryStopped).toBe(true);
  }, 60_000);
});

describe('keps alone, refused', () => {
  it('gives the reason and nothing sent, which the panel titles "Nothing was written"', async () => {
    satellites.push(satellite());
    const result = mount({ codeplug: false, keps: true });
    satelliteRadio.protocol = 9;
    const view = await writeToEnd(result);
    expect(view.errorOutcome).toMatchObject({ kind: 'error', sent: 'nothing-sent' });
    expect(view.errorOutcome?.message).toMatch(
      /satellite protocol 9, and Studio supports up to 8\.$/,
    );
  }, 60_000);
});

describe('codeplug and keps in one session', () => {
  beforeEach(() => void satellites.push(satellite()));

  it.each([
    ['before COMMIT', SAT_OP_DATA, false, 'cancelled'],
    [
      'at COMMIT',
      SAT_OP_COMMIT,
      true,
      'Write cancelled after the radio saved the new satellites. Studio did not finish checking them.',
    ],
  ])(
    'Cancel %s of the keps',
    async (_name, op, unconfirmed, reason) => {
      const result = mount({ codeplug: true, keps: true });
      satelliteRadio.onOp = cancelAt(result, op);
      const view = await writeToEnd(result);
      expect(view.step).toBe('done');
      expect(view.summary).toMatchObject({
        codeplugWritten: true,
        kepsError: reason,
        kepsUnconfirmed: unconfirmed,
      });
    },
    60_000,
  );

  it.each([
    [
      'refused at satellite protocol 9',
      () => (satelliteRadio.protocol = 9),
      'it has satellite protocol 9, and Studio supports up to 8.',
    ],
    [
      'refused with status 4',
      () => satelliteRadio.fixedStatus.set(SAT_OP_INFO, 4),
      "This radio's firmware has nowhere to store satellite data.",
    ],
    [
      'stopped by a link timeout',
      () => (satelliteRadio.silentOp = SAT_OP_DATA),
      'Radio I/O timed out waiting for bytes.',
    ],
  ])(
    'keps %s: Done says the codeplug was written and why the keps were not',
    async (_name, arrange, reason) => {
      const result = mount({ codeplug: true, keps: true });
      arrange();
      const view = await writeToEnd(result);
      expect(view.summary).toMatchObject({ codeplugWritten: true, kepsUnconfirmed: false });
      expect(view.earlierTryStopped).toBe(false);
      const text = doneText(result);
      expect(text).toContain('written, satellite keps not written');
      expect(text).toContain('Codeplug written (');
      expect(text).toContain('Satellite keps were not written: ');
      expect(text).toContain(`${reason} Write them again from Write.`);
      expect(text).not.toMatch(/nothing was written/i);
      expect(text).not.toContain('..');
    },
    60_000,
  );

  it('no answer to COMMIT: not confirmed, and remembered until a keps write finishes', async () => {
    const result = mount({ codeplug: true, keps: true });
    satelliteRadio.silentOp = SAT_OP_COMMIT;
    let view = await writeToEnd(result);
    expect(view.summary?.kepsUnconfirmed).toBe(true);
    expect(view.earlierTryStopped).toBe(true);
    expect(doneText(result)).toContain(
      'The radio may hold the new satellites or the ones it had. Write them again from Write.',
    );

    satelliteRadio.silentOp = null;
    satelliteRadio.protocol = 9;
    view = await writeToEnd(result, 'onWriteAnother');
    expect(view.summary).toMatchObject({ codeplugWritten: true, kepsUnconfirmed: false });
    expect(view.earlierTryStopped).toBe(true);
    // The codeplug went out in this try.
    expect(doneText(result)).not.toMatch(/this try sent nothing/i);

    satelliteRadio.protocol = 8;
    view = await writeToEnd(result, 'onWriteAnother');
    expect(view.summary?.kepsResult?.readBack).toBe('matched');
    expect(view.earlierTryStopped).toBe(false);
  }, 90_000);
});

it('refuses expired keps before requesting a port or sending any frame', async () => {
  vi.setSystemTime(new Date('2026-12-29'));
  satellites.push(satellite());
  const result = mount({ codeplug: false, keps: true });
  await act(async () => {
    await Promise.resolve();
  });
  expect(result.current.view.buildChecks.refusals[0]?.message).toContain(
    'all the orbit data is over 30 days old',
  );
  await act(async () => result.current.actions.onConnectAndRead());
  expect(radioIo.requestWebSerialPort).not.toHaveBeenCalled();
  expect(codeplugOps).toEqual([]);
});

it('omits the channel remedy for a satellite refusal', async () => {
  const result = mount({ codeplug: false, keps: true });
  await waitFor(() => expect(result.current.view.buildChecks.refusals).toHaveLength(1));
  const { getByTestId } = render(
    <MemoryRouter>
      <MantineProvider>
        <WhatToWriteBody
          config={demoStepperConfig()}
          view={result.current.view}
          actions={result.current.actions}
        />
      </MantineProvider>
    </MemoryRouter>,
  );
  const alert = getByTestId('write-projection-refusals');
  expect(alert).not.toHaveTextContent('Fix these channels');
  expect(alert).toHaveTextContent('Enable a satellite in the library.');
  expect(alert).toHaveTextContent('Nothing has been sent.');
});

it('stops a combined write after the library changes before connection', async () => {
  satellites.push(satellite());
  const result = mount({ codeplug: true, keps: true });
  await waitFor(() => expect(result.current.view.buildChecks.status).toBe('ready'));
  expect(result.current.view.buildChecks.refusals).toEqual([]);
  satellites[0] = { ...satellite(), enabled: false };
  await act(async () => result.current.actions.onConnectAndRead());
  await waitFor(() =>
    expect(
      result.current.view.notice || vi.mocked(radioIo.requestWebSerialPort).mock.calls.length,
    ).toBeTruthy(),
  );
  expect(radioIo.requestWebSerialPort).not.toHaveBeenCalled();
  expect(codeplugOps).toEqual([]);
});

it('uses the orbit snapshot for review count, recent advice and the eventual write', async () => {
  vi.setSystemTime(new Date('2024-04-03T00:00:00Z'));
  const pause = vi.spyOn(review, 'reviewPauseReasons');
  const fresh = satellite();
  satellites.push(fresh, {
    ...fresh,
    id: 'old',
    name: 'Old',
    tleLine1: fresh.tleLine1.replace('24079', '24001'),
    epoch: '2024-01-01T12:25:40Z',
  });
  const result = mount({ codeplug: true, keps: true }, '2024-04-02T00:00:00Z');
  await waitFor(() =>
    expect(result.current.view.buildChecks.warnings).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('The latest update') }),
    ),
  );
  const view = await writeToEnd(result);
  expect(pause).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kepsCount: 1 }));
  expect(view.summary?.kepsResult?.written).toBe(1);
  expect(satelliteRadio.inventory).toHaveLength(1);
}, 60000);

it('rechecks expiry at connect before a port request', async () => {
  satellites.push(satellite());
  const result = mount({ codeplug: false, keps: true });
  await waitFor(() => expect(result.current.view.kepsSummary).toContain('1 spacecraft'));
  vi.setSystemTime(new Date('2024-05-03T00:00:00Z'));
  await act(async () => result.current.actions.onConnectAndRead());
  expect(radioIo.requestWebSerialPort).not.toHaveBeenCalled();
  expect(result.current.view.buildChecks.refusals[0]?.message).toContain('over 30 days old');
  expect(result.current.view.kepsSummary).toContain('0 spacecraft');
});
