import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import { UV5R_MINI_DESCRIPTOR } from '@integrations/radio-io/radios/uv5r-mini/descriptor.ts';
import type { RadioDescriptor } from '@integrations/radio-io/types.ts';
import { registerRadioWriteExtras } from '../../../services/egress/radioSettingsParts.ts';
import { uploadPreparedRadioWrite } from '../../../services/radioIoSession.ts';
import { registerReviewSectionProvider } from './reviewSections.tsx';
import { useRadioWriteFlow } from './useRadioWriteFlow.tsx';

const build = { id: 'b1', revision: 1 } as RadioBuild;
const egress = { id: 'e1', profileId: 'gated', formatId: 'radio-io' } as EgressPath;
const descriptor: RadioDescriptor = {
  ...UV5R_MINI_DESCRIPTOR,
  label: 'Gated',
  modelIds: ['GATED'],
};

vi.mock('../../../lib/loadLibrarySlice.ts', () => ({
  loadLibrarySlice: vi.fn(async () => ({ channels: [] })),
}));
vi.mock('../../../state/persistence.ts', () => ({
  persistence: { listSatellites: vi.fn(async () => []) },
}));
vi.mock('../../../services/radioIoSession.ts', async (original) => ({
  ...(await original<object>()),
  grantRadioSerialPortForEgress: vi.fn(async () => ({ transport: 'web', port: {} })),
  openRadioSessionForEgress: vi.fn(async () => {
    const d = { label: 'Gated', modelIds: ['GATED'] };
    return { descriptor: d, session: { descriptor: d, pipe: {}, radio: { disconnect: vi.fn() } } };
  }),
  closeRadioSession: vi.fn(),
  prepareRadioWriteImage: vi.fn(async () => ({ warnings: [], organisation: {}, channels: [] })),
  uploadPreparedRadioWrite: vi.fn(
    async (
      _s: unknown,
      _e: unknown,
      _i: unknown,
      opts: { beforeTransmit: (c: unknown) => unknown },
    ) => {
      await opts.beforeTransmit({
        identity: { model: 'Gated' },
        channelCount: 0,
        identityOnly: false,
      });
      return {};
    },
  ),
}));

let open = false;
const listeners = new Set<() => void>();
const gate = {
  identity: { firmware: 'v9' },
  canWrite: () => open,
  subscribe: (l: () => void) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};
const undo: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  open = false;
  undo.push(
    registerRadioWriteExtras({ matches: (id) => id === 'gated', createReviewGate: () => gate }),
    registerReviewSectionProvider({
      matches: (d) => d.modelIds.includes('GATED'),
      sections: (ctx) => [ctx.gate === gate ? 'has the gate' : 'has no gate'],
      pauseReasons: () => ['whole-load'],
    }),
  );
});
afterEach(() => {
  for (const f of undo.splice(0)) f();
  vi.useRealTimers();
});

async function toReview() {
  const { result } = renderHook(() =>
    useRadioWriteFlow({ build, egress, descriptor, activeProjectId: 'p1' }),
  );
  act(() => result.current.open({ codeplug: true, contacts: false, settings: false, keps: false }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(350);
    void result.current.actions.onConnectAndRead();
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(result.current.view.step).toBe('review');
  return result;
}
const write = (result: Awaited<ReturnType<typeof toReview>>) =>
  act(async () => {
    result.current.actions.onWrite();
    await vi.advanceTimersByTimeAsync(10);
  });

describe('useRadioWriteFlow: a radio with a Review gate', () => {
  it('keeps Write off until the gate opens, and lets go of it afterwards', async () => {
    const result = await toReview();
    expect(result.current.view.identity).toMatchObject({ model: 'Gated', firmware: 'v9' });
    expect(result.current.view.review?.writeDisabled).toBe(true);
    open = true;
    act(() => listeners.forEach((l) => l()));
    expect(result.current.view.review?.writeDisabled).toBe(false);
    expect(listeners.size).toBe(1);
    await write(result);
    expect(result.current.view.step).toBe('done');
  });

  it('asks again after a reconnect, whatever was answered before it', async () => {
    const result = await toReview();
    open = true;
    // Longer than this descriptor's session holds, so Write connects and reads again.
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    open = false;
    await write(result);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(result.current.view.step).toBe('review');
    expect(result.current.view.review?.writeDisabled).toBe(true);
  });

  it('adds what the radio takes from the build’s session to the codeplug it sends', async () => {
    const organisation = vi.fn(() => ({ flatOnly: true }) as object);
    undo.shift()!();
    undo.push(
      registerRadioWriteExtras({
        matches: (id) => id === 'gated',
        createReviewGate: () => gate,
        organisation,
      }),
    );
    const result = await toReview();
    open = true;
    await write(result);
    expect(organisation).toHaveBeenCalledWith('b1');
    expect(vi.mocked(uploadPreparedRadioWrite).mock.lastCall![3]).toMatchObject({
      organisation: { flatOnly: true },
    });
  });
});
