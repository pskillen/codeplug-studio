import { describe, expect, it, vi } from 'vitest';
import { RadioInterlockError } from '../../kit/errors.ts';
import { FakeMm9pdyRadio, settle } from './__fixtures__/fakeMm9pdyRadio.ts';
import { buildForeignImage } from './__fixtures__/syntheticImage.ts';
import type { MemoryState, RadioHello } from './commands.ts';
import { KtWp12Mm9pdyLink } from './link.ts';
import { REPLACE_INTERLOCK_KEY, SafetyBackup, needsReplace } from './safetyBackup.ts';

const HELLO: RadioHello = {
  firmware: '0.1.0',
  formatMajor: 1,
  formatMinor: 0,
  memory: 'unknown',
  loadBegun: false,
  calibration: null,
  loaded: null,
};
const changed = (image: Uint8Array) => {
  const other = image.slice();
  other[0x2000]! ^= 1;
  return other;
};

/** A complete proof, unless `over` or `skip` takes a piece out of it. */
function proofFor(
  connection: object,
  over: { hello?: RadioHello; first?: Uint8Array; second?: Uint8Array; saved?: Uint8Array } = {},
  skip?: 'save' | 'confirm-save' | 'confirm-load' | 'read-again',
  again: { hello?: RadioHello; image?: Uint8Array } = {},
) {
  const first = over.first ?? buildForeignImage();
  const hello = over.hello ?? HELLO;
  const proof = new SafetyBackup({ connection, hello, first, second: over.second ?? first });
  if (skip !== 'save') proof.fileSaved('backup.zip', over.saved ?? first);
  if (skip !== 'confirm-save') proof.confirmSaved(true);
  if (skip !== 'confirm-load') proof.confirmLoad(true);
  if (skip !== 'read-again') proof.readAgain(again.hello ?? hello, again.image ?? first);
  return proof;
}

/** Try a BEGIN with that proof over a memory that isn't ours. */
async function begin(make: (link: KtWp12Mm9pdyLink) => unknown) {
  vi.useFakeTimers();
  try {
    const radio = new FakeMm9pdyRadio(buildForeignImage());
    const link = new KtWp12Mm9pdyLink(radio);
    await settle(link.hello());
    const err: unknown = await settle(
      link.begin(make(link) as SafetyBackup).then(
        () => null,
        (e: unknown) => e,
      ),
    );
    return { err, begins: radio.frames.filter((f) => f.type === 0x11).map((f) => f.payload[0]) };
  } finally {
    vi.useRealTimers();
  }
}

describe('the replace interlock', () => {
  it('lets BEGIN carry the replace flag with a complete proof', async () => {
    expect(await begin((link) => proofFor(link))).toEqual({ err: null, begins: [1] });
  });

  it.each<[string, RegExp, (link: KtWp12Mm9pdyLink) => unknown]>([
    ['something that only looks like a proof', /no backup/, () => ({ assertComplete: () => {} })],
    ['a copy of the class’s methods', /no backup/, () => ({ ...proofFor({}) })],
    ['another connection', /another connection/, () => proofFor({})],
    [
      'a memory that is ours',
      /isn’t one that has to be replaced/,
      (link) => proofFor(link, { hello: { ...HELLO, memory: 'good' } }),
    ],
    [
      'a half-loaded memory',
      /isn’t one that has to be replaced/,
      (link) => proofFor(link, { hello: { ...HELLO, memory: 'half-loaded' } }),
    ],
    [
      'part of the memory',
      /isn’t the whole memory/,
      (link) => proofFor(link, { first: buildForeignImage().slice(0, 0x3000) }),
    ],
    [
      'two reads that differ',
      /two reads for the backup differ/,
      (link) => proofFor(link, { second: changed(buildForeignImage()) }),
    ],
    ['no file', /hasn’t been saved/, (link) => proofFor(link, {}, 'save')],
    [
      'a file that holds something else',
      /saved file doesn’t hold/,
      (link) => proofFor(link, { saved: changed(buildForeignImage()) }),
    ],
    [
      'no word that it is saved',
      /confirmed that the backup/,
      (link) => proofFor(link, {}, 'confirm-save'),
    ],
    [
      'no word that it may go',
      /confirmed that it may be replaced/,
      (link) => proofFor(link, {}, 'confirm-load'),
    ],
    ['no read just before', /wasn’t read again/, (link) => proofFor(link, {}, 'read-again')],
    [
      'a radio that says something else about itself',
      /no longer says the same/,
      (link) => proofFor(link, {}, undefined, { hello: { ...HELLO, firmware: '0.1.1' } }),
    ],
    [
      'a memory that changed',
      /no longer matches the backup/,
      (link) => proofFor(link, {}, undefined, { image: changed(buildForeignImage()) }),
    ],
  ])('refuses %s, and sends nothing', async (_, why, make) => {
    const { err, begins } = await begin(make);
    expect(err).toBeInstanceOf(RadioInterlockError);
    expect(err).toMatchObject({
      message: expect.stringMatching(why) as string,
      interlockKey: REPLACE_INTERLOCK_KEY,
      sent: 'nothing-sent',
    });
    expect(begins).toEqual([]);
  });

  it('judges by its own copies, whatever happens to the arrays it was given or gave', () => {
    const arrays = { first: buildForeignImage(), second: buildForeignImage() };
    const saved = buildForeignImage();
    const again = buildForeignImage();
    const link = {};
    const proof = new SafetyBackup({ connection: link, hello: HELLO, ...arrays });
    proof.fileSaved('backup.zip', saved);
    proof.confirmSaved(true);
    proof.confirmLoad(true);
    proof.readAgain(HELLO, again);
    for (const array of [arrays.first, arrays.second, proof.image, saved, again]) {
      array[0x2000]! ^= 1;
      expect(() => proof.assertComplete(link, 'load')).not.toThrow();
    }
    expect(proof.image).toEqual(buildForeignImage());
  });

  it('takes the word back when the file is saved again', () => {
    const proof = proofFor({});
    expect(proof.confirmed).toBe(true);
    proof.fileSaved('backup-2.zip', proof.image);
    expect(proof.confirmed).toBe(false);
    expect(proof.fileName).toBe('backup-2.zip');
  });

  it('is for memories that hold something that isn’t ours', () => {
    const states: MemoryState[] = ['good', 'half-loaded', 'blank', 'unknown', 'other-version'];
    expect(states.filter(needsReplace)).toEqual(['blank', 'unknown', 'other-version']);
    expect((['closed', 'being-read', 'no-answer'] as const).some(needsReplace)).toBe(false);
  });
});
