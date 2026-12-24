import { afterEach, describe, expect, it, vi } from 'vitest';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import * as radioIo from '@integrations/radio-io/index.ts';
import { RadioClosedError, RadioTimeoutError } from '@integrations/radio-io/kit/errors.ts';
import { UV5R_MINI_DESCRIPTOR } from '@integrations/radio-io/radios/uv5r-mini/descriptor.ts';
import { UV5R_MINI_FFE0_LINK } from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import { FAKE_DEVICE } from '@integrations/radio-io/transport/ble/__fixtures__/fakeGattBackend.ts';
import {
  capturedViaForPipe,
  grantRadioLink,
  hydrationCapturedViaForPipe,
  openRadioSessionAfterRestart,
  openRadioSessionForEgress,
  BLE_RESTART_RETRY_MS,
  BLE_RESTART_WAIT_MS,
} from './radioIoSession.ts';
import { openBlePipe } from '@integrations/radio-io/transport/ble/blePipe.ts';
import {
  capacitorGattBackend,
  type BleClientLike,
} from '@integrations/radio-io/transport/ble/capacitorBleBackend.ts';
import { resolveRadioBleChoiceGate } from './radioLinkGate.ts';

const SPECS = [UV5R_MINI_FFE0_LINK];

function fakePipe() {
  return {
    link: { kind: 'ble' as const, spec: UV5R_MINI_FFE0_LINK },
    write: vi.fn(),
    readExact: vi.fn(),
    flush: vi.fn(),
    close: vi.fn(async () => undefined),
  };
}

describe('Bluetooth link grant and open', () => {
  it('grants through the Web Bluetooth chooser with the descriptor specs', async () => {
    const spy = vi.spyOn(radioIo, 'requestWebBluetoothDevice').mockResolvedValue(FAKE_DEVICE);
    const granted = await grantRadioLink('ble', UV5R_MINI_DESCRIPTOR);
    expect(spy).toHaveBeenCalledWith(UV5R_MINI_DESCRIPTOR.bleLinks);
    expect(granted).toEqual({ transport: 'ble', device: FAKE_DEVICE, specs: SPECS });
    spy.mockRestore();
  });

  it('uses the Capacitor chooser in the Android app', async () => {
    const cap = vi.spyOn(radioIo, 'isCapacitorBleSupported').mockReturnValue(true);
    const spy = vi.spyOn(radioIo, 'requestCapacitorBleDevice').mockResolvedValue(FAKE_DEVICE);
    await grantRadioLink('ble', UV5R_MINI_DESCRIPTOR);
    expect(spy).toHaveBeenCalledWith(UV5R_MINI_DESCRIPTOR.bleLinks);
    spy.mockRestore();
    cap.mockRestore();
  });

  it('refuses a Bluetooth grant for a radio without links', async () => {
    await expect(grantRadioLink('ble', { label: 'X' })).rejects.toThrow(/no Bluetooth link/);
  });

  it('a BLE open makes one attempt and a failed handshake has no baud wording', async () => {
    const pipe = fakePipe();
    const openSpy = vi.spyOn(radioIo, 'openBleLink').mockResolvedValue(pipe as never);
    const connect = vi.fn(async () => {
      throw new RadioTimeoutError('no answer');
    });
    const listSpy = vi.spyOn(radioIo, 'listDescriptorsForProfile').mockReturnValue([
      {
        ...UV5R_MINI_DESCRIPTOR,
        protocolFactory: () => ({ connect }) as never,
      },
    ]);
    const { egress } = newRadioBuildForProfile('p1', 'radio-io-uv5r-mini');
    await expect(
      openRadioSessionForEgress(egress, {
        grantedPort: { transport: 'ble', device: FAKE_DEVICE, specs: SPECS },
        purpose: 'read',
      }),
    ).rejects.toThrow('no answer');
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(pipe.close).toHaveBeenCalled();
    try {
      await openRadioSessionForEgress(egress, {
        grantedPort: { transport: 'ble', device: FAKE_DEVICE, specs: SPECS },
      });
    } catch (e) {
      expect((e as Error).message).not.toContain('tried baud');
    }
    openSpy.mockRestore();
    listSpy.mockRestore();
  });

  it('capturedVia follows the pipe link', () => {
    const ble = { link: { kind: 'ble' as const, spec: UV5R_MINI_FFE0_LINK } };
    expect(capturedViaForPipe(ble)).toBe('web-bluetooth');
    expect(hydrationCapturedViaForPipe(ble)).toBe('ble');
    expect(capturedViaForPipe({})).toBe('web-serial');
    expect(hydrationCapturedViaForPipe({})).toBe('web-serial');
    const cap = vi.spyOn(radioIo, 'isCapacitorBleSupported').mockReturnValue(true);
    expect(capturedViaForPipe(ble)).toBe('android-ble');
    cap.mockRestore();
    const usb = vi.spyOn(radioIo, 'isCapacitorSerialSupported').mockReturnValue(true);
    expect(capturedViaForPipe({})).toBe('android-usb-serial');
    usb.mockRestore();
  });
});

describe('resolveRadioBleChoiceGate', () => {
  it('hides without links, hides on prod, shows with developer mode and on other builds', () => {
    expect(resolveRadioBleChoiceGate({}, { buildEnv: 'dev' })).toBe('hidden');
    expect(
      resolveRadioBleChoiceGate(UV5R_MINI_DESCRIPTOR, { buildEnv: 'prod', developerMode: false }),
    ).toBe('hidden');
    expect(
      resolveRadioBleChoiceGate(UV5R_MINI_DESCRIPTOR, { buildEnv: 'prod', developerMode: true }),
    ).toBe('allowed');
    for (const env of ['next', 'dev', 'staging']) {
      expect(
        resolveRadioBleChoiceGate(UV5R_MINI_DESCRIPTOR, { buildEnv: env, developerMode: false }),
      ).toBe('allowed');
    }
    expect(
      resolveRadioBleChoiceGate(
        { bleLinks: [{ ...UV5R_MINI_FFE0_LINK, prodDisabled: false }] },
        { buildEnv: 'prod', developerMode: false },
      ),
    ).toBe('allowed');
  });
});

