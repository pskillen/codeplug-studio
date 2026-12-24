import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { RadioDescriptor } from '@integrations/radio-io/types.ts';
import { UV5R_MINI_FFE0_LINK } from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import {
  grantRadioLink,
  grantRadioSerialPortForEgress,
  openRadioSessionAfterRestart,
  openRadioSessionForEgress,
  prepareRadioWriteImage,
  uploadPreparedRadioWrite,
  verifyRadioWrite,
} from '../../../services/radioIoSession.ts';
import { RadioInterlockError } from '@integrations/radio-io/kit/errors.ts';
import { useRadioWriteFlow, ReconnectRequiredError } from './useRadioWriteFlow.tsx';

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

vi.mock('../../../services/writeVerifyStorage.ts', () => ({
  saveWriteVerifyPending: vi.fn(),
  loadWriteVerifyPending: vi.fn(() => null),
  clearWriteVerifyPending: vi.fn(),
  serializeWriteVerifyPending: vi.fn(() => ({})),
  deserializeWriteVerifyPending: vi.fn(),
}));

vi.mock('../../../services/radioIoSession.ts', () => ({
  RadioWriteCancelledError: class extends Error {},
  RadioWriteBlockedError: class extends Error {},
  grantRadioLink: vi.fn(),
  grantRadioSerialPortForEgress: vi.fn(),
  openRadioSessionAfterRestart: vi.fn(),
  openRadioSessionForEgress: vi.fn(),
  closeRadioSession: vi.fn(async () => undefined),
  prepareRadioWriteImage: vi.fn(),
  uploadPreparedRadioWrite: vi.fn(),
  verifyRadioWrite: vi.fn(),
}));

const DESCRIPTOR = {
  label: 'UV-5R Mini',
  modelIds: ['UV5R-Mini'],
  bleLinks: [UV5R_MINI_FFE0_LINK],
  writeVerify: {},
} as unknown as RadioDescriptor;

const GRANT = {
  transport: 'ble' as const,
  device: { backend: 'web-bluetooth', device: {} } as never,
  specs: [UV5R_MINI_FFE0_LINK],
};

function mount(link: 'serial' | 'ble' = 'ble', profileId = 'radio-io-uv5r-mini') {
  return renderHook(() =>
    useRadioWriteFlow({
      build: { id: 'b1' } as RadioBuild,
      egress: { id: 'e1', profileId } as EgressPath,
      descriptor: DESCRIPTOR,
      activeProjectId: 'p1',
      link,
    }),
  );
}

const PARTS = { codeplug: true, contacts: false, settings: false, keps: false };

