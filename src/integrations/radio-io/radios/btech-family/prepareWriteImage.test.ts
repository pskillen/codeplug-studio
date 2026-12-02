import { describe, expect, it } from 'vitest';
import { RadioWrongIdentError } from '../../kit/errors.ts';
import { memoryMapFromBytes } from '../../kit/memoryMap.ts';
import { expectEventsFollowPlan, stageRecorder } from '../../plannedStagesTestKit.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import { FakeBtechRadio } from './__fixtures__/fakeBtechRadio.ts';
import { buildSyntheticBtechImage } from './__fixtures__/syntheticImage.ts';
import { KT_WP12_LAYOUT } from './layout.ts';
import { createBtechPlanStages } from './plannedStages.ts';
import { createBtechCloneProtocol } from './protocol.ts';

const layout = {
  ...KT_WP12_LAYOUT,
  settleAfterIdentMs: 0,
  restartMinWaitMs: 0,
  restartQuietMs: 0,
  restartWaitMs: 0,
};

const dto = (over: Partial<RadioChannelDto> = {}): RadioChannelDto => ({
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

async function setup(image = buildSyntheticBtechImage(layout)) {
  const fake = new FakeBtechRadio(image.slice());
  const radio = createBtechCloneProtocol(layout);
  await radio.connect(fake, { handshake: 'none' });
  return { fake, radio, image };
}

const messages = (f: { kind: string; message?: string }[]) => f.map((x) => x.message ?? '');

describe('BtechCloneProtocol.prepareWriteImage', () => {
  it('leaves a 485 MHz channel empty and lists it as a problem', async () => {
    const { radio } = await setup();
    const { image, findings } = await radio.prepareWriteImage(
      {
        channels: [
          dto({ slotIndex: 1 }),
          dto({ slotIndex: 12, wireName: 'GB3XX', rxHz: 485_012_500, txHz: 485_012_500 }),
        ],
        organisation: {},
      },
      {},
    );
    const problem = findings.find((f) => f.severity === 'problem')!;
    expect((problem as { message: string }).message).toContain('slot 12 GB3XX 485.0125 MHz');
    expect([...image.get(12 * 16, 16)]).toEqual(new Array(16).fill(0xff));
    expect(image.get(16, 1)[0]).not.toBe(0xff);
  });

  it('keeps record 0 and its name exactly as the pre-write read found them', async () => {
    const img = buildSyntheticBtechImage(layout);
    img.set([0x00, 0x00, 0x55, 0x14, 0x00, 0x00, 0x55, 0x14, 0, 0, 0, 0, 0, 0, 0, 0x04], 0);
    img.set([0x5a, 0x45, 0x52, 0x4f, 0xff, 0xff, 0xff], layout.namesOffset);
    const { radio } = await setup(img);
    const { image } = await radio.prepareWriteImage(
      { channels: [dto({ slotIndex: 1 })], organisation: {} },
      {},
    );
    expect([...image.get(0, 16)]).toEqual([...img.subarray(0, 16)]);
    expect([...image.get(layout.namesOffset, 16)]).toEqual([
      ...img.subarray(layout.namesOffset, layout.namesOffset + 16),
    ]);
    expect(image.get(16, 1)[0]).not.toBe(0xff);
  });

  it("uses the radio's narrower band block", async () => {
    const img = buildSyntheticBtechImage(layout, {
      bands: { vhf: [136, 174], uhf: [400, 470] },
    });
    const { radio } = await setup(img);
    const { image, findings } = await radio.prepareWriteImage(
      { channels: [dto({ slotIndex: 3, rxHz: 475_000_000, txHz: 475_000_000 })], organisation: {} },
      {},
    );
    expect([...image.get(2 * 16, 16)]).toEqual(new Array(16).fill(0xff));
    expect(messages(findings as never)[0]).toContain('475.0000 MHz');
  });

  it('falls back to the defaults with an info finding on a garbage block', async () => {
    const img = buildSyntheticBtechImage(layout, { bands: 'garbage' });
    const { radio } = await setup(img);
    const { findings } = await radio.prepareWriteImage({ channels: [dto()], organisation: {} }, {});
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe('info');
    expect((findings[0] as { message: string }).message).toContain('136–174 and 400–480 MHz');
  });

  it('refuses an image without WP3094 before encoding', async () => {
    const img = buildSyntheticBtechImage(layout, { fingerprint: 'XX0000' });
    const { radio } = await setup(img);
    const err = await radio
      .prepareWriteImage({ channels: [dto()], organisation: {} }, {})
      .catch((e) => e);
    expect(err).toBeInstanceOf(RadioWrongIdentError);
    expect(err.sent).toBe('nothing-sent');
    expect(err.retry).toBe('none');
  });

  it('an unchanged build uploads the pre-write image byte for byte', async () => {
    const img = buildSyntheticBtechImage(layout);
    img.set([0x00, 0x00, 0x55, 0x14, 0x00, 0x00, 0x55, 0x14, 0, 0, 0, 0, 0, 0, 0, 0x04], 0);
    img.set([0x47, 0x42, 0x33, 0x58, 0x58, 0xff, 0xff], layout.namesOffset);
    const { fake, radio } = await setup(img);
    const decoded = radio.decodeChannels(memoryMapFromBytes(img));
    const { image } = await radio.prepareWriteImage({ channels: decoded, organisation: {} }, {});
    await radio.upload(image, {});
    const sent = fake.writes.filter((w) => w.length === 21);
    const bytes = new Uint8Array(sent.length * 16);
    sent.forEach((w, i) => bytes.set(w.subarray(5), i * 16));
    expect([...bytes]).toEqual([...img.subarray(0, layout.uploadEnd)]);
  });

  it('stages follow the plan', async () => {
    const { radio } = await setup();
    const rec = stageRecorder();
    const { image } = await radio.prepareWriteImage(
      { channels: [dto()], organisation: {} },
      { onProgress: rec.onProgress },
    );
    await radio.upload(image, { onProgress: rec.onProgress });
    expectEventsFollowPlan(createBtechPlanStages(layout)('write', {} as never), rec.events);
  });
});
