/** Web Bluetooth (Chrome / Edge) backend for the radio-neutral BLE pipe. */

import { RadioClosedError, RadioLinkAuthError, RadioUnsupportedError } from '../../kit/errors.ts';
import { BLUETOOTH_OFF_MESSAGE, getRadioBleUnsupportedMessage } from '../featureDetect.ts';
import type { GattBackend, GattBackendConnection } from './blePipe.ts';
import {
  bleLinkAuthMessage,
  type BleLinkSpec,
  type BleRequestFilter,
  type GrantedBleDevice,
} from './bleLinkSpec.ts';

/**
 * Ask the operator to pick a device. Must run inside a user gesture. Filters are the union of the specs' filters,
 * or accept-all when any spec asks for it; every spec's service is requested as optional.
 */
export async function requestWebBluetoothDevice(
  specs: readonly BleLinkSpec[],
): Promise<GrantedBleDevice> {
  const bt = typeof navigator !== 'undefined' ? navigator.bluetooth : undefined;
  if (!bt || typeof bt.requestDevice !== 'function') {
    throw new RadioUnsupportedError(getRadioBleUnsupportedMessage());
  }
  if (typeof bt.getAvailability === 'function' && (await bt.getAvailability()) === false) {
    throw new RadioUnsupportedError(BLUETOOTH_OFF_MESSAGE);
  }
  const optionalServices = [...new Set(specs.map((s) => s.serviceUuid))];
  let device: BluetoothDevice;
  if (specs.some((s) => s.requestFilters === 'accept-all')) {
    device = await bt.requestDevice({ acceptAllDevices: true, optionalServices });
  } else {
    const filters: BluetoothRequestDeviceFilter[] = [];
    for (const s of specs) {
      for (const f of s.requestFilters as readonly BleRequestFilter[]) {
        filters.push({
          ...(f.name !== undefined ? { name: f.name } : {}),
          ...(f.namePrefix !== undefined ? { namePrefix: f.namePrefix } : {}),
          ...(f.services ? { services: [...f.services] } : {}),
        });
      }
    }
    device = await bt.requestDevice({ filters, optionalServices });
  }
  return { backend: 'web-bluetooth', device };
}

function isAuthFailure(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name !== 'NotAllowedError' && err.name !== 'SecurityError') return false;
  return /authenticat|encrypt|pair/i.test(err.message);
}

/** The Web Bluetooth {@link GattBackend}. */
export const webBluetoothGattBackend: GattBackend = {
  async connect(granted, specs): Promise<GattBackendConnection> {
    if (granted.backend !== 'web-bluetooth') {
      throw new RadioUnsupportedError('Not a Web Bluetooth device.');
    }
    const { device } = granted;
    const server = await device.gatt?.connect();
    if (!server) throw new RadioClosedError('The radio has no Bluetooth GATT server.');
    for (const spec of specs) {
      let service: BluetoothRemoteGATTService;
      try {
        service = await server.getPrimaryService(spec.serviceUuid);
      } catch {
        continue;
      }
      let writeChar: BluetoothRemoteGATTCharacteristic;
      let notifyChar: BluetoothRemoteGATTCharacteristic;
      let missing = spec.writeCharacteristicUuid;
      try {
        writeChar = await service.getCharacteristic(spec.writeCharacteristicUuid);
        if (spec.notifyCharacteristicUuid === spec.writeCharacteristicUuid) {
          notifyChar = writeChar;
        } else {
          missing = spec.notifyCharacteristicUuid;
          notifyChar = await service.getCharacteristic(spec.notifyCharacteristicUuid);
        }
      } catch (err) {
        if (server.connected) server.disconnect();
        throw new RadioClosedError(
          `The radio's Bluetooth service has no characteristic ${missing}.`,
          { cause: err },
        );
      }
      return {
        spec,
        async write(chunk, withResponse) {
          try {
            if (withResponse)
              await writeChar.writeValueWithResponse(chunk as Uint8Array<ArrayBuffer>);
            else await writeChar.writeValueWithoutResponse(chunk as Uint8Array<ArrayBuffer>);
          } catch (err) {
            if (isAuthFailure(err)) throw new RadioLinkAuthError(bleLinkAuthMessage(spec));
            throw err;
          }
        },
        async startNotifications(onNotify) {
          notifyChar.addEventListener('characteristicvaluechanged', (ev) => {
            const v = ev.target?.value;
            if (v)
              onNotify(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)));
          });
          try {
            await notifyChar.startNotifications();
          } catch (err) {
            if (isAuthFailure(err)) throw new RadioLinkAuthError(bleLinkAuthMessage(spec));
            throw err;
          }
        },
        onDisconnect(cb) {
          device.addEventListener('gattserverdisconnected', () => cb());
        },
        async disconnect() {
          if (server.connected) server.disconnect();
        },
      };
    }
    server.disconnect();
    throw new RadioClosedError('The radio does not offer the expected Bluetooth service.');
  },
};
