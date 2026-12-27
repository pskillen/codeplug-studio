import { describe, expect, it } from 'vitest';
import { KT_WP12_LIMITS } from '@core/radios/qyt/kt-wp12/limits.ts';
import { RadioIoError, RadioTimeoutError, RadioWrongIdentError } from '../../kit/errors.ts';
import { FakeBtechRadio, type FakeBtechOptions } from './__fixtures__/fakeBtechRadio.ts';
import { buildSyntheticBtechImage } from './__fixtures__/syntheticImage.ts';
import { KT_WP12_LAYOUT } from './layout.ts';
import { createBtechCloneProtocol } from './protocol.ts';

const layout = {
  ...KT_WP12_LAYOUT,
  settleAfterIdentMs: 0,
  restartMinWaitMs: 0,
  restartQuietMs: 0,
  restartWaitMs: 0,
};

function setup(opts: FakeBtechOptions = {}) {
  const image = buildSyntheticBtechImage(layout);
  const fake = new FakeBtechRadio(image.slice(), opts);
  const radio = createBtechCloneProtocol(layout);
  return { image, fake, radio };
}

const readFrames = (f: FakeBtechRadio) => f.writes.filter((w) => w.length === 5 && w[1] === 0x53);

describe('BtechCloneProtocol ident and Read', () => {
  it('connects with magic, 50-byte ident and fingerprint', async () => {
    const { fake, radio } = setup();
    await radio.connect(fake);
    expect([...fake.writes[0]]).toEqual([...layout.magic]);
    expect(radio.getLastIdent()?.length).toBe(50);
  });

  it('refuses an ident without WP3094', async () => {
    const { fake, radio } = setup({ fingerprint: 'XX0000' });
    const err = await radio.connect(fake).catch((e) => e);
    expect(err).toBeInstanceOf(RadioWrongIdentError);
    expect(err.sent).toBe('nothing-sent');
    expect(readFrames(fake).length).toBe(0);
  });

  it('refuses an ident whose first byte is not 0x06', async () => {
    const { fake, radio } = setup({ identAck: 0x15 });
    const err = await radio.connect(fake).catch((e) => e);
    expect(err).toBeInstanceOf(RadioWrongIdentError);
    expect(err.sent).toBe('nothing-sent');
    expect(readFrames(fake).length).toBe(0);
  });

  it('reads 256 blocks and ends with a bare 0x06', async () => {
    const { image, fake, radio } = setup();
    await radio.connect(fake);
    const curs: number[] = [];
    const out = await radio.download({ onProgress: (p) => curs.push(p.cur) });
    expect([...out.bytes]).toEqual([...image]);
    expect(readFrames(fake).length).toBe(256);
    expect(fake.readEnds).toBe(1);
    expect(curs[curs.length - 1]).toBe(256);
  });

  it('accepts the 0x05 read ACK', async () => {
    const { image, fake, radio } = setup({ readAck: (a) => ((a / 0x40) % 2 ? 0x05 : 0x06) });
    await radio.connect(fake);
    const out = await radio.download({});
    expect([...out.bytes]).toEqual([...image]);
  });

  it('names the block on a bad header', async () => {
    const { fake, radio } = setup({ badHeaderAt: 0x0c40 });
    await radio.connect(fake);
    const err = await radio.download({}).catch((e) => e);
    expect(err.message).toContain('0x0c40');
    expect((err as RadioIoError).debugText).toBeTruthy();
  });

  it('names the block on a timeout', async () => {
    const { fake, radio } = setup({ silentAt: 0x0c40 });
    await radio.connect(fake);
    const err = await radio.download({}).catch((e) => e);
    expect(err).toBeInstanceOf(RadioIoError);
    expect(err.message).toContain('0x0c40');
    expect((err as RadioIoError).debugText).toBeTruthy();
  });

  it('does not ident twice for connect then download', async () => {
    const { fake, radio } = setup();
    await radio.connect(fake);
    await radio.download({});
    expect(fake.magics).toBe(1);
  });

  it('idents again for a second download', async () => {
    const { fake, radio } = setup();
    await radio.connect(fake);
    await radio.download({});
    await radio.download({});
    expect(fake.magics).toBe(2);
  });

  it('stops on abort', async () => {
    const { fake, radio } = setup();
    await radio.connect(fake);
    const ac = new AbortController();
    const err = await radio
      .download({ signal: ac.signal, onProgress: (p) => p.cur === 3 && ac.abort() })
      .catch((e) => e);
    expect(err).toBeInstanceOf(RadioIoError);
    expect(err.code).toBe('aborted');
    expect(fake.readEnds).toBe(0);
  });

  it('KT_WP12_LAYOUT takes its caps from KT_WP12_LIMITS', () => {
    expect(KT_WP12_LAYOUT.channelCount).toBe(KT_WP12_LIMITS.CHANNEL_MAX);
    expect(KT_WP12_LAYOUT.nameLength).toBe(KT_WP12_LIMITS.NAME_LENGTH);
  });
});

describe('BtechCloneProtocol with no answer', () => {
  async function noAnswer(opts?: { otherFirmware: string[] }) {
    const { fake } = setup();
    const silent = { ...fake, writes: [] as Uint8Array[] };
    const pipe = Object.assign(Object.create(fake) as FakeBtechRadio, {
      write: async (bytes: Uint8Array) => void silent.writes.push(bytes.slice()),
    });
    const radio = createBtechCloneProtocol({ ...layout, identTimeoutMs: 20 });
    const err = await radio.connect(pipe, opts).catch((e) => e);
    expect(err).toBeInstanceOf(RadioTimeoutError);
    expect(silent.writes.flatMap((w) => [...w])).toEqual([...layout.magic]);
    return (err as RadioTimeoutError).message;
  }

  it('names the other firmware the caller offers, and the other likely causes', async () => {
    const message = await noAnswer({ otherFirmware: ['MM9PDY'] });
    expect(message).toMatch(/switched off, the cable may be out/);
    expect(message).toMatch(/runs the MM9PDY firmware, choose that radio type/);
  });

  it('leaves the plain timeout message alone when the caller offers none', async () => {
    const plain = 'Fake radio: 50 bytes not available';
    expect(await noAnswer()).toBe(plain);
    expect(await noAnswer({ otherFirmware: [] })).toBe(plain);
  });
});
