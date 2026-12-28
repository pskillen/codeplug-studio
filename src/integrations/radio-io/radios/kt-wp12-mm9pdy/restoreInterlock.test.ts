/** RESTORE and SEAL frame by frame: what goes out, what is refused before it does, and what an answer means. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crc32Ieee } from '../../kit/checksums.ts';
import { RadioInterlockError, RadioIoError } from '../../kit/errors.ts';
import { FakeMm9pdyRadio, settle, type FakeRadioOptions } from './__fixtures__/fakeMm9pdyRadio.ts';
import { savedFile } from './__fixtures__/savedFile.ts';
import {
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
  onRadio,
} from './__fixtures__/syntheticImage.ts';
import { COMMAND } from './commands.ts';
import type { Frame } from './frame.ts';
import { IMAGE_SIZE, RESTORE_PAGE_ADDRESSES } from './layout.ts';
import { KtWp12Mm9pdyLink } from './link.ts';
import { OWN_RADIO_INTERLOCK_KEY } from './restoreInterlock.ts';
import { REPLACE_INTERLOCK_KEY, SafetyBackup } from './safetyBackup.ts';
import type { SavedBackup } from './savedBackup.ts';
import { assertCommandAllowed } from './writeFence.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const radioImage = () => buildMm9pdyImage({ check: 'none' });
/** What this radio held under the stock firmware. */
const stockData = () => onRadio(buildForeignImage(), radioImage());
const address = (f: Frame) => (f.payload[0]! << 8) | f.payload[1]!;
const sent = (radio: FakeMm9pdyRadio, type: number) => radio.frames.filter((f) => f.type === type);

async function readAll(link: KtWp12Mm9pdyLink, from = 0): Promise<Uint8Array> {
  const image = new Uint8Array(IMAGE_SIZE);
  for (let at = from; at < IMAGE_SIZE; at += 64) image.set(await link.read(at, 64), at);
  return image;
}

async function connected(image = radioImage(), opts?: FakeRadioOptions) {
  const radio = new FakeMm9pdyRadio(image, opts);
  const link = new KtWp12Mm9pdyLink(radio);
  const hello = await settle(link.hello());
  const held = await settle(readAll(link));
  const replaces = new SafetyBackup({
    connection: link,
    hello,
    first: held,
    second: held,
    replacedBy: 'restore',
  });
  replaces.fileSaved('now.zip', held);
  replaces.confirmSaved(true);
  replaces.confirmLoad(true);
  replaces.readAgain(hello, held);
  return { radio, link, hello, held, replaces };
}
async function failure(work: Promise<unknown>): Promise<RadioIoError> {
  const err: unknown = await settle(
    work.then(
      () => null,
      (e: unknown) => e,
    ),
  );
  expect(err).toBeInstanceOf(RadioIoError);
  return err as RadioIoError;
}

