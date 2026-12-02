/** The generic `prepareWriteImage` hook: no per-radio branch in the Write session (KT-WP12). */

import { describe, expect, it, vi } from 'vitest';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import { createRadioSession } from '@integrations/radio-io/kit/session.ts';
import { FakeBtechRadio } from '@integrations/radio-io/radios/btech-family/__fixtures__/fakeBtechRadio.ts';
import { buildSyntheticBtechImage } from '@integrations/radio-io/radios/btech-family/__fixtures__/syntheticImage.ts';
import { KT_WP12_LAYOUT } from '@integrations/radio-io/radios/btech-family/layout.ts';
import { createBtechCloneProtocol } from '@integrations/radio-io/radios/btech-family/protocol.ts';
import { KT_WP12_DESCRIPTOR } from '@integrations/radio-io/radios/kt-wp12/descriptor.ts';
import type { RadioChannelDto } from '@integrations/radio-io/radioChannelDto.ts';
import type { CloneImageRadio, RadioSession } from '@integrations/radio-io/types.ts';
import {
  RadioWriteBlockedError,
  uploadPreparedRadioWrite,
  writeReadsBeforeTransmit,
  type BeforeTransmitContext,
} from './radioIoSession.ts';

const layout = {
  ...KT_WP12_LAYOUT,
  settleAfterIdentMs: 0,
  restartMinWaitMs: 0,
  restartQuietMs: 0,
  restartWaitMs: 0,
};

const dto = (over: Partial<RadioChannelDto>): RadioChannelDto => ({
  slotIndex: 1,
  empty: false,
  wireName: 'GB3XX',
  rxHz: 145_500_000,
  txHz: 145_500_000,
  rxTone: { kind: 'none' },
  txTone: { kind: 'none' },
  powerPercent: 100,
  bandwidth: 'FM',
  scanAdd: true,
  ...over,
});

const { egress } = newRadioBuildForProfile('p1', 'radio-io-kt-wp12');

describe('uploadPreparedRadioWrite with prepareWriteImage', () => {
  it('reads, leaves the out-of-band slot empty, lists it at the pause and never touches 0x3100+', async () => {
    const original = buildSyntheticBtechImage(layout);
    const fake = new FakeBtechRadio(original.slice());
    const radio = createBtechCloneProtocol(layout);
    await radio.connect(fake, { handshake: 'none' });
    const session = createRadioSession({ descriptor: KT_WP12_DESCRIPTOR, pipe: fake, radio });
    let ctx: BeforeTransmitContext | undefined;
    await uploadPreparedRadioWrite(session, egress, undefined, {
      channels: [
        dto({ slotIndex: 1 }),
        dto({ slotIndex: 2, wireName: 'OUTOF', rxHz: 485_012_500, txHz: 485_012_500 }),
      ],
      organisation: {},
      beforeTransmit: async (c) => {
        ctx = c;
      },
    });
    expect(ctx?.identityOnly).toBe(false);
    expect(
      ctx?.radioWarnings?.some((w) => w.kind === 'general' && w.message.includes('485.0125')),
    ).toBe(true);
    expect(fake.image[16]).not.toBe(0xff);
    expect([...fake.image.subarray(32, 48)]).toEqual(new Array(16).fill(0xff));
    expect([...fake.image.subarray(0x3100)]).toEqual([...original.subarray(0x3100)]);
  });

  it('turns a throwing hook into a blocked write and never uploads', async () => {
    const upload = vi.fn();
    const radio = {
      prepareWriteImage: async () => {
        throw new RangeError('bad channel');
      },
      upload,
    } as unknown as CloneImageRadio;
    const session = createRadioSession({
      descriptor: KT_WP12_DESCRIPTOR,
      pipe: {} as never,
      radio,
    });
    await expect(
      uploadPreparedRadioWrite(session, egress, undefined, { channels: [], organisation: {} }),
    ).rejects.toBeInstanceOf(RadioWriteBlockedError);
    expect(upload).not.toHaveBeenCalled();
  });

  it('writeReadsBeforeTransmit is false for a stub without the hook', () => {
    const session = { radio: {} } as unknown as RadioSession;
    expect(writeReadsBeforeTransmit(session)).toBe(false);
  });
});
