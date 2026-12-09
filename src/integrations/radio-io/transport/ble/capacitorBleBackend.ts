/** Capacitor BLE (`@capacitor-community/bluetooth-le`) backend for the radio-neutral BLE pipe, for the Android app. */

import { RadioClosedError, RadioLinkAuthError, RadioUnsupportedError } from '../../kit/errors.ts';
import { BLUETOOTH_OFF_MESSAGE } from '../featureDetect.ts';
import type { GattBackend, GattBackendConnection } from './blePipe.ts';
import {
  bleLinkAuthMessage,
  type BleLinkSpec,
  type BleRequestFilter,
  type GrantedBleDevice,
} from './bleLinkSpec.ts';

/** The subset of the plugin's `BleClient` this backend calls. Tests pass a stub. */
export interface BleClientLike {
  initialize(options?: { androidNeverForLocation?: boolean }): Promise<void>;
  isEnabled(): Promise<boolean>;
  requestDevice(options?: {
    services?: string[];
    name?: string;
    namePrefix?: string;
    optionalServices?: string[];
  }): Promise<{ deviceId: string; name?: string }>;
  connect(deviceId: string, onDisconnect?: (deviceId: string) => void): Promise<void>;
  createBond?(deviceId: string): Promise<void>;
  getServices(deviceId: string): Promise<readonly { uuid: string }[]>;
  startNotifications(
    deviceId: string,
    service: string,
    characteristic: string,
    callback: (value: DataView) => void,
  ): Promise<void>;
  write(deviceId: string, service: string, characteristic: string, value: DataView): Promise<void>;
  writeWithoutResponse(
    deviceId: string,
    service: string,
    characteristic: string,
    value: DataView,
  ): Promise<void>;
  disconnect(deviceId: string): Promise<void>;
}

/** The real plugin, loaded on first use so tests and the web build never touch native code. */
async function realClient(): Promise<BleClientLike> {
  const { BleClient } = await import('@capacitor-community/bluetooth-le');
  return BleClient as unknown as BleClientLike;
}

const initialised = new WeakSet<object>();

async function ready(client: BleClientLike): Promise<void> {
  if (initialised.has(client)) return;
  await client.initialize({ androidNeverForLocation: true });
  initialised.add(client);
}

/**
 * The plugin takes one filter set, not a list. When any spec filter names services, scan with the union of those
 * services (name-only filters are dropped: a scan by service still finds a radio that matches by name, and a scan
 * by name alone could miss one whose service is the real identity). With no services anywhere, the first filter's
 * name / namePrefix is used; accept-all scans unfiltered (the operator still picks from a list).
 */
function scanFilter(specs: readonly BleLinkSpec[]): {
  services?: string[];
  name?: string;
  namePrefix?: string;
} {
  if (specs.some((s) => s.requestFilters === 'accept-all')) return {};
  const filters = specs.flatMap((s) => s.requestFilters as readonly BleRequestFilter[]);
  const services = [...new Set(filters.flatMap((f) => f.services ?? []))];
  if (services.length > 0) return { services };
  const f = filters[0];
  if (!f) return {};
  return {
    ...(f.name !== undefined ? { name: f.name } : {}),
    ...(f.namePrefix !== undefined ? { namePrefix: f.namePrefix } : {}),
  };
}

/** Ask the operator to pick a device. Must run inside a user gesture. */
export async function requestCapacitorBleDevice(
  specs: readonly BleLinkSpec[],
  client?: BleClientLike,
): Promise<GrantedBleDevice> {
  const c = client ?? (await realClient());
  await ready(c);
  if (!(await c.isEnabled())) throw new RadioUnsupportedError(BLUETOOTH_OFF_MESSAGE);
  const optionalServices = [...new Set(specs.map((s) => s.serviceUuid))];
  const dev = await c.requestDevice({ ...scanFilter(specs), optionalServices });
  return {
    backend: 'capacitor-ble',
    deviceId: dev.deviceId,
    ...(dev.name !== undefined ? { name: dev.name } : {}),
  };
}

/**
 * The plugin reports a failed write as "Writing characteristic failed." with no status code, so an authentication
 * failure cannot be told from other failures by code; match the words Android and radios use when they do appear.
 */
function isAuthFailure(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return /authenticat|encrypt|insufficient|not paired|bond|pairing/i.test(msg);
}

const toView = (chunk: Uint8Array): DataView =>
  new DataView(chunk.buffer as ArrayBuffer, chunk.byteOffset, chunk.byteLength);

/** The Capacitor BLE {@link GattBackend}. Pass a client only in tests. */
export function capacitorGattBackend(client?: BleClientLike): GattBackend {
  return {
    async connect(granted: GrantedBleDevice, specs): Promise<GattBackendConnection> {
      if (granted.backend !== 'capacitor-ble') {
        throw new RadioUnsupportedError('Not a Capacitor Bluetooth device.');
      }
      const c = client ?? (await realClient());
      await ready(c);
      const { deviceId } = granted;
      let disconnectCb: (() => void) | undefined;
      let dropped = false;
      await c.connect(deviceId, () => {
        dropped = true;
        disconnectCb?.();
      });
      let services: string[];
      try {
        services = (await c.getServices(deviceId)).map((s) => s.uuid.toLowerCase());
      } catch (err) {
        try {
          await c.disconnect(deviceId);
        } catch {
          /* already gone */
        }
        throw new RadioClosedError("Could not read the radio's Bluetooth services.", {
          cause: err,
        });
      }
      const spec = specs.find((s) => services.includes(s.serviceUuid.toLowerCase()));
      if (!spec) {
        try {
          await c.disconnect(deviceId);
        } catch {
          /* already gone */
        }
        throw new RadioClosedError('The radio does not offer the expected Bluetooth service.');
      }
      // Bond only once the service lookup matched a passkey spec: a pairing: 'none' radio is never bonded.
      if (spec.pairing === 'passkey' && c.createBond) {
        try {
          await c.createBond(deviceId);
        } catch {
          try {
            await c.disconnect(deviceId);
          } catch {
            /* already gone */
          }
          throw new RadioLinkAuthError(bleLinkAuthMessage(spec));
        }
      }
      return {
        spec,
        async write(chunk, withResponse) {
          try {
            const send = withResponse ? c.write : c.writeWithoutResponse;
            await send.call(
              c,
              deviceId,
              spec.serviceUuid,
              spec.writeCharacteristicUuid,
              toView(chunk),
            );
          } catch (err) {
            if (isAuthFailure(err)) throw new RadioLinkAuthError(bleLinkAuthMessage(spec));
            throw err;
          }
        },
        async startNotifications(onNotify) {
          try {
            await c.startNotifications(
              deviceId,
              spec.serviceUuid,
              spec.notifyCharacteristicUuid,
              (v) =>
                onNotify(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength))),
            );
          } catch (err) {
            if (isAuthFailure(err)) throw new RadioLinkAuthError(bleLinkAuthMessage(spec));
            throw err;
          }
        },
        onDisconnect(cb) {
          disconnectCb = cb;
          if (dropped) cb();
        },
        async disconnect() {
          await c.disconnect(deviceId);
        },
      };
    },
  };
}