describe('RESTORE', () => {
  it('sends the file’s 196 pages from the top down, and nothing from 3100 up', async () => {
    const { radio, link, replaces } = await connected();
    link.startRestore(savedFile(stockData()), replaces);
    for (const at of RESTORE_PAGE_ADDRESSES) await settle(link.restorePage(at));
    const pages = [...new Set(sent(radio, COMMAND.RESTORE).map(address))];
    expect(pages).toEqual(Array.from({ length: 196 }, (_, i) => 0x30c0 - i * 64));
    expect(radio.image).toEqual(stockData());
  });

  it('can’t be made to send anything at 3100 or above, whatever page is asked for', async () => {
    const image = radioImage();
    const { radio, link, replaces } = await connected(image);
    link.startRestore(savedFile(stockData()), replaces);
    for (let at = 0x3100; at <= 0xffff; at++) {
      if (at > 0x4100 && at % 509) continue;
      expect(await failure(link.restorePage(at))).toBeInstanceOf(RadioInterlockError);
    }
    expect(sent(radio, COMMAND.RESTORE)).toEqual([]);
  });

  it('forgets which radio it read once the session is closed', async () => {
    const { link } = await connected();
    const file = savedFile(stockData());
    expect(() => link.assertOwnRadio(file)).not.toThrow();
    await settle(link.end());
    expect(() => link.assertOwnRadio(file)).toThrow(RadioInterlockError);
  });

  it('lets no frame at all through that would write at 3100 or above', () => {
    let seed = 7;
    const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
    let passed = 0;
    for (let i = 0; i < 60_000; i++) {
      const type = i % 3 ? [0x12, 0x15][random(2)]! : random(256);
      const payload = Uint8Array.from({ length: i % 5 ? 66 : random(129) }, () => random(256));
      if (i % 2 && payload.length > 1) payload[1]! &= 0xc0;
      try {
        assertCommandAllowed(type, payload);
      } catch {
        continue;
      }
      passed++;
      const writes = type === COMMAND.WRITE || type === COMMAND.RESTORE;
      if (writes) expect(((payload[0]! << 8) | payload[1]!) + 64).toBeLessThanOrEqual(0x3100);
      expect(type).toBeLessThan(0x40);
    }
    expect(passed).toBeGreaterThan(1_000);
  });

  type Setup = Awaited<ReturnType<typeof connected>>;
  it.each<[string, RegExp, string, (s: Setup) => void | Promise<void>]>([
    [
      'another radio’s backup',
      /doesn’t match this radio/,
      OWN_RADIO_INTERLOCK_KEY,
      ({ link, replaces }) => link.startRestore(savedFile(buildForeignImage()), replaces),
    ],
    [
      'a backup with other factory data and the same calibration',
      /identity or factory data.*another radio, or that part of this radio has changed since/,
      OWN_RADIO_INTERLOCK_KEY,
      ({ link, replaces }) => {
        const other = stockData();
        other[0x3150]! ^= 1;
        link.startRestore(savedFile(other), replaces);
      },
    ],
    [
      'something that only looks like a file',
      /no checked backup/,
      OWN_RADIO_INTERLOCK_KEY,
      ({ link, replaces }) => {
        const file = savedFile(stockData());
        const fake = { page: (at: number) => file.page(at), hasSameOwnArea: () => true };
        link.startRestore(fake as unknown as SavedBackup, replaces);
      },
    ],
    [
      'a radio not read in this session',
      /hasn’t read the part/,
      OWN_RADIO_INTERLOCK_KEY,
      async ({ link, replaces }) => {
        link.startRestore(savedFile(stockData()), replaces);
        await settle(link.hello());
      },
    ],
    [
      'a radio read but for one page',
      /hasn’t read the part/,
      OWN_RADIO_INTERLOCK_KEY,
      async ({ link, replaces }) => {
        link.startRestore(savedFile(stockData()), replaces);
        await settle(link.hello());
        await settle(readAll(link, 0x3140));
      },
    ],
    [
      'no backup of what is there now',
      /no backup of it/,
      REPLACE_INTERLOCK_KEY,
      ({ link }) => link.startRestore(savedFile(stockData()), null as unknown as SafetyBackup),
    ],
    [
      'a backup of it made for a load',
      /wasn’t made for a restore/,
      REPLACE_INTERLOCK_KEY,
      ({ link, hello, held }) => {
        const load = new SafetyBackup({ connection: link, hello, first: held, second: held });
        load.fileSaved('now.zip', held);
        load.confirmSaved(true);
        load.confirmLoad(true);
        load.readAgain(hello, held);
        link.startRestore(savedFile(stockData()), load);
      },
    ],
    [
      'a backup of it nobody confirmed',
      /confirmed that the backup/,
      REPLACE_INTERLOCK_KEY,
      ({ link, replaces }) => {
        replaces.confirmSaved(false);
        link.startRestore(savedFile(stockData()), replaces);
      },
    ],
    [
      'no yes to replacing it',
      /confirmed that it may be replaced/,
      REPLACE_INTERLOCK_KEY,
      ({ link, replaces }) => {
        replaces.confirmLoad(false);
        link.startRestore(savedFile(stockData()), replaces);
      },
    ],
  ])('is refused with %s, before a byte is sent', async (_, why, key, prepare) => {
    const s = await connected();
    await prepare(s);
    const err = await failure(s.link.restorePage(0x30c0));
    expect(err).toBeInstanceOf(RadioInterlockError);
    expect(err).toMatchObject({
      message: expect.stringMatching(why) as string,
      interlockKey: key,
      sent: 'nothing-sent',
    });
    expect(sent(s.radio, COMMAND.RESTORE)).toEqual([]);
  });

  it('is refused on a radio whose calibration is blank', async () => {
    const image = radioImage();
    image.fill(0xff, 0x3c00, 0x3e00);
    const { link, replaces } = await connected(image);
    link.startRestore(savedFile(stockData()), replaces);
    expect((await failure(link.restorePage(0x30c0))).message).toMatch(/calibration is blank/);
  });

  it('is refused when the page isn’t the file’s', async () => {
    const { radio, link, replaces } = await connected();
    const file = savedFile(stockData());
    const page = file.page.bind(file);
    let asked = 0;
    // The link takes the page first, and the check looks it up again.
    file.page = (at) => (asked++ ? page(at) : new Uint8Array(64));
    link.startRestore(file, replaces);
    expect((await failure(link.restorePage(0x30c0))).message).toMatch(/isn’t what the backup/);
    expect(sent(radio, COMMAND.RESTORE)).toEqual([]);
  });

  it('doesn’t let its proof carry a BEGIN', async () => {
    const { radio, link, replaces } = await connected(stockData());
    expect((await failure(link.begin(replaces))).message).toMatch(/wasn’t made for a load/);
    expect(sent(radio, COMMAND.BEGIN)).toEqual([]);
  });
});

