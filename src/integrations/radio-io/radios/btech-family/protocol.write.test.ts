import { describe, expect, it } from 'vitest';
import { RadioIoError, RadioWrongIdentError } from '../../kit/errors.ts';
import { FakeBtechRadio, type FakeBtechOptions } from './__fixtures__/fakeBtechRadio.ts';
import { buildSyntheticBtechImage } from './__fixtures__/syntheticImage.ts';
import { KT_WP12_LAYOUT } from './layout.ts';
import { createBtechCloneProtocol } from './protocol.ts';
import { memoryMapFromBytes } from '../../kit/memoryMap.ts';

const layout = {
  ...KT_WP12_LAYOUT,
  settleAfterIdentMs: 0,
  restartMinWaitMs: 0,
  restartQuietMs: 0,
  restartWaitMs: 0,
};
const writeFrames = (f: FakeBtechRadio) => f.writes.filter((w) => w.length === 21 && w[1] === 0x58);

async function setup(opts: FakeBtechOptions = {}) {
  const image = buildSyntheticBtechImage(layout);
  const fake = new FakeBtechRadio(image.slice(), opts);
  const radio = createBtechCloneProtocol(layout);
  await radio.connect(fake, { handshake: 'none' });
  const payload = memoryMapFromBytes(new Uint8Array(layout.imageSize).fill(0xa5));
  return { image, fake, radio, payload };
}

describe('BtechCloneProtocol upload', () => {
  it('uploads 784 frames below 0x3100 and leaves 0x3100–0x3FFF untouched', async () => {
    const { image, fake, radio, payload } = await setup();
    await radio.upload(payload, {});
    const frames = writeFrames(fake);
    expect(frames).toHaveLength(784);
    expect(frames.every((f) => ((f[2]! << 8) | f[3]!) < 0x3100)).toBe(true);
    expect([...fake.image.subarray(0, 0x3100)].every((b) => b === 0xa5)).toBe(true);
    expect([...fake.image.subarray(0x3100)]).toEqual([...image.subarray(0x3100)]);
  });

  it('idents again before the first frame', async () => {
    const { fake, radio, payload } = await setup();
    const before = fake.magics;
    await radio.upload(payload, {});
    expect(fake.magics).toBe(before + 1);
    const firstWrite = fake.writes.findIndex((w) => w.length === 21);
    const lastMagic = fake.writes.map((w, i) => (w.length === 8 ? i : -1)).filter((i) => i >= 0);
    expect(lastMagic[lastMagic.length - 1]!).toBeLessThan(firstWrite);
  });

  it('accepts one stray byte before an ACK', async () => {
    const { fake, radio, payload } = await setup({
      strayBeforeAck: (a) => (a === 0x0100 ? 0x00 : undefined),
    });
    await radio.upload(payload, {});
    expect(writeFrames(fake)).toHaveLength(784);
  });

  it('a lost ACK after the first frame says the radio may hold part', async () => {
    const { radio, payload } = await setup({ silentAt: 0x0200 });
    const err = await radio.upload(payload, {}).catch((e) => e);
    expect(err).toBeInstanceOf(RadioIoError);
    expect(err.sent).toBe('may-hold-part');
    expect(err.retry).toBe('rewrite');
  });

  it('a failed re-ident sends no write frame', async () => {
    const { fake, radio, payload } = await setup({
      fingerprintFor: (n) => (n >= 1 ? 'XX0000' : undefined),
    });
    const err = await radio.upload(payload, {}).catch((e) => e);
    expect(err).toBeInstanceOf(RadioWrongIdentError);
    expect(err.sent).toBe('nothing-sent');
    expect(writeFrames(fake)).toHaveLength(0);
  });

  it('abort stops between frames', async () => {
    const { fake, radio, payload } = await setup();
    const ac = new AbortController();
    const err = await radio
      .upload(payload, { signal: ac.signal, onProgress: (p) => p.cur === 5 && ac.abort() })
      .catch((e) => e);
    expect(err.code).toBe('aborted');
    expect(writeFrames(fake).length).toBeLessThan(784);
    expect(writeFrames(fake).length).toBeGreaterThanOrEqual(5);
  });

  it('refuses an image shorter than the upload span before any byte', async () => {
    const { fake, radio } = await setup();
    const n = fake.writes.length;
    await expect(radio.upload(memoryMapFromBytes(new Uint8Array(0x100)), {})).rejects.toThrow(
      RangeError,
    );
    expect(fake.writes.length).toBe(n);
  });
});
