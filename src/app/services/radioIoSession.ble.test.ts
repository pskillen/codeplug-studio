import { describe, expect, it, vi } from 'vitest';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import * as radioIo from '@integrations/radio-io/index.ts';
import { RadioTimeoutError } from '@integrations/radio-io/kit/errors.ts';
import { UV5R_MINI_DESCRIPTOR } from '@integrations/radio-io/radios/uv5r-mini/descriptor.ts';
import { UV5R_MINI_FFE0_LINK } from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import { FAKE_DEVICE } from '@integrations/radio-io/transport/ble/__fixtures__/fakeGattBackend.ts';
import {
  capturedViaForPipe,
  grantRadioLink,
  hydrationCapturedViaForPipe,
  openRadioSessionForEgress,
} from './radioIoSession.ts';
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
