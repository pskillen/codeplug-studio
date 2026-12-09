/**
 * The probe allow-list's refusals: one per rule, each before a byte of the refused frame reaches the inner pipe.
 */
import { describe, expect, it } from 'vitest';

import { makeProgramRwWriteFrame } from '../../../kit/codecs/programRw.ts';
import type { BleLinkSpec } from '../../../transport/ble/bleLinkSpec.ts';
import type { BytePipe, RadioLink } from '../../../types.ts';
import { UV5R_MINI_LAYOUT } from '../../uv17pro-family/layout.ts';
import { FakeMiniRadio } from '../__fixtures__/fakeMiniRadio.ts';
import { UV5R_MINI_FFE0_LINK } from '../bleLinks.ts';
import { Uv5rMiniProtocol } from '../protocol.ts';
import {
  UV5R_MINI_BLE_PROBE_ADDR,
  UV5R_MINI_BLE_PROBE_READ_ADDRS,
  Uv5rMiniBleProbePipe,
  Uv5rMiniBleProbeRefusedError,
  type Uv5rMiniBleProbeRule,
} from './probeAllowlist.ts';

const MINI_LINK: RadioLink = { kind: 'ble', spec: UV5R_MINI_FFE0_LINK };

/** A FakeMiniRadio behind a pipe that reports `link` and logs every frame that reaches it. */
function innerPipe(link: RadioLink | null = MINI_LINK) {
  const radio = new FakeMiniRadio();
  for (let i = 0; i < radio.flash.length; i++) radio.flash[i] = (i * 13 + 5) & 0xff;
  const sent: Uint8Array[] = [];
  const pipe: BytePipe = {
    link: link ?? undefined,
    write: async (d) => {
      sent.push(d.slice());
      await radio.write(d);
    },
    readExact: (n) => radio.readExact(n),
    flush: () => radio.flush(),
    close: () => radio.close(),
  };
  return { radio, sent, pipe };
}

/** Handshake and read 0x0080 and 0x00C0 through the probe pipe. */
async function readProbeBlocks(guarded: Uv5rMiniBleProbePipe): Promise<void> {
  const radio = new Uv5rMiniProtocol();
  await radio.connect(guarded, { settleScale: 0 });
  await radio.readBlocks(UV5R_MINI_BLE_PROBE_READ_ADDRS);
}

async function expectRefused(
  guarded: Uv5rMiniBleProbePipe,
  sent: Uint8Array[],
  frame: Uint8Array,
  rule: Uv5rMiniBleProbeRule,
): Promise<void> {
  const before = sent.length;
  const err = await guarded.write(frame).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(Uv5rMiniBleProbeRefusedError);
  expect((err as Uv5rMiniBleProbeRefusedError).rule).toBe(rule);
  expect(sent.length).toBe(before);
}

