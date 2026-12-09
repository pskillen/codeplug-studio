import { openBlePipe, type BlePipe, type OpenBlePipeOptions } from './blePipe.ts';
import type { BleLinkSpec, GrantedBleDevice } from './bleLinkSpec.ts';
import { capacitorGattBackend } from './capacitorBleBackend.ts';
import { webBluetoothGattBackend } from './webBluetoothBackend.ts';

export { bleLinkAuthMessage, bleUuid16 } from './bleLinkSpec.ts';
export type { BleLinkSpec, BleRequestFilter, BleUuid, GrantedBleDevice } from './bleLinkSpec.ts';
export {
  BlePipe,
  openBlePipe,
  type GattBackend,
  type GattBackendConnection,
  type OpenBlePipeOptions,
} from './blePipe.ts';
export {
  capacitorGattBackend,
  requestCapacitorBleDevice,
  type BleClientLike,
} from './capacitorBleBackend.ts';
export { requestWebBluetoothDevice, webBluetoothGattBackend } from './webBluetoothBackend.ts';

/** Open a pipe over the backend that matches the granted device. */
export async function openBleLink(
  device: GrantedBleDevice,
  specs: readonly BleLinkSpec[],
  opts?: OpenBlePipeOptions,
): Promise<BlePipe> {
  if (device.backend === 'web-bluetooth') {
    return openBlePipe(webBluetoothGattBackend, device, specs, opts);
  }
  return openBlePipe(capacitorGattBackend(), device, specs, opts);
}
