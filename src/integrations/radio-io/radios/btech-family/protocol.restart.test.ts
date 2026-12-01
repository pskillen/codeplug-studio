import { describe, expect, it } from 'vitest';
import { RadioIoError } from '../../kit/errors.ts';
import { FakeBtechRadio, type FakeBtechOptions } from './__fixtures__/fakeBtechRadio.ts';
import { buildSyntheticBtechImage } from './__fixtures__/syntheticImage.ts';
import { KT_WP12_LAYOUT } from './layout.ts';
import { BTECH_RESTART_MESSAGE, createBtechCloneProtocol } from './protocol.ts';
import { memoryMapFromBytes } from '../../kit/memoryMap.ts';

// Short waits so the restart model runs in real time without slowing the suite.
const layout = {
  ...KT_WP12_LAYOUT,
  settleAfterIdentMs: 0,
  restartWaitMs: 400,
  restartQuietMs: 40,
  identAttempts: 3,
  identRetryGapMs: 10,
};

async function connect(opts: FakeBtechOptions) {
  const fake = new FakeBtechRadio(buildSyntheticBtechImage(layout), opts);
  const radio = createBtechCloneProtocol(layout);
  await radio.connect(fake);
  return { fake, radio };
}

describe('BtechCloneProtocol restart after a session', () => {
  it('read then upload in one connection waits out the restart banner', async () => {
    const { fake, radio } = await connect({ restartAfterEnd: { silentMs: 120 } });
    const image = await radio.download({});
    const payload = memoryMapFromBytes(image.bytes);
    await radio.upload(payload, {});
    expect(fake.magics).toBe(2);
    expect(fake.writes.filter((w) => w.length === 21 && w[1] === 0x58)).toHaveLength(784);
  });

  it('gives up with the Write handshake error when the radio never comes back', async () => {
    const { radio } = await connect({ restartAfterEnd: { silentMs: 0, neverReturns: true } });
    const image = await radio.download({});
    const err = await radio.upload(image, {}).catch((e) => e);
    expect(err).toBeInstanceOf(RadioIoError);
    expect(err.message).toContain("The radio didn't answer the Write handshake");
    expect(err.sent).toBe('nothing-sent');
  });

  it('a banner in place of a read reply says the radio restarted and keeps the bytes', async () => {
    const { radio } = await connect({ bannerAt: 0x0040 });
    const err = await radio.download({}).catch((e) => e);
    expect(err).toBeInstanceOf(RadioIoError);
    expect(err.message).toBe(BTECH_RESTART_MESSAGE);
    expect(err.sent).toBe('nothing-sent');
    expect(err.debugText).toContain('55 61 72 74 20 66 75 6e 63 74 69 6f 6e 61 6c 20');
  });

  it('read wording on a wrong ident says nothing was changed', async () => {
    const fake = new FakeBtechRadio(buildSyntheticBtechImage(layout), { fingerprint: 'XX0000' });
    const err = await createBtechCloneProtocol(layout)
      .connect(fake)
      .catch((e) => e);
    expect(err.message).toContain('Nothing was changed on the radio.');
    expect(err.message).not.toContain('Nothing was written');
  });
});
