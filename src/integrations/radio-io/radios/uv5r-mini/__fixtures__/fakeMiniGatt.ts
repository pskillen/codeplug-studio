/**
 * A fake GATT link in front of {@link FakeMiniRadio}: it reassembles the written chunks into protocol frames the way
 * the radio counts bytes, hands each whole frame to the radio, and notifies the reply in small pieces.
 */

import {
  fakeGattBackend,
  type FakeGattBackend,
} from '../../../transport/ble/__fixtures__/fakeGattBackend.ts';
import { UV5R_MINI_LAYOUT as layout } from '../../uv17pro-family/layout.ts';
import { UV5R_MINI_FFE0_LINK } from '../bleLinks.ts';
import { bytesEqual, type FakeMiniRadio } from './fakeMiniRadio.ts';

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
      return buf.length >= 4 && buf.length >= 4 + buf[3]! ? 4 + buf[3]! : 0;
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
