import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import { OPENGD77_DM1701_DESCRIPTOR } from '@integrations/radio-io/radios/opengd77/dm1701/descriptor.ts';
import type { RadioDescriptor } from '@integrations/radio-io/types.ts';
import {
  RadioInterlockError,
  RadioProtocolError,
  RadioTimeoutError,
  adviseRadioError,
} from '@integrations/radio-io/kit/errors.ts';
import {
  grantRadioSerialPortForEgress,
  openRadioSessionForEgress,
  prepareRadioWriteImage,
  uploadPreparedRadioWrite,
} from '../../../services/radioIoSession.ts';
import { ReconnectRequiredError, useRadioWriteFlow } from './useRadioWriteFlow.tsx';

vi.mock('../../../state/persistence.ts', () => ({
  persistence: { listSatellites: vi.fn(async () => []) },
}));

vi.mock('../../../lib/loadLibrarySlice.ts', () => ({
  loadLibrarySlice: vi.fn(async () => ({
    channels: [],
    zones: [],
    scanLists: [],
    talkGroups: [],
    digitalContacts: [],
    analogContacts: [],
    rxGroupLists: [],
    aprsConfiguration: null,
  })),
}));

vi.mock('../../../services/radioIoSession.ts', () => ({
  RadioWriteCancelledError: class extends Error {},
  RadioWriteBlockedError: class extends Error {},
  grantRadioSerialPortForEgress: vi.fn(),
  openRadioSessionForEgress: vi.fn(),
  closeRadioSession: vi.fn(async () => undefined),
  prepareRadioWriteImage: vi.fn(),
  uploadPreparedRadioWrite: vi.fn(),
  verifyRadioWrite: vi.fn(),
}));

function mount(descriptor?: RadioDescriptor) {
  return renderHook(() =>
    useRadioWriteFlow({
      build: { id: 'b1' } as RadioBuild,
      egress: { id: 'e1', profileId: 'opengd77-1701' } as EgressPath,
      descriptor,
      activeProjectId: 'p1',
    }),
  );
}

const PREPARED = {
  image: new Uint8Array(0),
  channels: [],
  organisation: {},
  warnings: [],
};

