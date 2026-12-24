/**
 * The UV-5R Mini Bluetooth write probe: does a stock Mini take one 132-byte `W` (0x80 payload) over Bluetooth? It
 * reads `0x0080` and `0x00C0`, writes those same 128 bytes back to `0x0080` in one frame, times the ACK, reads both
 * blocks again and compares. The frame carries the replies' raw payloads unchanged: the clone cipher depends only on
 * byte value and `index % 4`, so two 64-byte read payloads side by side are the ciphered payload of the 128-byte write.
 *
 * `0x0080` is not on a 4 KiB boundary, so the radio erases no sector, and rewriting identical bytes changes nothing.
 * The last frame before `E` is an `R`, so the radio does not restart. Every frame goes through
 * {@link Uv5rMiniBleProbePipe}; the Write path and its interlock are not involved.
 */

import { expectAck, makeProgramRwWriteFrame } from '../../../kit/codecs/programRw.ts';
import { throwIfAborted } from '../../../kit/progress.ts';
import type { BytePipe } from '../../../types.ts';
import { UV5R_MINI_FFE0_LINK } from '../bleLinks.ts';
import { UV5R_MINI_DEBUG_END_FRAME } from '../debugRead/frameAllowlist.ts';
import { Uv5rMiniProtocol } from '../protocol.ts';
import {
  UV5R_MINI_BLE_PROBE_ADDR,
  UV5R_MINI_BLE_PROBE_BYTES,
  UV5R_MINI_BLE_PROBE_READ_ADDRS,
  Uv5rMiniBleProbePipe,
} from './probeAllowlist.ts';

export interface Uv5rMiniBleProbeResult {
  /** Milliseconds from handing the `W` to the pipe to its ACK. */
  ackMs: number;
  /** Plain bytes at `0x0080-0x00FF` before the write. */
  before: Uint8Array;
  /** Plain bytes at `0x0080-0x00FF` read back after it. */
  after: Uint8Array;
  equal: boolean;
}

function concatPlain(blocks: Map<number, Uint8Array>): Uint8Array {
  const out = new Uint8Array(UV5R_MINI_BLE_PROBE_BYTES);
  let at = 0;
  for (const addr of UV5R_MINI_BLE_PROBE_READ_ADDRS) {
    const b = blocks.get(addr)!;
    out.set(b, at);
    at += b.length;
  }
  return out;
}

/**
 * Run the probe on an opened Bluetooth pipe. Refuses (P1) before any byte unless the pipe is the Mini's FFE0 link.
 * Does not close the pipe. If anything fails after the `W` was sent, it does not send `E`: the radio ends the session
 * on its own about 2 s after the last byte, without the restart an `E` straight after a `W` would cause.
 */
export async function runUv5rMiniBleProbe(
  pipe: BytePipe,
  opts: { signal?: AbortSignal; settleScale?: number } = {},
): Promise<Uv5rMiniBleProbeResult> {
  const guarded = new Uv5rMiniBleProbePipe(pipe);
  guarded.assertLink();
  const link = guarded.link;
  const ackTimeoutMs =
    (link?.kind === 'ble' ? link.spec.ackTimeoutMs : undefined) ??
    UV5R_MINI_FFE0_LINK.ackTimeoutMs ??
    1500;
  const radio = new Uv5rMiniProtocol();
  let wrote = false;
  try {
    await radio.connect(guarded, { signal: opts.signal, settleScale: opts.settleScale });
    const before = concatPlain(
      await radio.readBlocks(UV5R_MINI_BLE_PROBE_READ_ADDRS, { signal: opts.signal }),
    );
    const frame = makeProgramRwWriteFrame(
      UV5R_MINI_BLE_PROBE_ADDR,
      UV5R_MINI_BLE_PROBE_BYTES,
      guarded.probePayload(),
    );
    throwIfAborted(opts.signal);
    const startedAt = Date.now();
    wrote = true;
    await guarded.write(frame);
    await expectAck(guarded, ackTimeoutMs);
    const ackMs = Date.now() - startedAt;
    const after = concatPlain(
      await radio.readBlocks(UV5R_MINI_BLE_PROBE_READ_ADDRS, { signal: opts.signal }),
    );
    const equal = before.every((v, i) => v === after[i]);
    await guarded.write(UV5R_MINI_DEBUG_END_FRAME);
    await guarded.flush();
    return { ackMs, before, after, equal };
  } catch (err) {
    if (!wrote) {
      // Nothing was written: end the session cleanly. Best effort.
      await guarded
        .write(UV5R_MINI_DEBUG_END_FRAME)
        .then(() => guarded.flush())
        .catch(() => undefined);
    }
    throw err;
  } finally {
    await radio.disconnect();
  }
}
