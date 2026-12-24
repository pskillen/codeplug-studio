/**
 * A fake GATT link in front of {@link FakeMiniRadio}: it reassembles the written chunks into protocol frames the way
 * the radio counts bytes, hands each whole frame to the radio, and notifies the reply in small pieces. As the radio
 * does over Bluetooth, it takes a `W` as 132 bytes whatever its length byte says, and silently clears its buffer
 * past 144 bytes, so a 68-byte `W` alone gets no ACK.
 */

import {
  fakeGattBackend,
  type FakeGattBackend,
} from '../../../transport/ble/__fixtures__/fakeGattBackend.ts';
import { UV5R_MINI_LAYOUT as layout } from '../../uv17pro-family/layout.ts';
import { UV5R_MINI_FFE0_LINK } from '../bleLinks.ts';
import { bytesEqual, type FakeMiniRadio } from './fakeMiniRadio.ts';

/** A `W` over Bluetooth: 4 header bytes and the link's frame payload. */
const BLE_W_FRAME_LENGTH = 4 + UV5R_MINI_FFE0_LINK.writeFrameBytes!;
/** The radio's receive buffer; more than this clears it silently. */
const RX_BUFFER_BYTES = UV5R_MINI_FFE0_LINK.maxWriteBytes;

function startsWith(buf: Uint8Array, prefix: Uint8Array): boolean {
  return buf.length >= prefix.length && bytesEqual(buf.subarray(0, prefix.length), prefix);
}

/** Length of the complete frame at the start of `buf`, or 0 when more bytes are needed. */
function frameLength(buf: Uint8Array): number {
  if (buf.length === 0) return 0;
  if (startsWith(buf, layout.ident)) return layout.ident.length;
  for (const m of [...layout.magics.read, ...layout.magics.upload]) {
    if (startsWith(buf, m.send)) return m.send.length;
  }
  switch (buf[0]) {
    case 0x52:
      return buf.length >= 4 ? 4 : 0;
    case 0x57:
      // Over Bluetooth the radio takes a W as 132 bytes whatever its length byte says.
      return buf.length >= BLE_W_FRAME_LENGTH ? BLE_W_FRAME_LENGTH : 0;
    case 0x45:
      return 1;
    default:
      return 0;
  }
}

export function createFakeMiniGatt(
  radio: FakeMiniRadio,
  opts: { notifyBytes?: number } = {},
): FakeGattBackend {
  const notifyBytes = opts.notifyBytes ?? 20;
  const backend = fakeGattBackend([UV5R_MINI_FFE0_LINK.serviceUuid]);
  let pending = new Uint8Array(0);
  backend.onWrite = (chunk) => {
    const next = new Uint8Array(pending.length + chunk.length);
    next.set(pending);
    next.set(chunk, pending.length);
    pending = next;
    if (pending.length > RX_BUFFER_BYTES) {
      pending = new Uint8Array(0);
      return;
    }
    for (let n = frameLength(pending); n > 0; n = frameLength(pending)) {
      const frame = pending.slice(0, n);
      pending = pending.slice(n);
      void radio.write(frame);
      const reply = radio.takePending();
      if (reply.length > 0) backend.notifyChunked(reply, notifyBytes);
    }
  };
  return backend;
}