describe('useRadioWriteFlow reconnect after write errors', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(grantRadioSerialPortForEgress).mockResolvedValue({
      transport: 'web',
      port: {} as never,
    });
    vi.mocked(openRadioSessionForEgress).mockResolvedValue({
      session: { descriptor: { label: 'Test' }, pipe: {}, radio: {} },
    } as never);
    vi.mocked(prepareRadioWriteImage).mockResolvedValue(PREPARED as never);
  });

  it('offers no retry after a RadioInterlockError from the write', async () => {
    vi.mocked(uploadPreparedRadioWrite).mockRejectedValueOnce(
      adviseRadioError(new RadioInterlockError('Nothing was written.'), {
        retry: 'none',
        sent: 'nothing-sent',
      }),
    );
    const { result } = mount();
    act(() =>
      result.current.open({ codeplug: true, contacts: false, settings: false, keps: false }),
    );
    await act(async () => result.current.actions.onConnectAndRead());
    expect(result.current.view.errorOutcome?.message).toContain('Nothing was written.');
    expect(result.current.view.retryLabel).toBeNull();
  });

  it('offers Reconnect and try again after a RadioProtocolError before transmit', async () => {
    vi.mocked(uploadPreparedRadioWrite).mockRejectedValueOnce(
      new RadioProtocolError('Unexpected RadioFoundry codeplug reply.'),
    );
    const { result } = mount();
    act(() =>
      result.current.open({ codeplug: true, contacts: false, settings: false, keps: false }),
    );
    await act(async () => result.current.actions.onConnectAndRead());
    expect(result.current.view.errorOutcome?.message).toContain('Unexpected RadioFoundry');
    expect(result.current.view.retryLabel).toBe('Reconnect and try again');
  });

  it('offers Write again after a timeout once transmit started', async () => {
    vi.mocked(uploadPreparedRadioWrite).mockImplementationOnce(async (_s, _e, _i, opts) => {
      opts?.onProgress?.({ cur: 1, max: 2, stage: 'Upload', msg: 'Writing' });
      await Promise.resolve();
      throw adviseRadioError(new RadioTimeoutError(), {
        retry: 'rewrite',
        sent: 'may-hold-part',
      });
    });
    const { result } = mount();
    act(() =>
      result.current.open({ codeplug: true, contacts: false, settings: false, keps: false }),
    );
    await act(async () => result.current.actions.onConnectAndRead());
    expect(result.current.view.errorOutcome?.sent).toBe('may-hold-part');
    expect(result.current.view.retryLabel).toBe('Write again');
  });

  it('a user Cancel during the read returns to step 1 with Read cancelled and no error', async () => {
    let rejectOpen: (err: Error) => void = () => undefined;
    vi.mocked(openRadioSessionForEgress).mockImplementationOnce(
      () =>
        new Promise((_res, reject) => {
          rejectOpen = reject;
        }),
    );
    const { result } = mount();
    act(() =>
      result.current.open({ codeplug: true, contacts: false, settings: false, keps: false }),
    );
    await act(async () => {
      void result.current.actions.onConnectAndRead();
      await new Promise((r) => setTimeout(r, 0));
      result.current.actions.onAbort();
      rejectOpen(new Error('aborted'));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.view.step).toBe('whatToWrite');
    expect(result.current.view.notice).toContain('Read cancelled');
    expect(result.current.view.errorOutcome).toBeNull();
  });

  it('a dismissed port picker returns to step 1 with the no-port line', async () => {
    vi.mocked(grantRadioSerialPortForEgress).mockRejectedValueOnce(
      new DOMException('No port selected by the user.', 'NotFoundError'),
    );
    const { result } = mount();
    act(() =>
      result.current.open({ codeplug: true, contacts: false, settings: false, keps: false }),
    );
    await act(async () => result.current.actions.onConnectAndRead());
    expect(result.current.view.step).toBe('whatToWrite');
    expect(result.current.view.notice).toContain('No port chosen');
    expect(result.current.view.errorOutcome).toBeNull();
  });

  it('every error is logged to the console with [radio-write]', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(uploadPreparedRadioWrite).mockRejectedValueOnce(new Error('fail'));
    const { result } = mount();
    act(() =>
      result.current.open({ codeplug: true, contacts: false, settings: false, keps: false }),
    );
    await act(async () => result.current.actions.onConnectAndRead());
    expect(spy).toHaveBeenCalledWith('[radio-write]', expect.any(String), expect.any(String));
    spy.mockRestore();
  });

  describe('after a write that stopped part way', () => {
    const CODEPLUG = { codeplug: true, contacts: false, settings: false, keps: false };
    const HELD = /This try sent nothing, but the radio may still hold part of the earlier write/;
    const stopPartWay = () =>
      vi
        .mocked(uploadPreparedRadioWrite)
        .mockRejectedValueOnce(
          adviseRadioError(new RadioTimeoutError(), { retry: 'rewrite', sent: 'may-hold-part' }),
        );
    const refuseNext = () =>
      vi
        .mocked(openRadioSessionForEgress)
        .mockRejectedValueOnce(new Error('No answer. Nothing was written.'));

    async function stopped() {
      stopPartWay();
      const hook = mount();
      act(() => hook.result.current.open(CODEPLUG));
      await act(async () => hook.result.current.actions.onConnectAndRead());
      expect(hook.result.current.view.errorOutcome?.sent).toBe('may-hold-part');
      expect(hook.result.current.view.earlierTryStopped).toBe(true);
      return hook;
    }

    it('retries that cannot connect say so each time, and can go on', async () => {
      const { result } = await stopped();
      for (let i = 0; i < 2; i++) {
        refuseNext();
        await act(async () => result.current.actions.onRetry());
        expect(result.current.view.errorOutcome?.message).toMatch(HELD);
        expect(result.current.view.errorOutcome?.message).not.toContain('Nothing was written');
        expect(result.current.view.retryLabel).toBe('Reconnect and try again');
      }
    });

    it('a dismissed port picker says so on step 1', async () => {
      const { result } = await stopped();
      act(() => result.current.open(CODEPLUG));
      vi.mocked(grantRadioSerialPortForEgress).mockRejectedValueOnce(
        new DOMException('No port selected by the user.', 'NotFoundError'),
      );
      await act(async () => result.current.actions.onConnectAndRead());
      expect(result.current.view.step).toBe('whatToWrite');
      expect(result.current.view.notice).toMatch(HELD);
    });

    it('closing and opening the dialog again does not forget it', async () => {
      const { result } = await stopped();
      act(() => result.current.actions.onClose());
      act(() => result.current.open(CODEPLUG));
      refuseNext();
      await act(async () => result.current.actions.onConnectAndRead());
      expect(result.current.view.errorOutcome?.message).toMatch(HELD);
    });

    it('a finished write clears it', async () => {
      const { result } = await stopped();
      vi.mocked(uploadPreparedRadioWrite).mockResolvedValueOnce({} as never);
      await act(async () => result.current.actions.onRetry());
      expect(result.current.view.earlierTryStopped).toBe(false);
      act(() => result.current.open(CODEPLUG));
      refuseNext();
      await act(async () => result.current.actions.onConnectAndRead());
      expect(result.current.view.errorOutcome?.message).toBe('No answer. Nothing was written.');
    });
  });

  describe('after a long Review', () => {
    const CODEPLUG = { codeplug: true, contacts: false, settings: false, keps: false };
    const outcome = (removed: number[]) => ({ added: 0, updated: 0, leftOut: [], removed });
    /** One pass: ask Review, then `sent`, or the reconnect a held session needs. */
    const pass = (removed: number[], sent: () => void) =>
      vi.mocked(uploadPreparedRadioWrite).mockImplementationOnce(async (_s, _e, _i, opts) => {
        await opts?.beforeTransmit?.({
          identity: { model: 'Test' },
          channelCount: 1,
          contactList: outcome(removed),
        } as never);
        sent();
        return { contactList: outcome(removed) } as never;
      });
    const reconnect = () => {
      throw new ReconnectRequiredError();
    };

    it.each([
      ['the same contacts go: writes what was agreed', [1, 2], false],
      ['another contact would go: asks again', [1, 3], true],
      ['one more contact would go: asks again', [1, 2, 3], true],
    ])('%s', async (_name, second, asks) => {
      const sent = vi.fn();
      pass([1, 2], reconnect);
      pass(second, sent);
      const { result } = mount(OPENGD77_DM1701_DESCRIPTOR);
      act(() => result.current.open(CODEPLUG));
      await act(async () => void result.current.actions.onConnectAndRead());
      expect(result.current.view.step).toBe('review');
      await act(async () => result.current.actions.onWrite());
      await act(async () => undefined);
      expect(uploadPreparedRadioWrite).toHaveBeenCalledTimes(2);
      expect(sent).toHaveBeenCalledTimes(asks ? 0 : 1);
      if (!asks) return;
      expect(result.current.view.step).toBe('review');
      await act(async () => result.current.actions.onWrite());
      expect(sent).toHaveBeenCalledTimes(1);
    });
  });
});