describe('Uv5rMiniBleProbePipe', () => {
  it('lets the read handshake, the two reads and the one probe W through', async () => {
    const { sent, pipe } = innerPipe();
    const guarded = new Uv5rMiniBleProbePipe(pipe);
    await readProbeBlocks(guarded);
    const w = makeProgramRwWriteFrame(UV5R_MINI_BLE_PROBE_ADDR, 0x80, guarded.probePayload());
    await guarded.write(w);
    expect(sent.at(-1)).toEqual(w);
  });

  it('P1: refuses a serial pipe before any byte', async () => {
    const { sent, pipe } = innerPipe({ kind: 'serial' });
    const guarded = new Uv5rMiniBleProbePipe(pipe);
    expect(() => guarded.assertLink()).toThrow(Uv5rMiniBleProbeRefusedError);
    await expectRefused(guarded, sent, UV5R_MINI_LAYOUT.ident, 'P1');
    expect(sent).toHaveLength(0);
  });

  it('P1: refuses a pipe with no link (serial by default)', async () => {
    const { sent, pipe } = innerPipe(null);
    await expectRefused(new Uv5rMiniBleProbePipe(pipe), sent, UV5R_MINI_LAYOUT.ident, 'P1');
    expect(sent).toHaveLength(0);
  });

  it('P1: refuses another Bluetooth link spec', async () => {
    const other: BleLinkSpec = { ...UV5R_MINI_FFE0_LINK, id: 'some-other-radio' };
    const { sent, pipe } = innerPipe({ kind: 'ble', spec: other });
    await expectRefused(new Uv5rMiniBleProbePipe(pipe), sent, UV5R_MINI_LAYOUT.ident, 'P1');
    expect(sent).toHaveLength(0);
  });

  it('P2: refuses a W at 0x00C0', async () => {
    const { sent, pipe } = innerPipe();
    const guarded = new Uv5rMiniBleProbePipe(pipe);
    await readProbeBlocks(guarded);
    const w = makeProgramRwWriteFrame(0x00c0, 0x80, guarded.probePayload());
    await expectRefused(guarded, sent, w, 'P2');
  });

  it('P2: refuses a 64-byte W', async () => {
    const { sent, pipe } = innerPipe();
    const guarded = new Uv5rMiniBleProbePipe(pipe);
    await readProbeBlocks(guarded);
    const w = makeProgramRwWriteFrame(UV5R_MINI_BLE_PROBE_ADDR, 0x40, new Uint8Array(0x40));
    await expectRefused(guarded, sent, w, 'P2');
  });

  it('P2: refuses a probe header with extra bytes', async () => {
    const { sent, pipe } = innerPipe();
    const guarded = new Uv5rMiniBleProbePipe(pipe);
    await readProbeBlocks(guarded);
    const w = makeProgramRwWriteFrame(UV5R_MINI_BLE_PROBE_ADDR, 0x80, guarded.probePayload());
    const longer = new Uint8Array(w.length + 1);
    longer.set(w);
    await expectRefused(guarded, sent, longer, 'P2');
  });

  it('P3: refuses a second W', async () => {
    const { sent, pipe } = innerPipe();
    const guarded = new Uv5rMiniBleProbePipe(pipe);
    await readProbeBlocks(guarded);
    const w = makeProgramRwWriteFrame(UV5R_MINI_BLE_PROBE_ADDR, 0x80, guarded.probePayload());
    await guarded.write(w);
    await expectRefused(guarded, sent, w, 'P3');
  });

  it('P4: refuses the W before the two reads', async () => {
    const { sent, pipe } = innerPipe();
    const guarded = new Uv5rMiniBleProbePipe(pipe);
    const radio = new Uv5rMiniProtocol();
    await radio.connect(guarded, { settleScale: 0 });
    await radio.readBlocks([UV5R_MINI_BLE_PROBE_ADDR]); // only one of the two
    const w = makeProgramRwWriteFrame(UV5R_MINI_BLE_PROBE_ADDR, 0x80, new Uint8Array(0x80));
    await expectRefused(guarded, sent, w, 'P4');
    expect(() => guarded.probePayload()).toThrow(Uv5rMiniBleProbeRefusedError);
  });

  it('P5: refuses a payload one byte different from the bytes read', async () => {
    const { sent, pipe } = innerPipe();
    const guarded = new Uv5rMiniBleProbePipe(pipe);
    await readProbeBlocks(guarded);
    const payload = guarded.probePayload();
    payload[77] ^= 0x01;
    const w = makeProgramRwWriteFrame(UV5R_MINI_BLE_PROBE_ADDR, 0x80, payload);
    await expectRefused(guarded, sent, w, 'P5');
  });

  it('P6: refuses the upload cipher-select frame and a D', async () => {
    const { sent, pipe } = innerPipe();
    const guarded = new Uv5rMiniBleProbePipe(pipe);
    await readProbeBlocks(guarded);
    const upload = UV5R_MINI_LAYOUT.magics.upload.at(-1)!.send;
    await expectRefused(guarded, sent, upload, 'P6');
    await expectRefused(guarded, sent, Uint8Array.of(0x44), 'P6');
    await expectRefused(guarded, sent, Uint8Array.of(0x52, 0x00, 0x80, 0x80), 'P6');
  });
});