describe('SEAL', () => {
  it('carries the checksum of the file’s calibration, not the one the radio reports', async () => {
    const { radio, link, hello } = await connected(radioImage(), { calibrationCrc: 0x12345678 });
    expect(hello.calibration).toEqual({ seal: 'none', crc: 0x12345678 });
    const err = await failure(link.seal(savedFile(stockData())));
    const [frame] = sent(radio, COMMAND.SEAL);
    const carried = new DataView(frame!.payload.buffer, frame!.payload.byteOffset).getUint32(0);
    expect(carried).toBe(crc32Ieee(radioImage().subarray(0x3c00, 0x3e00)));
    expect(err).toMatchObject({ status: 7, sent: 'nothing-saved', retry: 'none' });
    expect(err.message).toMatch(/calibration has changed since that backup.*won’t allow/);
    expect(err.message).not.toMatch(/new backup|another backup|again/);
  });

  it.each<[string, () => SavedBackup, RegExp]>([
    ['another radio’s backup', () => savedFile(buildForeignImage()), /doesn’t match this radio/],
    ['no file', () => ({ calibrationCrc: 1 }) as SavedBackup, /no checked backup/],
  ])('is refused with %s, before a byte is sent', async (_, file, why) => {
    const { radio, link } = await connected();
    const err = await failure(link.seal(file()));
    expect(err).toBeInstanceOf(RadioInterlockError);
    expect(err.message).toMatch(why);
    expect(sent(radio, COMMAND.SEAL)).toEqual([]);
  });

  it('is refused with a checksum that isn’t the file’s, and to a radio not read', async () => {
    const { radio, link } = await connected();
    const file = savedFile(stockData());
    const real = file.calibrationCrc;
    let asked = 0;
    Object.defineProperty(file, 'calibrationCrc', { get: () => (asked++ ? real : 1) });
    expect((await failure(link.seal(file))).message).toMatch(/checksum isn’t the one/);
    await settle(link.hello());
    expect((await failure(link.seal(savedFile(stockData())))).message).toMatch(/hasn’t read/);
    expect(sent(radio, COMMAND.SEAL)).toEqual([]);
  });

  it('is refused on a radio whose calibration is blank', async () => {
    const image = radioImage();
    image.fill(0xff, 0x3c00, 0x3e00);
    const { radio, link } = await connected(image);
    expect((await failure(link.seal(savedFile(stockData())))).message).toMatch(/is blank/);
    expect(sent(radio, COMMAND.SEAL)).toEqual([]);
  });
});