describe('openRadioSessionAfterRestart', () => {
  const grant = { transport: 'ble' as const, device: FAKE_DEVICE, specs: SPECS };
  const { egress } = newRadioBuildForProfile('p1', 'radio-io-uv5r-mini');

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function stubOpen(connect: () => Promise<void>) {
    const openSpy = vi
      .spyOn(radioIo, 'openBleLink')
      .mockImplementation(async () => fakePipe() as never);
    vi.spyOn(radioIo, 'listDescriptorsForProfile').mockReturnValue([
      { ...UV5R_MINI_DESCRIPTOR, protocolFactory: () => ({ connect }) as never },
    ]);
    return openSpy;
  }

  it('retries while the radio restarts, reports the wait, then succeeds', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const openSpy = stubOpen(async () => {
      calls += 1;
      if (calls < 3) throw new RadioClosedError();
    });
    const onProgress = vi.fn();
    const result = await (async () => {
      const p = openRadioSessionAfterRestart(egress, grant, { purpose: 'read', onProgress });
      await vi.advanceTimersByTimeAsync(BLE_RESTART_RETRY_MS * 2);
      return p;
    })();
    expect(result.session).toBeTruthy();
    expect(openSpy).toHaveBeenCalledTimes(3);
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ waiting: true, max: 20, msg: 'Waiting for the radio to restart…' }),
    );
  });

  it('keeps trying through the Android backend while its connect is rejected', async () => {
    vi.useFakeTimers();
    let attempts = 0;
    const client = {
      initialize: async () => undefined,
      isEnabled: async () => true,
      connect: async () => {
        attempts += 1;
        if (attempts < 3) throw new Error('Connection timeout.');
      },
      getServices: async () => [{ uuid: UV5R_MINI_FFE0_LINK.serviceUuid }],
      startNotifications: async () => undefined,
      disconnect: async () => undefined,
    } as unknown as BleClientLike;
    vi.spyOn(radioIo, 'openBleLink').mockImplementation(() =>
      openBlePipe(
        capacitorGattBackend(client),
        { backend: 'capacitor-ble', deviceId: 'dev1' },
        SPECS,
      ),
    );
    vi.spyOn(radioIo, 'listDescriptorsForProfile').mockReturnValue([
      { ...UV5R_MINI_DESCRIPTOR, protocolFactory: () => ({ connect: vi.fn() }) as never },
    ]);
    const p = openRadioSessionAfterRestart(egress, grant, { purpose: 'read' });
    const settled = expect(p).resolves.toBeTruthy();
    await vi.advanceTimersByTimeAsync(BLE_RESTART_RETRY_MS * 3);
    await settled;
    expect(attempts).toBe(3);
  });

  it('gives up after the wait and throws the last error', async () => {
    vi.useFakeTimers();
    const openSpy = stubOpen(async () => {
      throw new RadioTimeoutError('still down');
    });
    const started = Date.now();
    const p = openRadioSessionAfterRestart(egress, grant, { purpose: 'read' });
    let gaveUpAt = 0;
    const settled = expect(
      p.catch((err: unknown) => {
        gaveUpAt = Date.now();
        throw err;
      }),
    ).rejects.toThrow('still down');
    await vi.advanceTimersByTimeAsync(BLE_RESTART_WAIT_MS + BLE_RESTART_RETRY_MS);
    await settled;
    // It kept retrying until the wait ran out (to BLE_RESTART_WAIT_MS on the fake clock), not once.
    expect(openSpy.mock.calls.length).toBeGreaterThan(1);
    expect(gaveUpAt - started).toBeGreaterThanOrEqual(BLE_RESTART_WAIT_MS - BLE_RESTART_RETRY_MS);
    expect(gaveUpAt - started).toBeLessThanOrEqual(BLE_RESTART_WAIT_MS);
  });

  it('does not retry an error that is not a restart symptom, and abort stops the wait', async () => {
    const openSpy = stubOpen(async () => {
      throw new Error('bad');
    });
    await expect(openRadioSessionAfterRestart(egress, grant, {})).rejects.toThrow('bad');
    expect(openSpy).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    stubOpen(async () => {
      throw new RadioClosedError();
    });
    const ac = new AbortController();
    const p = openRadioSessionAfterRestart(egress, grant, { signal: ac.signal });
    const settled = expect(p).rejects.toBeDefined();
    await vi.advanceTimersByTimeAsync(10);
    ac.abort();
    await settled;
  });

  it('a serial grant opens once through the normal path', async () => {
    const connect = vi.fn(async () => undefined);
    vi.spyOn(radioIo, 'listDescriptorsForProfile').mockReturnValue([
      { ...UV5R_MINI_DESCRIPTOR, protocolFactory: () => ({ connect }) as never },
    ]);
    const openSerial = vi
      .spyOn(radioIo, 'openWebSerialPipe')
      .mockResolvedValue(fakePipe() as never);
    await openRadioSessionAfterRestart(
      egress,
      { transport: 'web', port: {} as never },
      { purpose: 'read' },
    );
    expect(openSerial).toHaveBeenCalledTimes(1);
  });
});
