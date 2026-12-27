import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryMapFromBytes, memoryMapToBytes } from '../../kit/memoryMap.ts';
import { createRadioSession } from '../../kit/session.ts';
import type { ProgressUpdate } from '../../types.ts';
import { regionsFromDownload } from '../../backup/regionsFromDownload.ts';
import { FakeMm9pdyRadio, settle, type FakeRadioOptions } from './__fixtures__/fakeMm9pdyRadio.ts';
import {
  FIXTURE_CHANNEL,
  MADE_UP_CALIBRATION,
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
} from './__fixtures__/syntheticImage.ts';
import { KT_WP12_MM9PDY_DESCRIPTOR as DESCRIPTOR } from './descriptor.ts';
import { ADDRESS, KT_WP12_MM9PDY_MODEL_ID, putUint, recordCrc } from './layout.ts';
import { KtWp12Mm9pdyProtocol } from './protocol.ts';
import { encodeChannel } from './records.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

async function connect(image: Uint8Array, opts?: FakeRadioOptions) {
  const pipe = new FakeMm9pdyRadio(image, opts);
  const radio = new KtWp12Mm9pdyProtocol();
  await settle(radio.connect(pipe));
  return { pipe, radio, session: createRadioSession({ descriptor: DESCRIPTOR, pipe, radio }) };
}

describe('KT-WP12 MM9PDY download', () => {
  it.each([
    ['ours', () => buildMm9pdyImage()],
    ['blank', buildBlankImage],
    ['another firmware’s', buildForeignImage],
    ['half loaded', () => buildMm9pdyImage({ header: { complete: false } })],
    ['of another version', () => buildMm9pdyImage({ header: { major: 2 } })],
  ])('reads all 16 KB of a memory that is %s, and writes nothing', async (_, make) => {
    const { pipe, radio } = await connect(make());
    const image = await settle(radio.download({}));
    expect(memoryMapToBytes(image)).toEqual(make());
    expect(pipe.image).toEqual(make());
    expect(new Set(pipe.frames.map((f) => f.type))).toEqual(new Set([0x01, 0x10]));
    expect(radio.readFirmware()).toBe('MM9PDY 0.1.0');
  });

  it('keeps neither copy when two reads differ', async () => {
    const { pipe, radio } = await connect(buildMm9pdyImage());
    const work = radio.download({
      onProgress: ({ cur, max }) => {
        if (cur === max) pipe.image[MADE_UP_CALIBRATION.start]! ^= 1;
      },
    });
    await expect(settle(work)).rejects.toThrow(/two copies differ/);
  });

  it('emits exactly the planned stages', async () => {
    const { radio } = await connect(buildMm9pdyImage());
    const seen: ProgressUpdate[] = [];
    await settle(radio.download({ onProgress: (p) => seen.push(p) }));
    const plan = DESCRIPTOR.planStages!('read', {});
    expect([...new Set(seen.map((p) => p.stage))]).toEqual(plan.map((s) => s.label));
    expect(DESCRIPTOR.planStages!('backup', {})).toEqual(plan);
  });

  it('reads after the user took longer than the session lasts', async () => {
    const { radio } = await connect(buildMm9pdyImage());
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await settle(radio.download({}))).size).toBe(0x4000);
  });

  it('ends the session on disconnect, and when connecting fails', async () => {
    const { pipe, radio } = await connect(buildMm9pdyImage());
    await settle(radio.disconnect());
    expect(pipe.ends).toBe(1);

    const other = new FakeMm9pdyRadio(buildMm9pdyImage(), { protocolVersion: 9 });
    await expect(settle(new KtWp12Mm9pdyProtocol().connect(other))).rejects.toThrow();
    expect(other.ends).toBe(1);
  });
});

describe('KT-WP12 MM9PDY Restore', () => {
  it('is not the one other radios have: it needs the file’s own radio (restore.test.ts)', () => {
    expect('restoreFromBackup' in new KtWp12Mm9pdyProtocol()).toBe(false);
  });
});