describe('useRadioWriteFlow over Bluetooth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(grantRadioLink).mockResolvedValue(GRANT);
    vi.mocked(openRadioSessionForEgress).mockResolvedValue({
      session: { descriptor: DESCRIPTOR, pipe: {}, radio: {} },
    } as never);
    vi.mocked(openRadioSessionAfterRestart).mockResolvedValue({
      session: { descriptor: DESCRIPTOR, pipe: {}, radio: {} },
    } as never);
    vi.mocked(prepareRadioWriteImage).mockResolvedValue({
      image: new Uint8Array(0),
      channels: [],
      organisation: {},
      warnings: [],
    } as never);
    vi.mocked(uploadPreparedRadioWrite).mockResolvedValue({
      writeVerifyPending: { kind: 'pending' },
    } as never);
    vi.mocked(verifyRadioWrite).mockResolvedValue({ ok: true } as never);
  });

  it('grants a Bluetooth link on the click, opens the first session on that grant', async () => {
    const { result } = mount();
    act(() => result.current.open(PARTS));
    await act(async () => result.current.actions.onConnectAndRead());
    expect(grantRadioLink).toHaveBeenCalledTimes(1);
    expect(vi.mocked(grantRadioLink).mock.calls[0]![0]).toBe('ble');
    expect(grantRadioSerialPortForEgress).not.toHaveBeenCalled();
    expect(vi.mocked(openRadioSessionForEgress).mock.calls[0]![1]).toMatchObject({
      grantedPort: GRANT,
    });
  });

  it('a cable choice grants through the serial path, not Bluetooth', async () => {
    vi.mocked(grantRadioSerialPortForEgress).mockResolvedValue({
      transport: 'web',
      port: {} as never,
    });
    const { result } = mount('serial');
    act(() => result.current.open(PARTS));
    await act(async () => result.current.actions.onConnectAndRead());
    expect(grantRadioSerialPortForEgress).toHaveBeenCalledTimes(1);
    expect(grantRadioLink).not.toHaveBeenCalled();
  });

  it('Check write reuses the held grant and waits for the restart, with no second chooser', async () => {
    const { result } = mount();
    act(() => result.current.open(PARTS));
    await act(async () => result.current.actions.onConnectAndRead());
    expect(result.current.view.step).toBe('restartCheck');
    await act(async () => result.current.actions.onCheckWrite());
    expect(grantRadioLink).toHaveBeenCalledTimes(1);
    expect(openRadioSessionAfterRestart).toHaveBeenCalledTimes(1);
    const [, grant, opts] = vi.mocked(openRadioSessionAfterRestart).mock.calls[0]!;
    expect(grant).toBe(GRANT);
    expect(opts.onProgress).toBeTypeOf('function');
    expect(verifyRadioWrite).toHaveBeenCalled();
    expect(result.current.view.step).toBe('done');
  });

  it('a reconnect after a long Review reuses the held grant', async () => {
    vi.mocked(uploadPreparedRadioWrite).mockRejectedValueOnce(new ReconnectRequiredError());
    const { result } = mount();
    act(() => result.current.open(PARTS));
    await act(async () => result.current.actions.onConnectAndRead());
    expect(grantRadioLink).toHaveBeenCalledTimes(1);
    expect(openRadioSessionForEgress).toHaveBeenCalledTimes(2);
    expect(vi.mocked(openRadioSessionForEgress).mock.calls[1]![1]).toMatchObject({
      grantedPort: GRANT,
    });
  });

  it('a chooser cancel returns to step 1 with the Bluetooth wording', async () => {
    vi.mocked(grantRadioLink).mockRejectedValueOnce(
      new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError'),
    );
    const { result } = mount();
    act(() => result.current.open(PARTS));
    await act(async () => result.current.actions.onConnectAndRead());
    expect(result.current.view.step).toBe('whatToWrite');
    expect(result.current.view.notice).toBe(
      'No radio chosen, so nothing happened. Press Read & write to choose again.',
    );
  });

  const refusal = () =>
    new RadioInterlockError(
      'This radio holds an MM9PDY zone table.',
      UV5R_MINI_FFE0_LINK.writeConfirm!.interlockKey,
    );
  const openOpts = (call: number) => vi.mocked(openRadioSessionForEgress).mock.calls[call]![1]!;

  it('zone table refusal: an unticked box; ticked, Write again goes to the same radio confirmed', async () => {
    vi.mocked(openRadioSessionForEgress).mockRejectedValueOnce(refusal());
    const { result } = mount();
    act(() => result.current.open(PARTS));
    await act(async () => result.current.actions.onConnectAndRead());
    expect(result.current.view.writeConfirm).toMatchObject({ checked: false });
    expect(result.current.view.retryLabel).toBeNull();
    expect(openOpts(0).confirmedStockFirmware).toBeUndefined();
    act(() => result.current.actions.onWriteConfirmChange!(true));
    expect(result.current.view.writeConfirm).toMatchObject({ checked: true });
    await act(async () => result.current.actions.onRetry());
    expect(openOpts(1)).toMatchObject({ confirmedStockFirmware: true, grantedPort: GRANT });
    expect(grantRadioLink).toHaveBeenCalledTimes(1);
    expect(uploadPreparedRadioWrite).toHaveBeenCalledTimes(1);
  });

  it.each(['the dialog is opened again', 'another radio is chosen'])(
    'the tick is dropped when %s',
    async (how) => {
      vi.mocked(openRadioSessionForEgress).mockRejectedValueOnce(refusal());
      const { result } = mount();
      act(() => result.current.open(PARTS));
      await act(async () => result.current.actions.onConnectAndRead());
      act(() => result.current.actions.onWriteConfirmChange!(true));
      vi.mocked(grantRadioLink).mockResolvedValueOnce({ ...GRANT });
      if (how === 'the dialog is opened again') act(() => result.current.open(PARTS));
      else act(() => result.current.actions.onChangeTicks());
      await act(async () => result.current.actions.onConnectAndRead());
      expect(openOpts(1).confirmedStockFirmware).toBeUndefined();
    },
  );

  it('any other refusal has no box', async () => {
    vi.mocked(openRadioSessionForEgress).mockRejectedValueOnce(
      new RadioInterlockError('Something else.', 'rf-storage-foreign'),
    );
    const { result } = mount();
    act(() => result.current.open(PARTS));
    await act(async () => result.current.actions.onConnectAndRead());
    expect(result.current.view.errorOutcome).not.toBeNull();
    expect(result.current.view.writeConfirm).toBeUndefined();
  });

  it('MM9PDY target: nothing connects until the box is ticked; Check write needs no second tick', async () => {
    const { result } = mount('ble', 'radio-io-uv5r-mini-mm9pdy');
    act(() => result.current.open(PARTS));
    expect(result.current.view.untriedWrite).toMatchObject({ checked: false });
    await act(async () => result.current.actions.onConnectAndRead());
    expect(grantRadioLink).not.toHaveBeenCalled();
    expect(openRadioSessionForEgress).not.toHaveBeenCalled();
    act(() => result.current.actions.onUntriedWriteChange!(true));
    await act(async () => result.current.actions.onConnectAndRead());
    expect(openRadioSessionForEgress).toHaveBeenCalledTimes(1);
    await act(async () => result.current.actions.onCheckWrite());
    expect(openRadioSessionAfterRestart).toHaveBeenCalledTimes(1);
    expect(result.current.view.step).toBe('done');
    act(() => result.current.open(PARTS));
    expect(result.current.view.untriedWrite).toMatchObject({ checked: false });
  });

  it.each([
    ['ble', 'radio-io-uv5r-mini'],
    ['serial', 'radio-io-uv5r-mini-mm9pdy'],
  ] as const)('no warning over %s on %s', (link, profileId) => {
    const { result } = mount(link, profileId);
    act(() => result.current.open(PARTS));
    expect(result.current.view.untriedWrite).toBeUndefined();
  });
});
