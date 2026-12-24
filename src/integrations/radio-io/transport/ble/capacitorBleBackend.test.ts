import { describe, expect, it, vi } from 'vitest';
import { RadioClosedError, RadioLinkAuthError, RadioUnsupportedError } from '../../kit/errors.ts';
import { BLUETOOTH_OFF_MESSAGE } from '../featureDetect.ts';
import { openBlePipe } from './blePipe.ts';
import { bleUuid16, type BleLinkSpec, type GrantedBleDevice } from './bleLinkSpec.ts';
import {
  capacitorGattBackend,
  requestCapacitorBleDevice,
  type BleClientLike,
} from './capacitorBleBackend.ts';

const spec: BleLinkSpec = {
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
const device: GrantedBleDevice = { backend: 'capacitor-ble', deviceId: 'dev1', name: 'AA-1' };

function stub(overrides: Partial<BleClientLike> = {}) {
  const calls: string[] = [];
  let notify: ((v: DataView) => void) | undefined;
  let cut: ((id: string) => void) | undefined;
  const client = {
    initialize: vi.fn(async () => {
      calls.push('initialize');
    }),
    isEnabled: vi.fn(async () => true),
    requestDevice: vi.fn(async () => ({ deviceId: 'dev1', name: 'AA-1' })),
    connect: vi.fn(async (_id: string, cb?: (id: string) => void) => {
      calls.push('connect');
      cut = cb;
    }),
    getServices: vi.fn(async () => {
      calls.push('getServices');
      return [{ uuid: spec.serviceUuid.toUpperCase() }];
    }),
    startNotifications: vi.fn(
      async (_d: string, _s: string, _c: string, cb: (v: DataView) => void) => {
        calls.push('startNotifications');
        notify = cb;
      },
    ),
    write: vi.fn(async () => {
      calls.push('write');
    }),
    writeWithoutResponse: vi.fn(async () => {
      calls.push('writeWithoutResponse');
    }),
    disconnect: vi.fn(async () => {
      calls.push('disconnect');
    }),
    ...overrides,
  } satisfies BleClientLike;
  return {
    client,
    calls,
    push: (b: number[]) => notify?.(new DataView(new Uint8Array(b).buffer)),
    cut: () => cut?.('dev1'),
  };
}

describe('requestCapacitorBleDevice', () => {
  it('initialises once, never-for-location, and passes the filter', async () => {
    const s = stub();
    const g = await requestCapacitorBleDevice([spec], s.client);
    await requestCapacitorBleDevice([spec], s.client);
    expect(s.client.initialize).toHaveBeenCalledTimes(1);
    expect(s.client.initialize).toHaveBeenCalledWith({ androidNeverForLocation: true });
    expect(s.client.requestDevice).toHaveBeenCalledWith({
      namePrefix: 'AA',
      optionalServices: [spec.serviceUuid],
    });
    expect(g).toEqual(device);
  });

  it('Bluetooth off throws the exact message without scanning', async () => {
    const s = stub({ isEnabled: vi.fn(async () => false) });
    const err = await requestCapacitorBleDevice([spec], s.client).catch((e) => e);
    expect(err).toBeInstanceOf(RadioUnsupportedError);
    expect(err.message).toBe(BLUETOOTH_OFF_MESSAGE);
    expect(s.client.requestDevice).not.toHaveBeenCalled();
  });

  it('several service filters become the union; accept-all scans unfiltered', async () => {
    const s = stub();
    const a = { ...spec, requestFilters: [{ services: [bleUuid16(1)] }] };
    const b = {
      ...spec,
      serviceUuid: bleUuid16(0xfff0),
      requestFilters: [{ services: [bleUuid16(2)] }],
    };
    await requestCapacitorBleDevice([a, b], s.client);
    expect(s.client.requestDevice).toHaveBeenLastCalledWith({
      services: [bleUuid16(1), bleUuid16(2)],
      optionalServices: [a.serviceUuid, b.serviceUuid],
    });
    await requestCapacitorBleDevice([{ ...spec, requestFilters: 'accept-all' }], s.client);
    expect(s.client.requestDevice).toHaveBeenLastCalledWith({
      optionalServices: [spec.serviceUuid],
    });
  });
});

describe('requestCapacitorBleDevice with the Mini filters', () => {
  it('scans by the FFE0 service, not the name-only filter', async () => {
    const s = stub();
    // The Mini's filters (radios/uv5r-mini/bleLinks.ts), inlined: transport tests do not import radios/.
    const mini = {
      ...spec,
      requestFilters: [{ name: 'walkie-talkie' }, { services: [bleUuid16(0xffe0)] }],
      serviceUuid: bleUuid16(0xffe0),
    };
    await requestCapacitorBleDevice([mini], s.client);
    expect(s.client.requestDevice).toHaveBeenCalledWith({
      services: [bleUuid16(0xffe0)],
      optionalServices: [bleUuid16(0xffe0)],
    });
  });

  it('with no services anywhere, uses the first filter name', async () => {
    const s = stub();
    await requestCapacitorBleDevice(
      [{ ...spec, requestFilters: [{ name: 'X' }, { namePrefix: 'Y' }] }],
      s.client,
    );
    expect(s.client.requestDevice).toHaveBeenCalledWith({
      name: 'X',
      optionalServices: [spec.serviceUuid],
    });
  });
});

describe('capacitorGattBackend', () => {
  it('connect, service lookup, notifications, write in order', async () => {
    const s = stub();
    const conn = await capacitorGattBackend(s.client).connect(device, [spec]);
    await conn.startNotifications(() => undefined);
    await conn.write(new Uint8Array([1, 2]), true);
    expect(s.calls.filter((c) => c !== 'initialize')).toEqual([
      'connect',
      'getServices',
      'startNotifications',
      'write',
    ]);
  });

  it('honours with/without response', async () => {
    const s = stub();
    const conn = await capacitorGattBackend(s.client).connect(device, [spec]);
    await conn.write(new Uint8Array([1]), false);
    expect(s.client.writeWithoutResponse).toHaveBeenCalledTimes(1);
    expect(s.client.write).not.toHaveBeenCalled();
  });

  it('forwards the disconnect callback', async () => {
    const s = stub();
    const conn = await capacitorGattBackend(s.client).connect(device, [spec]);
    const cb = vi.fn();
    conn.onDisconnect(cb);
    s.cut();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('maps an auth-shaped write failure to RadioLinkAuthError, others pass through', async () => {
    const s = stub({
      write: vi.fn(async () => {
        throw new Error('Insufficient authentication');
      }),
    });
    const conn = await capacitorGattBackend(s.client).connect(device, [spec]);
    await expect(conn.write(new Uint8Array([1]), true)).rejects.toBeInstanceOf(RadioLinkAuthError);
    const s2 = stub({
      write: vi.fn(async () => {
        throw new Error('Writing characteristic failed.');
      }),
    });
    const conn2 = await capacitorGattBackend(s2.client).connect(device, [spec]);
    await expect(conn2.write(new Uint8Array([1]), true)).rejects.toThrow(
      'Writing characteristic failed.',
    );
  });

  it('missing service disconnects and throws RadioClosedError', async () => {
    const s = stub({ getServices: vi.fn(async () => [{ uuid: bleUuid16(0x1800) }]) });
    await expect(capacitorGattBackend(s.client).connect(device, [spec])).rejects.toBeInstanceOf(
      RadioClosedError,
    );
    expect(s.client.disconnect).toHaveBeenCalledWith('dev1');
  });

  // The plugin's own Android rejections (Device.kt).
  it.each([
    'Connection timeout.',
    'Connection failed with GATT_ERROR (133).',
    'Service discovery failed.',
    'Starting service discovery failed.',
    'Starting requestMtu failed.',
  ])('a rejected connect (%s) throws RadioClosedError with the cause', async (text) => {
    const cause = new Error(text);
    const s = stub({
      connect: vi.fn(async () => {
        throw cause;
      }),
    });
    const err = await capacitorGattBackend(s.client)
      .connect(device, [spec])
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioClosedError);
    expect((err as Error).message).toBe(`Could not connect over Bluetooth: ${text}`);
    expect((err as Error).cause).toBe(cause);
  });

  it('a rejected connect with Bluetooth off says so, not a dropped link', async () => {
    const s = stub({
      isEnabled: vi.fn(async () => false),
      connect: vi.fn(async () => {
        throw new Error('Connection timeout.');
      }),
    });
    const err = await capacitorGattBackend(s.client)
      .connect(device, [spec])
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioUnsupportedError);
    expect((err as Error).message).toBe(BLUETOOTH_OFF_MESSAGE);
  });

  it('a refused permission or a cancelled pairing is passed on as it is', async () => {
    const denied = new Error('Permission denied.');
    const s = stub({
      initialize: vi.fn(async () => {
        throw denied;
      }),
    });
    await expect(capacitorGattBackend(s.client).connect(device, [spec])).rejects.toBe(denied);
    const cancelled = new Error('Pairing request was cancelled by the user.');
    const s2 = stub();
    const client = {
      ...s2.client,
      createBond: vi.fn(async () => {
        throw cancelled;
      }),
    };
    await expect(
      capacitorGattBackend(client).connect(device, [{ ...spec, pairing: 'passkey' }]),
    ).rejects.toBe(cancelled);
    expect(client.connect).not.toHaveBeenCalled();
  });

  it('a failed service listing disconnects and throws RadioClosedError', async () => {
    const s = stub({
      getServices: vi.fn(async () => {
        throw new Error('boom');
      }),
    });
    await expect(capacitorGattBackend(s.client).connect(device, [spec])).rejects.toBeInstanceOf(
      RadioClosedError,
    );
    expect(s.client.disconnect).toHaveBeenCalledWith('dev1');
  });

  it('bonds first for a passkey spec when the plugin offers it', async () => {
    const createBond = vi.fn(async () => undefined);
    const s = stub({ createBond });
    await capacitorGattBackend(s.client).connect(device, [{ ...spec, pairing: 'passkey' }]);
    expect(createBond).toHaveBeenCalledWith('dev1');
  });

  it('rejects a Web Bluetooth device', async () => {
    const s = stub();
    await expect(
      capacitorGattBackend(s.client).connect(
        { backend: 'web-bluetooth', device: {} as BluetoothDevice },
        [spec],
      ),
    ).rejects.toBeInstanceOf(RadioUnsupportedError);
  });

  it('a BlePipe does one round trip', async () => {
    let push: (b: number[]) => void = () => undefined;
    const s = stub({
      write: vi.fn(async () => {
        push([9, 8, 7]);
      }),
    });
    push = s.push;
    const pipe = await openBlePipe(capacitorGattBackend(s.client), device, [spec]);
    await pipe.write(new Uint8Array([1]));
    expect([...(await pipe.readExact(3, 500))]).toEqual([9, 8, 7]);
    await pipe.close();
  });
});
