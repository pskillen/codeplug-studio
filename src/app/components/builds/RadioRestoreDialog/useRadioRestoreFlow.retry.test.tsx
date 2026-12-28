/** Restore again after a Restore stops part way, with the real services against a simulated radio. */

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import * as radioIo from '@integrations/radio-io/index.ts';
import { RadioClosedError } from '@integrations/radio-io/kit/errors.ts';
import { createFakeMiniGatt } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/fakeMiniGatt.ts';
import { FakeMiniRadio } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/fakeMiniRadio.ts';
import { UV5R_MINI_FFE0_LINK } from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import { UV5R_MINI_DESCRIPTOR } from '@integrations/radio-io/radios/uv5r-mini/descriptor.ts';
import { openBlePipe } from '@integrations/radio-io/transport/ble/blePipe.ts';
import { FAKE_DEVICE } from '@integrations/radio-io/transport/ble/__fixtures__/fakeGattBackend.ts';
import { backupLiveRadioSession } from '../../../services/radioBackupRestore.ts';
import { closeRadioSession, openRadioSessionForEgress } from '../../../services/radioIoSession.ts';
import { useRadioRestoreFlow } from './useRadioRestoreFlow.ts';

let radio: FakeMiniRadio;
let chooser: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  radio = new FakeMiniRadio();
  vi.spyOn(radioIo, 'openBleLink').mockImplementation((device) =>
    openBlePipe(createFakeMiniGatt(radio), device, [UV5R_MINI_FFE0_LINK], { interChunkDelayMs: 0 }),
  );
  chooser = vi.spyOn(radioIo, 'requestWebBluetoothDevice').mockResolvedValue(FAKE_DEVICE);
  vi.spyOn(radioIo, 'requestWebSerialPort').mockResolvedValue({} as never);
  vi.spyOn(radioIo, 'openWebSerialPipe').mockImplementation(async () => radio);
});
afterEach(() => vi.restoreAllMocks());

describe.each(['radio-io-uv5r-mini', 'radio-io-uv5r-mini-mm9pdy'])('%s', (profileId) => {
  it.each(['ble', 'serial'] as const)(
    '%s: Restore again reconnects, goes back to Review and sends every frame',
    async (link) => {
      const { egress } = newRadioBuildForProfile('p1', profileId);
      const { session } = await openRadioSessionForEgress(egress, { link, purpose: 'read' });
      const backup = await backupLiveRadioSession(session, {});
      await closeRadioSession(session);
      chooser.mockClear();

      const write = radio.write.bind(radio);
      let drop = true;
      vi.spyOn(radio, 'write').mockImplementation(async (data) => {
        if (drop && data[0] === 0x57 && radio.wAddresses().length === 50) {
          drop = false;
          throw new RadioClosedError('gone');
        }
        await write(data);
      });

      const { result } = renderHook(() =>
        useRadioRestoreFlow({ egress, descriptor: UV5R_MINI_DESCRIPTOR, profileId }),
      );
      const regions = backup.manifest.regions
        .filter((r) => r.restoreRole === 'restorable')
        .map((r) => r.id);
      act(() => result.current.open({ ...backup, source: 'file' }, regions, link));
      await waitFor(() => expect(result.current.view.step).toBe('review'), { timeout: 20_000 });
      await act(async () => result.current.actions.onRestore());
      await waitFor(() => expect(result.current.view.errorOutcome).not.toBeNull(), {
        timeout: 20_000,
      });
      expect(result.current.view.retryLabel).toBe('Restore again');

      const sent = radio.wAddresses().length;
      const open = vi.spyOn(radioIo, link === 'ble' ? 'openBleLink' : 'openWebSerialPipe');
      for (const failure of [
        new RadioClosedError('no link'),
        Object.assign(new Error('x'), { name: 'NotFoundError' }),
      ]) {
        open.mockClear();
        open.mockRejectedValueOnce(failure);
        await act(async () => {
          result.current.actions.onRetry();
          result.current.actions.onRetry();
        });
        await waitFor(() => expect(result.current.view.errorOutcome).not.toBeNull());
        expect(open).toHaveBeenCalledTimes(1);
        expect(result.current.view.errorOutcome).toMatchObject({
          kind: 'error',
          sent: 'may-hold-part',
          message: expect.stringMatching(
            /This try sent nothing, but the radio may still hold part of the earlier restore\. Reconnect and restore again\.$/,
          ),
        });
        expect(result.current.view.errorOutcome?.message).not.toMatch(/nothing was/i);
        expect(result.current.view.retryLabel).toBe('Reconnect and try again');
      }
      expect(radio.wAddresses()).toHaveLength(sent);

      await act(async () => result.current.actions.onRetry());
      await waitFor(() => expect(result.current.view.step).toBe('review'), { timeout: 20_000 });
      expect(result.current.view.errorOutcome).toBeNull();
      expect(result.current.view.earlierTryStopped).toBe(true);
      await act(async () => result.current.actions.onRestore());
      await waitFor(() => expect(['restart', 'done']).toContain(result.current.view.step), {
        timeout: 20_000,
      });
      expect(result.current.view.earlierTryStopped).toBe(false);
      expect(radio.wAddresses().length - sent).toBeGreaterThan(sent);
      expect(chooser).toHaveBeenCalledTimes(link === 'ble' ? 1 : 0);
    },
    60_000,
  );
});
