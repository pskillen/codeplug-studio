/**
 * UV-5R Mini Bluetooth link.
 */
import { bleUuid16, type BleLinkSpec } from '../../transport/ble/bleLinkSpec.ts';
import { UV5R_MINI_BLE_ZONE_TABLE_KEY } from './bluetoothWrite.ts';
import { UV5R_MINI_MM9PDY_PROFILE_ID } from './zoneBackup.ts';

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
  writeFrameBytes: 0x80, // W payload size for Write and Restore (clone and zone table)
  ackTimeoutMs: 1500,
  // An estimate (262 frames of 132 bytes, 20-byte chunks, 30 ms apart); gate A2 measures it.
  nominalBytesPerSecond: 500,
  connectHint:
    'On the radio: Menu › Wireless Cps › On. Your browser then lists nearby radios; a UV-5R Mini shows as walkie-talkie.',
  doneNote:
    "Wireless Cps is still on. Anyone nearby can program the radio while it's on; turn it off in the radio's menu when you're done.",
  restoreReviewNote: 'Wireless Cps is kept on, so you can reach this radio over Bluetooth again.',
  readNote:
    "Over Bluetooth, Studio can't see the MM9PDY firmware report yet, so it recognises MM9PDY only by its zone table. If this radio runs MM9PDY with no zones, change the build's target after reading.",
  untriedWrite: {
    profileIds: [UV5R_MINI_MM9PDY_PROFILE_ID],
    prodDisabled: true,
    warning:
      'Writing to a radio that runs MM9PDY firmware has never been tried over Bluetooth. If it fails, the radio may be left with part of the new codeplug. Back up first, so you can restore it. The programming cable is the normal way to write this radio.',
    label: 'Write this MM9PDY radio over Bluetooth anyway',
  },
  writeConfirm: {
    interlockKey: UV5R_MINI_BLE_ZONE_TABLE_KEY,
    label: 'This radio is running stock firmware now',
    note: 'If it runs MM9PDY and you tick this, its zones may show the wrong channels until you write it again with the MM9PDY target.',
  },
  prodDisabled: true, // cleared after the owner's bench gates
  prodWriteDisabled: true,
};
