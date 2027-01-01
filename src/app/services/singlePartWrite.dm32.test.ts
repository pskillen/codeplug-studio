import { describe, expect, it } from 'vitest';
import {
  changedRegions,
  includesText,
  LIB_B,
  memoryCrc,
  snapshot,
  write,
} from './__fixtures__/singlePartWrite.ts';
import { BOOK, BOOK_END, radioHoldingA, REGIONS } from './__fixtures__/statefulDm32.ts';

describe.each([
  ['radio-io-dm32uv', { library: '02c41735', both: '402d2087' }],
  ['radio-io-dm32uv-mm9pdy', { library: 'f9ed5c77', both: 'bb046bc5' }],
] as const)('%s: one part ticked', (profileId, crc) => {
  it.each([
    ['library', 3, 'PRIV-B1'],
    ['directory', 2, 'D1R'],
    ['both', 5, 'D1R'],
  ] as const)('contacts alone (%s) change only the address book', async (source, count, name) => {
    const { pipe, open } = await radioHoldingA(profileId);
    const before = snapshot(pipe.mem);
    const run = await write(
      await open(),
      profileId,
      LIB_B,
      { codeplug: false, contacts: true },
      source,
    );
    expect(changedRegions(before, pipe.mem, REGIONS)).toEqual(['address book']);
    expect(pipe.written.every((a) => a >= BOOK && a <= BOOK_END)).toBe(true);
    expect(pipe.page(BOOK)[0]).toBe(count);
    expect(includesText(new Map([[BOOK, pipe.page(BOOK)]]), name)).toBe(true);

    const read = ['Discover memory map', 'Pre-write read', 'Discover memory map'];
    expect(run.review?.plan?.map((s) => s.label)).toEqual([...read, 'Digital contacts']);
    expect(new Set(run.progress.map((p) => p.stage))).toEqual(
      new Set([...read, 'Digital contacts']),
    );
    expect(run.result.writeVerifyPending?.staging.chunks.map((c) => c.address)).toEqual(
      pipe.written,
    );
  });

  it('refuses contacts alone, having sent nothing, when the radio reports no address book', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    pipe.reportsBook = false;
    await expect(
      open().then((s) =>
        write(s, profileId, LIB_B, { codeplug: false, contacts: true }, 'library'),
      ),
    ).rejects.toThrow(/did not report where its address book is/);
    expect(pipe.written).toEqual([]);
  });

  it('contacts alone send nothing when the read fails', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const session = await open();
    session.radio.download = () => Promise.reject(new Error('read failed'));
    await expect(
      write(session, profileId, LIB_B, { codeplug: false, contacts: true }, 'library'),
    ).rejects.toThrow('read failed');
    expect(pipe.written).toEqual([]);
  });

  it.each(['library', 'both'] as const)(
    'codeplug and contacts (%s) leave the same bytes as before the single-part fix',
    async (source) => {
      const { pipe, open } = await radioHoldingA(profileId);
      await write(await open(), profileId, LIB_B, { codeplug: true, contacts: true }, source);
      expect(includesText(pipe.mem, 'PRIV-B1')).toBe(true);
      expect(memoryCrc(pipe.mem)).toBe(crc[source]);
    },
  );

  it.each([
    ['none', false],
    ['directory', true],
  ] as const)(
    'codeplug without library contacts (%s) differs from a full Write only in the address book',
    async (_, contacts) => {
      const full = await radioHoldingA(profileId);
      await write(
        await full.open(),
        profileId,
        LIB_B,
        { codeplug: true, contacts: true },
        'library',
      );
      const { pipe, open } = await radioHoldingA(profileId);
      await write(await open(), profileId, LIB_B, { codeplug: true, contacts }, 'directory');
      expect(
        changedRegions(full.pipe.mem, pipe.mem, REGIONS).filter((r) => r !== 'address book'),
      ).toEqual([]);
    },
  );
});
