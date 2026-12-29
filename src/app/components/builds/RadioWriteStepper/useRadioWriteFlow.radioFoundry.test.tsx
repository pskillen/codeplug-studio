/** What the Write dialog says the radio holds after a RadioFoundry write that stops, with the real services and a scripted radio. */
import { act, renderHook, waitFor } from '@testing-library/react';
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
import { ScriptedPipe } from '@integrations/radio-io/radios/radiofoundry/protocol.test.ts';
import {
  SAT_OP_COMMIT,
  SAT_OP_DATA,
  SATELLITE_COMMAND,
} from '@integrations/radio-io/radios/radiofoundry/satellite.ts';
import type { BytePipe } from '@integrations/radio-io/types.ts';
import { useRadioWriteFlow } from './useRadioWriteFlow.tsx';

const { satellites } = vi.hoisted(() => ({ satellites: [] as Satellite[] }));

vi.mock('../../../state/persistence.ts', () => ({
  persistence: { listSatellites: vi.fn(async () => satellites) },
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
afterEach(() => vi.restoreAllMocks());

function mount(parts: { codeplug: boolean; keps: boolean }) {
  const { build, egress } = newRadioBuildForProfile('p1', 'radio-io-dm32uv-radiofoundry');
  const { result } = renderHook(() =>
    useRadioWriteFlow({
      build,
      egress,
      descriptor: DM32_RADIOFOUNDRY_DESCRIPTOR,
      activeProjectId: 'p1',
      link: 'serial',
    }),
  );
  act(() => result.current.open({ contacts: false, settings: false, ...parts }));
  return result;
}

async function writeToEnd(result: ReturnType<typeof mount>) {
  const stopped = () => {
    const { errorOutcome, notice, step } = result.current.view;
    return errorOutcome !== null || !!notice || step === 'done';
  };
  await act(async () => result.current.actions.onConnectAndRead());
  await waitFor(() => expect(stopped() || result.current.view.step === 'review').toBe(true), {
    timeout: 30_000,
  });
  if (result.current.view.step === 'review') {
    await act(async () => result.current.actions.onWrite());
  }
  await waitFor(() => expect(stopped()).toBe(true), { timeout: 30_000 });
  return result.current.view;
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
});
