import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import {
  grantRadioSerialPortForEgress,
  openRadioSessionForEgress,
} from '../../../services/radioIoSession.ts';
import { useRadioWriteFlow } from './useRadioWriteFlow.tsx';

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

vi.mock('../../../state/persistence.ts', () => ({
  persistence: {
    getRadioBuild: vi.fn(async () => ({})),
    listSatellites: vi.fn(async () => [
      {
        id: 's1',
        name: 'ISS',
        enabled: true,
        transmitters: [
          {
            id: 'fm',
            label: 'FM',
            mode: 'FM',
            includeInWrite: true,
            uplinkHz: 145850000,
            downlinkHz: 436795000,
          },
        ],
      },
    ]),
  },
}));
const writer = vi.hoisted(() =>
  vi.fn(async () => ({ written: 1, skipped: [], skippedTransmitters: [] })),
);
vi.mock('../../../services/satelliteKepsWriteAdapters.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../services/satelliteKepsWriteAdapters.ts')>()),
  getSatelliteKepsWriteAdapter: () => writer,
}));
vi.mock('../../../services/radioIoSession.ts', () => ({
  RadioWriteCancelledError: class extends Error {},
  grantRadioSerialPortForEgress: vi.fn(),
  openRadioSessionForEgress: vi.fn(async () => ({
    session: { descriptor: { label: 'OpenGD77' }, pipe: {}, radio: {} },
  })),
  closeRadioSession: vi.fn(async () => undefined),
  prepareRadioWriteImage: vi.fn(),
  uploadPreparedRadioWrite: vi.fn(),
  verifyRadioWrite: vi.fn(),
}));

function mount() {
  const build = { id: 'b1' } as RadioBuild;
  const egress = { id: 'e1', profileId: 'radio-io-opengd77-1701' } as EgressPath;
  return renderHook(() =>
    useRadioWriteFlow({
      build,
      egress,
      descriptor: undefined,
      activeProjectId: 'p1',
    }),
  );
}

describe('serial picker lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(grantRadioSerialPortForEgress).mockReset();
  });

  it('starts one port picker when Write is triggered twice before it settles', async () => {
    let choosePort!: (port: Awaited<ReturnType<typeof grantRadioSerialPortForEgress>>) => void;
    vi.mocked(grantRadioSerialPortForEgress)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            choosePort = resolve;
          }),
      )
      .mockRejectedValueOnce(new DOMException('No port selected by the user.', 'NotFoundError'));
    const { result } = mount();
    await act(async () =>
      result.current.open({ codeplug: false, contacts: false, settings: false, keps: true }),
    );
    act(() => {
      result.current.actions.onConnectAndRead();
      result.current.actions.onConnectAndRead();
    });
    await waitFor(() => expect(grantRadioSerialPortForEgress).toHaveBeenCalledTimes(1));
    // Nothing needs Review (#1638): the read runs straight into the keps write.
    act(() => choosePort({ transport: 'web', port: {} as never }));
    await waitFor(() => expect(result.current.view.step).toBe('done'));
    expect(result.current.view.retryLabel).toBeNull();
    expect(result.current.view.errorOutcome).toBeNull();
  });

  it('returns to options without a read error when the user cancels the port picker', async () => {
    vi.mocked(grantRadioSerialPortForEgress).mockRejectedValueOnce(
      new DOMException('No port selected by the user.', 'NotFoundError'),
    );
    const { result } = mount();
    await act(async () =>
      result.current.open({ codeplug: false, contacts: false, settings: false, keps: true }),
    );
    act(() => result.current.actions.onConnectAndRead());
    await waitFor(() => {
      expect(result.current.view.step).toBe('whatToWrite');
      expect(result.current.view.notice).toContain('No port chosen');
    });
    expect(result.current.view.errorOutcome).toBeNull();
    expect(result.current.view.retryLabel).toBeNull();
    expect(openRadioSessionForEgress).not.toHaveBeenCalled();
  });
  it('keeps genuine session failures visible and clears them on a successful retry', async () => {
    vi.mocked(grantRadioSerialPortForEgress).mockResolvedValue({
      transport: 'web',
      port: {} as never,
    });
    vi.mocked(openRadioSessionForEgress).mockRejectedValueOnce(
      new DOMException('The serial device disconnected.', 'NotFoundError'),
    );
    const { result } = mount();
    await act(async () =>
      result.current.open({ codeplug: false, contacts: false, settings: false, keps: true }),
    );
    act(() => result.current.actions.onConnectAndRead());
    await waitFor(() =>
      expect(result.current.view.errorOutcome?.message).toContain(
        'The serial device disconnected.',
      ),
    );
    expect(result.current.view.retryLabel).toBe('Reconnect and try again');
    act(() => result.current.actions.onRetry());
    await waitFor(() => expect(result.current.view.step).toBe('done'));
    expect(result.current.view.errorOutcome).toBeNull();
    expect(result.current.view.retryLabel).toBeNull();
  });
});
