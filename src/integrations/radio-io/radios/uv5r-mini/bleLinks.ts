/**
 * UV-5R Mini Bluetooth link.
 */
import { bleUuid16, type BleLinkSpec } from '../../transport/ble/bleLinkSpec.ts';

const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';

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
  identTimeoutHint:
    "Check that Wireless Cps is on in the radio's menu, keep the radio close, and try again.",
  doneNote:
    "Wireless Cps is still on. Anyone nearby can program the radio while it's on; turn it off in the radio's menu when you're done.",
  restoreReviewNote: 'Wireless Cps is kept on, so you can reach this radio over Bluetooth again.',
  prodDisabled: true, // cleared after the owner's bench gates
  prodWriteDisabled: true,
};

/**
 * Open-UV5R-Mini firmware: Nordic UART Service (NUS), RX `6e400002` (write) and TX `6e400003` (notify). The radio
 * refuses a write, and the notify switch, with "insufficient authentication" until the computer or phone has paired
 * with a passkey; pairing starts by pressing 5 in the radio's BT CHIRP app, which shows a KEY. Programming works only
 * while BT CHIRP is open.
 *
 * Facts behind the numbers (Open-UV5R-Mini `src/bt/gatt.h`, `src/app/program.c`, fork `c1be427`): the ATT MTU is fixed
 * at 23, so 20-byte chunks; the frame buffer is 4 + 0x80 bytes; `W` frames above 0x40 payload are refused at
 * `0x8000` / `0x9000`, so Write uses 0x40; the auth refusal only comes back on a write with response. The radio puts
 * NUS only in its scan response (no name in the idle advert), so the chooser filters on the NUS service; if bench
 * gate B shows that filter never matches, change `requestFilters` to `'accept-all'`.
 */
export const UV5R_MINI_NUS_LINK: BleLinkSpec = {
  id: 'uv5r-mini-nus',
  requestFilters: [{ services: [NUS_SERVICE] }],
  serviceUuid: NUS_SERVICE,
  writeCharacteristicUuid: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
  notifyCharacteristicUuid: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
  writeMode: 'with-response',
  chunkBytes: 20,
  interChunkDelayMs: 30,
  notifySettleMs: 200,
  maxWriteBytes: 0x84,
  pairing: 'passkey',
  writeFrameBytes: 0x40,
  ackTimeoutMs: 1500,
  // An estimate until bench gate B measures it.
  nominalBytesPerSecond: 400,
  connectHint:
    "Open-UV5R-Mini: open BT CHIRP from the radio's Apps. First time on this phone or computer: press 5 on the radio, choose the radio, and type the KEY it shows.",
  identTimeoutHint:
    'Check that BT CHIRP is open on the radio (Apps › BT CHIRP) and the radio is paired, keep it close, and try again.',
  pairingHint: 'In BT CHIRP press 5 on the radio, then try again and type the KEY it shows.',
  prodDisabled: true, // cleared after the owner's bench gates
  prodWriteDisabled: true,
};
