import { describe, expect, it } from 'vitest';
import { createRadioSession } from '../../kit/session.ts';
import { memoryMapFromBytes } from '../../kit/memoryMap.ts';
import { FakeBtechRadio } from './__fixtures__/fakeBtechRadio.ts';
import { buildSyntheticBtechImage } from './__fixtures__/syntheticImage.ts';
import { KT_WP12_LAYOUT } from './layout.ts';
import { createBtechCloneProtocol } from './protocol.ts';
import { createBtechWriteVerifyHooks } from './writeVerifyHooks.ts';
import { KT_WP12_DESCRIPTOR } from '../kt-wp12/descriptor.ts';

const layout = {
  ...KT_WP12_LAYOUT,
  settleAfterIdentMs: 0,
  restartMinWaitMs: 0,
  restartQuietMs: 0,
  restartWaitMs: 0,
};

async function writeThenCapture() {
  const fake = new FakeBtechRadio(buildSyntheticBtechImage(layout));
  const radio = createBtechCloneProtocol(layout);
  await radio.connect(fake, { handshake: 'none' });
  const { image } = await radio.prepareWriteImage({ channels: [], organisation: {} }, {});
  await radio.upload(image, {});
  const session = createRadioSession({ descriptor: KT_WP12_DESCRIPTOR, pipe: fake, radio });
  const hooks = createBtechWriteVerifyHooks(layout);
  const pending = hooks.captureAfterUpload(session)!;
  return { fake, session, hooks, pending };
}

const rowStatus = (
  r: Awaited<ReturnType<ReturnType<typeof createBtechWriteVerifyHooks>['runVerify']>>,
) => Object.fromEntries(r.regions.map((x) => [x.id, x.status]));

describe('KT-WP12 Check write', () => {
  it('passes after a clean Write, with all three groups', async () => {
    const { session, hooks, pending } = await writeThenCapture();
    const result = await hooks.runVerify(session, pending);
    expect(result.ok).toBe(true);
    expect(result.regionGroups.map((g) => g.label)).toEqual([
      'Written from build',
      'Retained from radio',
      'Never written',
    ]);
    expect(rowStatus(result)['never-written']).toBe('match');
  });

  it('a byte changed at 0x3D80 after the Write fails under Never written', async () => {
    const { fake, session, hooks, pending } = await writeThenCapture();
    fake.image[0x3d80] ^= 0xff;
    const result = await hooks.runVerify(session, pending);
    expect(result.ok).toBe(false);
    expect(rowStatus(result)['never-written']).toBe('mismatch');
    expect(result.regions.find((r) => r.id === 'never-written')!.group).toBe('never-written');
  });

  it('a channel byte changed after the Write fails under Written from build', async () => {
    const { fake, session, hooks, pending } = await writeThenCapture();
    fake.image[0x0020] ^= 0xff;
    const result = await hooks.runVerify(session, pending);
    expect(rowStatus(result)['channel-records']).toBe('mismatch');
  });

  it('a settings byte changed fails under Retained from radio', async () => {
    const { fake, session, hooks, pending } = await writeThenCapture();
    fake.image[0x0c90] ^= 0xff;
    const result = await hooks.runVerify(session, pending);
    expect(rowStatus(result)['settings']).toBe('mismatch');
  });
});
void memoryMapFromBytes;
