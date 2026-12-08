/**
 * UV-5R Mini Bluetooth link.
 */
import { bleUuid16, type BleLinkSpec } from '../../transport/ble/bleLinkSpec.ts';

/**
 * Stock and MM9PDY firmware: GATT FFE0, write + notify on FFE1, no pairing, name `walkie-talkie`.
 *
 * Facts behind the numbers: the radio buffers at most 144 bytes and silently clears on overflow; it drops replies
 * while notifications are off; over Bluetooth it takes only 132-byte `W` frames (0x80 payload); 20-byte chunks fit
 * the default ATT MTU; NeonPlug waits 200 ms after subscribing and 30 ms between chunks.
 */
export const UV5R_MINI_FFE0_LINK: BleLinkSpec = {
  id: 'uv5r-mini-ffe0',
  requestFilters: [{ name: 'walkie-talkie' }, { services: [bleUuid16(0xffe0)] }],
  serviceUuid: bleUuid16(0xffe0),
  writeCharacteristicUuid: bleUuid16(0xffe1),
  notifyCharacteristicUuid: bleUuid16(0xffe1),
  writeMode: 'with-response',
  chunkBytes: 20,
  interChunkDelayMs: 30,
  notifySettleMs: 200,
  maxWriteBytes: 144,
  pairing: 'none',
  writeFrameBytes: 0x80, // read by the write path in a later PR, not yet
  ackTimeoutMs: 1500,
  prodDisabled: true, // cleared after the owner's bench gates
  prodWriteDisabled: true,
};
