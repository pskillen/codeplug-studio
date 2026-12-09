import { afterEach, describe, expect, it, vi } from 'vitest';
import { RadioClosedError, RadioLinkAuthError } from '../../kit/errors.ts';
import { BLUETOOTH_OFF_MESSAGE } from '../featureDetect.ts';
import { bleUuid16, type BleLinkSpec } from './bleLinkSpec.ts';
import { requestWebBluetoothDevice, webBluetoothGattBackend } from './webBluetoothBackend.ts';

const base: BleLinkSpec = {
  id: 'a',
  requestFilters: [{ namePrefix: 'AA' }],
  serviceUuid: bleUuid16(0xffe0),
  writeCharacteristicUuid: bleUuid16(0xffe1),
  notifyCharacteristicUuid: bleUuid16(0xffe2),
  writeMode: 'with-response',
  chunkBytes: 20,
  interChunkDelayMs: 0,
  notifySettleMs: 0,
  maxWriteBytes: 64,
  pairing: 'none',
};
const other: BleLinkSpec = {
  ...base,
  id: 'b',
  requestFilters: [{ name: 'BB' }],
  serviceUuid: bleUuid16(0xfff0),
};

function stubNavigator(bluetooth: unknown) {
  vi.stubGlobal('navigator', { bluetooth });
}

afterEach(() => vi.unstubAllGlobals());

describe('requestWebBluetoothDevice', () => {
  it('unions filters and lists optionalServices', async () => {
    const requestDevice = vi.fn().mockResolvedValue({ id: 'd' });
    stubNavigator({ requestDevice, getAvailability: async () => true });
    const g = await requestWebBluetoothDevice([base, other]);
    expect(g.backend).toBe('web-bluetooth');
    expect(requestDevice).toHaveBeenCalledWith({
      filters: [{ namePrefix: 'AA' }, { name: 'BB' }],
      optionalServices: [base.serviceUuid, other.serviceUuid],
    });
  });

  it('accept-all', async () => {
    const requestDevice = vi.fn().mockResolvedValue({ id: 'd' });
    stubNavigator({ requestDevice, getAvailability: async () => true });
    await requestWebBluetoothDevice([{ ...base, requestFilters: 'accept-all' }, other]);
    expect(requestDevice).toHaveBeenCalledWith({
      acceptAllDevices: true,
      optionalServices: [base.serviceUuid, other.serviceUuid],
    });
  });

  it('Bluetooth off', async () => {
    const requestDevice = vi.fn();
    stubNavigator({ requestDevice, getAvailability: async () => false });
    await expect(requestWebBluetoothDevice([base])).rejects.toMatchObject({
      message: BLUETOOTH_OFF_MESSAGE,
    });
    expect(requestDevice).not.toHaveBeenCalled();
  });
});

describe('webBluetoothGattBackend', () => {
  function fakeDevice(opts: { hasService?: string; writeError?: Error; failChar?: string } = {}) {
    const calls: string[] = [];
    const listeners: Record<string, (ev: unknown) => void> = {};
    const mkChar = (name: string) => ({
      writeValueWithResponse: vi.fn(async () => {
        calls.push(`${name}.withResponse`);
        if (opts.writeError) throw opts.writeError;
      }),
      writeValueWithoutResponse: vi.fn(async () => {
        calls.push(`${name}.withoutResponse`);
      }),
      startNotifications: vi.fn(async () => {
        calls.push(`${name}.startNotifications`);
      }),
      addEventListener: (t: string, l: (ev: unknown) => void) => {
        listeners[t] = l;
      },
    });
    const w = mkChar('w');
    const n = mkChar('n');
    const server = {
      connected: true,
      connect: vi.fn(async () => {
        calls.push('connect');
        return server;
      }),
      disconnect: vi.fn(),
      getPrimaryService: vi.fn(async (u: string) => {
        calls.push(`service ${u}`);
        if (u !== opts.hasService) throw new Error('nope');
        return {
          getCharacteristic: async (c: string) => {
            calls.push(`char ${c}`);
            if (c === opts.failChar) throw new Error('no such characteristic');
            return c === base.writeCharacteristicUuid ? w : n;
          },
        };
      }),
    };
    const device = {
      id: 'd',
      gatt: server,
      addEventListener: (t: string, l: (ev: unknown) => void) => {
        listeners[t] = l;
      },
    } as unknown as BluetoothDevice;
    return { device, calls, listeners, w, n, server };
  }

  it('connects, tries specs in order, notifies, writes by mode', async () => {
    const f = fakeDevice({ hasService: other.serviceUuid });
    const conn = await webBluetoothGattBackend.connect(
      { backend: 'web-bluetooth', device: f.device },
      [base, other],
    );
    expect(conn.spec.id).toBe('b');
    expect(f.calls.slice(0, 4)).toEqual([
      'connect',
      `service ${base.serviceUuid}`,
      `service ${other.serviceUuid}`,
      `char ${other.writeCharacteristicUuid}`,
    ]);
    const got: number[][] = [];
    await conn.startNotifications((b) => got.push([...b]));
    f.listeners['characteristicvaluechanged']!({
      target: { value: new DataView(Uint8Array.of(9, 8).buffer) },
    });
    expect(got).toEqual([[9, 8]]);
    await conn.write(Uint8Array.of(1), true);
    await conn.write(Uint8Array.of(1), false);
    expect(f.calls.slice(-2)).toEqual(['w.withResponse', 'w.withoutResponse']);
  });

  it('a missing characteristic disconnects and throws RadioClosedError naming it', async () => {
    for (const failChar of [base.writeCharacteristicUuid, base.notifyCharacteristicUuid]) {
      const f = fakeDevice({ hasService: base.serviceUuid, failChar });
      const err = await webBluetoothGattBackend
        .connect({ backend: 'web-bluetooth', device: f.device }, [base])
        .catch((e) => e);
      expect(err).toBeInstanceOf(RadioClosedError);
      expect(err.message).toContain(failChar);
      expect(f.server.disconnect).toHaveBeenCalledTimes(1);
    }
  });

  it('maps an authentication NotAllowedError to RadioLinkAuthError', async () => {
    const err = new Error('GATT operation requires authentication');
    err.name = 'NotAllowedError';
    const f = fakeDevice({ hasService: base.serviceUuid, writeError: err });
    const conn = await webBluetoothGattBackend.connect(
      { backend: 'web-bluetooth', device: f.device },
      [base],
    );
    await expect(conn.write(Uint8Array.of(1), true)).rejects.toBeInstanceOf(RadioLinkAuthError);
  });
});