describe('KT-WP12 MM9PDY backup regions', () => {
  it('cover every byte once, with calibration and identity to look at only', () => {
    const bytes = buildForeignImage();
    const { regions } = regionsFromDownload({
      modelId: KT_WP12_MM9PDY_MODEL_ID,
      image: memoryMapFromBytes(bytes),
    });
    const parts = DESCRIPTOR.hydration.extractHydration(memoryMapFromBytes(bytes));
    expect(parts.retain.radioModelId).toBe(KT_WP12_MM9PDY_MODEL_ID);
    let next = 0;
    for (const region of regions) {
      expect(region.address).toBe(next);
      next += region.byteLength;
    }
    expect(next).toBe(0x4000);
    expect(regions.filter((r) => r.restoreRole === 'inspect-only').map((r) => r.address)).toEqual([
      0x3100,
    ]);
  });
});

describe('KT-WP12 MM9PDY read into library', () => {
  it('hands over channels, zones and what it left out', async () => {
    const { session } = await connect(buildMm9pdyImage());
    const read = await settle(DESCRIPTOR.readIntoLibrary!.read(session, {}));
    expect(read).toMatchObject({
      modelLabel: 'QYT KT-WP12 (MM9PDY firmware)',
      profileId: 'radio-io-kt-wp12-mm9pdy',
      firmwareLabel: 'MM9PDY 0.1.0',
      notes: [expect.stringMatching(/^Calibration check: .*may transmit/)],
    });
    expect(
      read.channels.map((c) => [c.slotIndex, c.powerPercent, c.scanAdd, c.rxOnly, c.busyLock]),
    ).toEqual([
      [1, 100, true, false, false],
      [2, 50, true, false, false],
      [7, 20, false, true, true],
      [256, 100, true, false, false],
    ]);
    expect(read.zones).toEqual([
      { wireName: 'Local', channelNumbers: [2] },
      { wireName: 'Zone 2', channelNumbers: [1, 2] },
      { wireName: 'Unused', channelNumbers: [] },
      { wireName: 'Zone 16', channelNumbers: [256] },
    ]);
  });

  it('reads busy lock by tone as busy lock, and says so', async () => {
    const image = buildMm9pdyImage();
    image.set(encodeChannel(0, { ...FIXTURE_CHANNEL, busyLock: 'tone' }).bytes, ADDRESS.CHANNELS);
    const { session } = await connect(image);
    const read = await settle(DESCRIPTOR.readIntoLibrary!.read(session, {}));
    expect(read.channels.map((c) => c.busyLock)).toEqual([true, false, true, false]);
    expect(read.notes.slice(1)).toEqual([
      expect.stringMatching(/busy lock by tone.*read as that: 1\./),
    ]);
    expect(read.droppedFields).not.toContain('Busy lock');
  });

  it('names a channel that has no name after its number', async () => {
    const image = buildMm9pdyImage();
    const record = image.subarray(ADDRESS.CHANNELS, ADDRESS.CHANNELS + 32);
    record.fill(0, 14, 30);
    putUint(record, 30, 2, recordCrc('C', 0, record));
    const { session } = await connect(image);
    const read = await settle(DESCRIPTOR.readIntoLibrary!.read(session, {}));
    expect(read.channels[0]).toMatchObject({ slotIndex: 1, wireName: 'Channel 1' });
  });

  it('names a damaged channel and reads the rest', async () => {
    const image = buildMm9pdyImage();
    image[ADDRESS.CHANNELS + 3]! ^= 1;
    const { session } = await connect(image);
    const read = await settle(DESCRIPTOR.readIntoLibrary!.read(session, {}));
    expect(read.channels).toHaveLength(3);
    expect(read.notes.slice(1)).toEqual([
      'Skipped damaged channels: 1 (its checksum is wrong). The rest were read.',
    ]);
  });

  it.each([
    ['another firmware’s', buildForeignImage, /no MM9PDY codeplug yet.*save a backup/],
    [
      'half loaded',
      () => buildMm9pdyImage({ header: { complete: false } }),
      /stopped before it was finished/,
    ],
  ])('explains a memory that is %s', async (_, make, message) => {
    const { session } = await connect(make());
    await expect(settle(DESCRIPTOR.readIntoLibrary!.read(session, {}))).rejects.toThrow(message);
  });
});
