import { describe, expect, it, vi } from 'vitest';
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
  restartMinWaitMs: 60,
  restartQuietMs: 40,
  restartWaitMs: 400,
  identAttempts: 3,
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

  it('read then upload in one connection never sends during the boot', async () => {
    // Boot 150 ms, banner at 40 ms; the minimum wait (200 ms) outlasts the boot.
    const bootLayout = { ...layout, restartMinWaitMs: 200, restartQuietMs: 40, restartWaitMs: 900 };
    const fake = new FakeBtechRadio(buildSyntheticBtechImage(bootLayout), {
      bootAfterEnd: { bootMs: 150, bannerAtMs: 40 },
    });
    const radio = createBtechCloneProtocol(bootLayout);
    await radio.connect(fake);
    const image = await radio.download({});
    await radio.upload(memoryMapFromBytes(image.bytes), {});
    expect(fake.writesDuringBoot).toHaveLength(0);
    // One boot after the read, one after the upload.
    expect(fake.boots).toBe(2);
    expect(fake.magics).toBe(2);
  });

  it('upload then read in one connection waits out the restart the upload caused', async () => {
    const bootLayout = { ...layout, restartMinWaitMs: 200, restartQuietMs: 40, restartWaitMs: 900 };
    const fake = new FakeBtechRadio(buildSyntheticBtechImage(bootLayout), {
      bootAfterEnd: { bootMs: 150, bannerAtMs: 40 },
    });
    const radio = createBtechCloneProtocol(bootLayout);
    await radio.connect(fake, { handshake: 'none' });
    const image = await radio.download({});
    await radio.upload(memoryMapFromBytes(image.bytes), {});
    await radio.download({});
    expect(fake.writesDuringBoot).toHaveLength(0);
    // Boots after the read, the upload and the second read.
    expect(fake.boots).toBe(3);
    expect(fake.magics).toBe(3);
  });

  it('control: sending the magic mid-boot restarts the boot (the old bug)', async () => {
    const eager = { ...layout, restartMinWaitMs: 0, restartQuietMs: 10, restartWaitMs: 400 };
    const fake = new FakeBtechRadio(buildSyntheticBtechImage(eager), {
      bootAfterEnd: { bootMs: 300, bannerAtMs: 20 },
    });
    const radio = createBtechCloneProtocol(eager);
    await radio.connect(fake);
    const image = await radio.download({});
    await radio.upload(image, {}).catch(() => undefined);
    expect(fake.writesDuringBoot.length).toBeGreaterThan(0);
    expect(fake.boots).toBeGreaterThan(1);
  });

  it('a failed try is a fresh restart: the next try waits the minimum again', async () => {
    const tries = { ...layout, restartMinWaitMs: 100, restartQuietMs: 20, restartWaitMs: 300 };
    const fake = new FakeBtechRadio(buildSyntheticBtechImage(tries), {
      restartAfterEnd: { silentMs: 0, neverReturns: true },
    });
    const radio = createBtechCloneProtocol(tries);
    await radio.connect(fake);
    const image = await radio.download({});
    const t0 = Date.now();
    await radio.upload(image, {}).catch(() => undefined);
    // 3 tries, each preceded by >= 100 ms of silence (+ the ident timeout).
    expect(Date.now() - t0).toBeGreaterThanOrEqual(300);
  });

  it('shows progress while waiting and aborts during the wait', async () => {
    const slow = { ...layout, restartMinWaitMs: 500, restartQuietMs: 20, restartWaitMs: 900 };
    const fake = new FakeBtechRadio(buildSyntheticBtechImage(slow), {
      bootAfterEnd: { bootMs: 300, bannerAtMs: 20 },
    });
    const radio = createBtechCloneProtocol(slow);
    await radio.connect(fake);
    const image = await radio.download({});
    const ac = new AbortController();
    const msgs: string[] = [];
    const waits: { stage?: string; waiting?: boolean }[] = [];
    setTimeout(() => ac.abort(), 150);
    const err = await radio
      .upload(image, {
        signal: ac.signal,
        onProgress: (p) => {
          msgs.push(p.msg);
          if (p.msg.startsWith('Waiting')) waits.push(p);
        },
      })
      .catch((e) => e);
    expect(msgs).toContain('Waiting for the radio to restart…');
    // The wait is its own kind of event: no stage, so it never moves the Upload row.
    expect(waits.length).toBeGreaterThan(0);
    expect(waits.every((w) => w.waiting === true && w.stage === undefined)).toBe(true);
    expect(err.name).toMatch(/Abort/);
    expect(fake.writesDuringBoot).toHaveLength(0);
  });

  it('the Write handshake error carries the trace and the console gets the stages', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { radio } = await connect({ restartAfterEnd: { silentMs: 0, neverReturns: true } });
    const image = await radio.download({});
    const err = await radio.upload(image, {}).catch((e) => e);
    expect(err.debugText).toContain('restart wait ended');
    expect(err.debugText).toContain('ident try 3/3 failed');
    const logged = info.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('[btech-clone] restart wait start');
    expect(logged).toContain('ident try 1/3 failed');
    info.mockRestore();
  });

  it('logs the startup bytes in hex when the radio prints text during the wait', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { radio } = await connect({ restartAfterEnd: { silentMs: 30 } });
    await radio.download({});
    await radio
      .upload(memoryMapFromBytes(new Uint8Array(layout.imageSize)), {})
      .catch(() => undefined);
    const logged = info.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('startup bytes after');
    expect(logged).toContain('55 61 72 74');
    info.mockRestore();
  });
});
