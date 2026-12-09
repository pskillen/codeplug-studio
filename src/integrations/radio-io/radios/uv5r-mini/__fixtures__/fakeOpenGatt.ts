/**
 * A fake Nordic UART link in front of {@link FakeMiniRadio}, the way Open-UV5R-Mini behaves: until the computer has
 * paired, the notify switch and every write are refused as "insufficient authentication"; once paired, written
 * chunks are reassembled into frames by opcode (`W` is 4 + its length byte, up to 0x80) and handed to the radio,
 * and each reply is notified in small pieces.
 */

import {
  fakeGattBackend,
  type FakeGattBackend,
} from '../../../transport/ble/__fixtures__/fakeGattBackend.ts';
import { UV5R_MINI_LAYOUT as layout } from '../../uv17pro-family/layout.ts';
import { UV5R_MINI_NUS_LINK } from '../bleLinks.ts';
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
    case 0x57: {
      // Open reads the length byte: any payload up to 0x80.
      if (buf.length < 4) return 0;
      const total = 4 + buf[3]!;
      return buf.length >= total ? total : 0;
    }
    case 0x45:
      return 1;
    default:
      return 0;
  }
}

export interface FakeOpenGatt extends FakeGattBackend {
  /** Pair the computer: notifications and writes are accepted from now on. */
  pair(): void;
}

export function createFakeOpenGatt(
  radio: FakeMiniRadio,
  opts: { paired?: boolean; notifyBytes?: number } = {},
): FakeOpenGatt {
  const notifyBytes = opts.notifyBytes ?? 20;
  const backend = fakeGattBackend([UV5R_MINI_NUS_LINK.serviceUuid]) as FakeOpenGatt;
  backend.authRefuse = !(opts.paired ?? false);
  backend.notifyAuthRefuse = backend.authRefuse;
  backend.pair = () => {
    backend.authRefuse = false;
    backend.notifyAuthRefuse = false;
  };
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