/** Each command as one call, for what they have in common: one question at the radio. */
describe.each([
  [
    'RESTORE',
    COMMAND.RESTORE,
    (link: KtWp12Mm9pdyLink, replaces: SafetyBackup, signal?: AbortSignal) => {
      link.startRestore(savedFile(stockData()), replaces);
      return link.restorePage(0x30c0, signal);
    },
  ],
  [
    'SEAL',
    COMMAND.SEAL,
    (link: KtWp12Mm9pdyLink, _: SafetyBackup, signal?: AbortSignal) =>
      link.seal(savedFile(stockData()), signal),
  ],
] as const)('the question a %s puts at the radio', (_, type, ask) => {
  const statuses = (n: Record<number, 'drop' | { status: number }>): FakeRadioOptions['fault'] => {
    let count = 0;
    const seen = new Map<number, number>();
    return (nth, frame) => {
      if (frame.type !== type) return undefined;
      if (!seen.has(nth)) seen.set(nth, ++count);
      return n[seen.get(nth)!];
    };
  };

  it('waits a minute for a yes, keeping the session open', async () => {
    const { radio, link, replaces } = await connected(undefined, { personMs: 60_000 });
    await settle(ask(link, replaces));
    expect(radio.sessionOpen).toBe(true);
    expect(new Set(sent(radio, type).map((f) => f.seq)).size).toBe(1);
  });

  it('that is answered no has changed nothing', async () => {
    const { radio, link, replaces } = await connected(undefined, { person: 'no' });
    const before = radio.image.slice();
    const err = await failure(ask(link, replaces));
    expect(err).toMatchObject({ status: 9, sent: 'nothing-saved', retry: 'reconnect' });
    expect(err.message).toMatch(/somebody said no, or nobody answered/);
    expect(radio.image).toEqual(before);
  });

  it('that nobody answers ends after a minute and a half', async () => {
    const { link, replaces } = await connected(undefined, { person: 'nobody' });
    const from = Date.now();
    const err = await failure(ask(link, replaces));
    expect(err).toMatchObject({ status: 10, sent: 'nothing-saved' });
    expect(Date.now() - from).toBeGreaterThanOrEqual(90_000);
    expect(Date.now() - from).toBeLessThan(95_000);
  });

  it('can be cancelled, and nothing has changed', async () => {
    const { radio, link, replaces } = await connected(undefined, { person: 'nobody' });
    const before = radio.image.slice();
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 20_000);
    expect(await failure(ask(link, replaces, stop.signal))).toMatchObject({
      name: 'RadioAbortedError',
      sent: 'nothing-saved',
    });
    expect(radio.image).toEqual(before);
  });

  it('is answered no for certain, even after a lost answer', async () => {
    const fault = statuses({ 1: 'drop' });
    const { link, replaces } = await connected(undefined, { person: 'no', fault });
    expect(await failure(ask(link, replaces))).toMatchObject({ sent: 'nothing-saved' });
  });

  it.each([1, 4, 11, 15])(
    'is uncertain after a lost answer, a restart and then a %i',
    async (status) => {
      const all = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [i + 2, { status }]));
      const { radio, link, replaces } = await connected(undefined, {
        personMs: 0,
        fault: statuses({ 1: 'drop', ...all }),
      });
      // It did the first one, then lost its power for a moment: it can no longer say so.
      setTimeout(() => radio.restart(), 200);
      expect(await failure(ask(link, replaces))).toMatchObject({ status, sent: 'may-hold-part' });
    },
  );

  it('is asked once when the answer to it is lost', async () => {
    const { radio, link, replaces } = await connected(undefined, {
      personMs: 0,
      fault: statuses({ 1: 'drop' }),
    });
    await settle(ask(link, replaces));
    expect(sent(radio, type)).toHaveLength(2);
    expect(link.leaves).toBe(type === COMMAND.SEAL ? 'write-complete' : 'may-hold-part');
  });
});

describe('the pretend radio', () => {
  it('wants a restore from the top down, and takes the last page twice', async () => {
    const { link, replaces, radio } = await connected();
    link.startRestore(savedFile(stockData()), replaces);
    expect(await failure(link.restorePage(0x3080))).toMatchObject({ status: 13 });
    for (const at of [0x30c0, 0x30c0, 0x3080, 0x3080]) await settle(link.restorePage(at));
    expect(await failure(link.restorePage(0x30c0))).toMatchObject({ status: 13 });
    expect(await failure(link.restorePage(0x3000))).toMatchObject({
      status: 13,
      sent: 'may-hold-part',
    });
    expect(radio.image.subarray(0x3100)).toEqual(radioImage().subarray(0x3100));
  });

  it.each([
    ['not ours', stockData],
    ['half loaded', () => buildMm9pdyImage({ header: { complete: false } })],
  ])('answers a SEAL over a memory that is %s with 6', async (_, make) => {
    const { link } = await connected(make());
    const err = await failure(link.seal(savedFile(stockData())));
    expect(err).toMatchObject({ status: 6, sent: 'nothing-saved' });
    expect(err.message).toMatch(/Write a codeplug to it first/);
  });

  it('remembers a yes to SEAL after it starts again', async () => {
    const { link } = await connected();
    await settle(link.seal(savedFile(stockData())));
    await settle(link.end());
    expect((await settle(link.hello())).calibration?.seal).toBe('good');
  });

  it('reports each state of the calibration check', async () => {
    const blank = radioImage();
    blank.fill(0xff, 0x3c00, 0x3e00);
    const seals = [];
    for (const image of [
      buildMm9pdyImage(),
      radioImage(),
      buildMm9pdyImage({ check: 'differs' }),
      blank,
      buildBlankImage(),
    ]) {
      seals.push((await connected(image)).hello.calibration?.seal);
    }
    expect(seals).toEqual(['good', 'none', 'differs', 'blank', undefined]);
  });
});
