/** What a try says when it fails in the upload handshake, before any data, with the real services and a simulated radio. */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newChannel, newRadioBuildForProfile } from '@core/domain/factories.ts';
import * as radioIo from '@integrations/radio-io/index.ts';
import { RadioClosedError, RadioTimeoutError } from '@integrations/radio-io/kit/errors.ts';
import type { BytePipe } from '@integrations/radio-io/types.ts';
import { UV5R_MINI_LAYOUT as layout } from '@integrations/radio-io/radios/uv17pro-family/layout.ts';
import { Uv17ProProtocol } from '@integrations/radio-io/radios/uv17pro-family/protocol.ts';
import { createFakeMiniGatt } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/fakeMiniGatt.ts';
import { FakeMiniRadio } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/fakeMiniRadio.ts';
import { createRealisticPriorImage } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/realisticPriorImage.ts';
import { UV5R_MINI_FFE0_LINK } from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import { UV5R_MINI_DESCRIPTOR } from '@integrations/radio-io/radios/uv5r-mini/descriptor.ts';
import { openBlePipe } from '@integrations/radio-io/transport/ble/blePipe.ts';
import { FAKE_DEVICE } from '@integrations/radio-io/transport/ble/__fixtures__/fakeGattBackend.ts';
import { useRadioWriteFlow } from './useRadioWriteFlow.tsx';

vi.mock('../../../state/persistence.ts', () => ({
  persistence: { listSatellites: vi.fn(async () => []) },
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
  })),
}));

const CODEPLUG = { codeplug: true, contacts: false, settings: false, keps: false };
type Failure = 'link lost' | 'no answer';

let radio: FakeMiniRadio;
let failUploadHandshake: Failure | null;
let dropAtFrame: number | null;

beforeEach(() => {
  radio = new FakeMiniRadio();
  failUploadHandshake = null;
  dropAtFrame = null;
  const prior = createRealisticPriorImage();
  let packed = 0;
  layout.memStarts.forEach((start, i) => {
    radio.flash.set(prior.subarray(packed, packed + layout.memSizes[i]!), start);
    packed += layout.memSizes[i]!;
  });
  const upload = Uv17ProProtocol.prototype.upload;
  vi.spyOn(Uv17ProProtocol.prototype, 'upload').mockImplementation(async function (
    this: Uv17ProProtocol,
    ...args
  ) {
    const failure = failUploadHandshake;
    failUploadHandshake = null;
    if (failure) {
      // As after a long stop on Review: the radio's session has ended, so upload() handshakes again before the first W.
      const self = this as unknown as { lastExchangeAt: number; pipe: BytePipe };
      self.lastExchangeAt = Date.now() - 60_000;
      const fails =
        failure === 'link lost'
          ? { write: () => Promise.reject(new RadioClosedError()) }
          : {
              write: () => Promise.resolve(),
              readExact: () => Promise.reject(new RadioTimeoutError()),
            };
      self.pipe = Object.assign(Object.create(self.pipe) as BytePipe, fails);
    }
    return upload.apply(this, args);
  });
  const write = radio.write.bind(radio);
  vi.spyOn(radio, 'write').mockImplementation(async (data) => {
    if (data[0] === 0x57 && radio.wAddresses().length === dropAtFrame) {
      dropAtFrame = null;
      throw new RadioClosedError('gone');
    }
    await write(data);
  });
  vi.spyOn(radioIo, 'openBleLink').mockImplementation((device) =>
    openBlePipe(createFakeMiniGatt(radio), device, [UV5R_MINI_FFE0_LINK], { interChunkDelayMs: 0 }),
  );
  vi.spyOn(radioIo, 'requestWebBluetoothDevice').mockResolvedValue(FAKE_DEVICE);
  vi.spyOn(radioIo, 'requestWebSerialPort').mockResolvedValue({} as never);
  vi.spyOn(radioIo, 'openWebSerialPipe').mockImplementation(async () => radio);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function mount(link: 'ble' | 'serial') {
  const { build, egress } = newRadioBuildForProfile('p1', 'radio-io-uv5r-mini');
  const { result } = renderHook(() =>
    useRadioWriteFlow({
      build,
      egress,
      descriptor: UV5R_MINI_DESCRIPTOR,
      activeProjectId: 'p1',
      link,
    }),
  );
  act(() => result.current.open(CODEPLUG));
  return result;
}

/** One try, through Review when it gets there, up to its error. */
async function failedTry(result: ReturnType<typeof mount>, start: () => void) {
  await act(async () => start());
  await waitFor(
    () => {
      const { step, errorOutcome } = result.current.view;
      expect(step === 'review' || errorOutcome !== null).toBe(true);
    },
    { timeout: 20_000 },
  );
  if (result.current.view.step === 'review') {
    await act(async () => result.current.actions.onWrite());
  }
  await waitFor(() => expect(result.current.view.errorOutcome).not.toBeNull(), {
    timeout: 20_000,
  });
  return result.current.view.errorOutcome!;
}

describe.each(['ble', 'serial'] as const)('%s', (link) => {
  describe.each(['link lost', 'no answer'] as const)('%s at the upload handshake', (failure) => {
    it('after a write that stopped part way: names that write', async () => {
      const result = mount(link);
      dropAtFrame = 20;
      const first = await failedTry(result, () => result.current.actions.onConnectAndRead());
      expect(first.sent).toBe('may-hold-part');
      expect(result.current.view.earlierTryStopped).toBe(true);

      failUploadHandshake = failure;
      const retry = await failedTry(result, () => result.current.actions.onRetry());
      expect(failUploadHandshake).toBeNull();
      expect(radio.wAddresses()).toHaveLength(20);
      expect(retry.message).toMatch(
        /This try sent nothing, but the radio may still hold part of the earlier write\. Reconnect and write again\.$/,
      );
      expect(`${retry.message}\n${retry.debugText}`).not.toMatch(/nothing was/i);
      expect(result.current.view.earlierTryStopped).toBe(true);
    }, 60_000);

    it('on the first try: nothing was sent, and nothing is remembered', async () => {
      const result = mount(link);
      failUploadHandshake = failure;
      const first = await failedTry(result, () => result.current.actions.onConnectAndRead());
      expect(failUploadHandshake).toBeNull();
      expect(radio.wAddresses()).toHaveLength(0);
      expect(first.sent).toBe('nothing-sent');
      expect(result.current.view.earlierTryStopped).toBe(false);

      vi.spyOn(radioIo, link === 'ble' ? 'openBleLink' : 'openWebSerialPipe').mockRejectedValueOnce(
        new RadioClosedError(),
      );
      const second = await failedTry(result, () => result.current.actions.onRetry());
      expect(second.sent).toBe('nothing-sent');
      expect(second.message).not.toMatch(/earlier/);
    }, 60_000);
  });
});
