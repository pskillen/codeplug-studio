/** Whole restores and approvals against the pretend radio: what is sent, what stops them, and what is said then. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RadioInterlockError, RadioIoError } from '../../kit/errors.ts';
import type { ProgressUpdate } from '../../types.ts';
import { ADDRESS, WORKING_STATE } from './layout.ts';
import { FakeMm9pdyRadio, settle, type FakeRadioOptions } from './__fixtures__/fakeMm9pdyRadio.ts';
import { savedFile } from './__fixtures__/savedFile.ts';
import {
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
  onRadio,
  putJournal,
} from './__fixtures__/syntheticImage.ts';
import { calibrationCheck } from './calibrationCheck.ts';
import { COMMAND } from './commands.ts';
import { KT_WP12_MM9PDY_DESCRIPTOR as DESCRIPTOR } from './descriptor.ts';
import type { Frame } from './frame.ts';
import { KtWp12Mm9pdyProtocol } from './protocol.ts';
import {
  ASK_STAGE,
  RESTORE_READ_BACK_STAGE,
  RESTORE_STAGE,
  onlyReceivesText,
  restoredMemoryText,
} from './restore.ts';
import type { SafetyBackup } from './safetyBackup.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const ours = () => buildMm9pdyImage({ check: 'none' });
const stockData = () => onRadio(buildForeignImage(), ours());
const at = (f: Frame) => (f.payload[0]! << 8) | f.payload[1]!;
const sent = (pipe: FakeMm9pdyRadio, type: number) => pipe.frames.filter((f) => f.type === type);
const agree = (backup: SafetyBackup) => {
  backup.fileSaved('now.zip', backup.image);
  backup.confirmSaved(true);
  backup.confirmLoad(true);
};

async function attach(pipe: FakeMm9pdyRadio) {
  const radio = new KtWp12Mm9pdyProtocol();
  await settle(radio.connect(pipe));
  return radio;
}
async function connect(image: Uint8Array, opts?: FakeRadioOptions) {
  const pipe = new FakeMm9pdyRadio(image, { ...opts });
  return { pipe, radio: await attach(pipe) };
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
/** Everything from the RESTORE of `page` on goes unanswered: the cable is out. */
const cutAt = (page: number): FakeRadioOptions['fault'] => {
  let out = false;
  return (_, frame) => {
    out ||= frame.type === COMMAND.RESTORE && at(frame) === page;
    return out ? 'drop' : undefined;
  };
};

describe('a restore', () => {
  it.each([
    ['stock data over ours', stockData, ours, 'unknown', /belongs to the firmware the radio ran/],
    ['ours over stock data', ours, stockData, 'good', /works from the restored codeplug/],
    ['ours over ours', () => buildMm9pdyImage(), ours, 'good', /works from the restored/],
    [
      'a half loaded memory',
      () => buildMm9pdyImage({ header: { complete: false } }),
      ours,
      'half-loaded',
      /a load that never finished/,
    ],
    [
      'another version',
      () => buildMm9pdyImage({ header: { major: 2 } }),
      ours,
      'other-version',
      /doesn’t use/,
    ],
    ['a blank memory', () => onRadio(buildBlankImage(), ours()), ours, 'unknown', /holds a blank/],
  ])('of %s puts back exactly what the file holds', async (_, inFile, before, memory, says) => {
    const { pipe, radio } = await connect(before());
    const file = savedFile(inFile());
    agree(await settle(radio.prepareRestore(file, {})));
    expect(sent(pipe, COMMAND.RESTORE)).toEqual([]);
    const hello = await settle(radio.restore({}));
    expect(hello.memory).toBe(memory);
    expect(restoredMemoryText(file, hello)).toMatch(says);
    // What Review said, going by the file alone.
    expect(onlyReceivesText(file.memory)).toBe(
      memory === 'good' ? null : restoredMemoryText(file, hello),
    );
    expect(pipe.image).toEqual(inFile());
    const pages = [...new Set(sent(pipe, COMMAND.RESTORE).map(at))];
    expect(pages).toEqual(Array.from({ length: 196 }, (_, i) => 0x30c0 - i * 64));
    expect(new Set(pipe.frames.map((f) => f.type))).toEqual(new Set([0x01, 0x10, 0x15, 0x17]));
  });

  it('emits exactly the planned stages, and says when the first byte goes', async () => {
    const { pipe, radio } = await connect(ours());
    const seen: ProgressUpdate[] = [];
    let begun: boolean | undefined;
    const onProgress = (p: ProgressUpdate) => {
      seen.push(p);
      if (p.dataSent) begun = sent(pipe, COMMAND.RESTORE).length > 0;
    };
    agree(await settle(radio.prepareRestore(savedFile(stockData()), { onProgress })));
    await settle(radio.restore({ onProgress }));
    expect([...new Set(seen.map((p) => p.stage))]).toEqual(
      DESCRIPTOR.planStages!('restore', {}).map((s) => s.label),
    );
    expect(begun).toBe(false);
  });

  it('accepts an edit the backup caught half-way, which the radio finishes', async () => {
    const file = ours();
    const page = file.slice(ADDRESS.ZONES, ADDRESS.ZONES + 64).fill(0xff, 32);
    putJournal(file, ADDRESS.ZONES, page);
    const { pipe, radio } = await connect(stockData());
    agree(await settle(radio.prepareRestore(savedFile(file), {})));
    await settle(radio.restore({}));
    expect(pipe.image.subarray(ADDRESS.ZONES, ADDRESS.ZONES + 64)).toEqual(page);
    expect(pipe.image).not.toEqual(file);
  });

  it('is refused for another radio’s backup as soon as the radio was read', async () => {
    const { pipe, radio } = await connect(ours());
    const err = await failure(radio.prepareRestore(savedFile(buildForeignImage()), {}));
    expect(err).toBeInstanceOf(RadioInterlockError);
    expect(err).toMatchObject({ sent: 'nothing-sent' });
    expect(await failure(radio.restore({}))).toMatchObject({ sent: 'nothing-sent' });
    expect(sent(pipe, COMMAND.RESTORE)).toEqual([]);
  });

  it('isn’t sent before the user saved a backup and agreed', async () => {
    const { pipe, radio } = await connect(ours());
    await settle(radio.prepareRestore(savedFile(stockData()), {}));
    expect(await failure(radio.restore({}))).toMatchObject({ sent: 'nothing-sent' });
    expect(sent(pipe, COMMAND.RESTORE)).toEqual([]);
    expect(pipe.image).toEqual(ours());
  });

  it.each<[string, (image: Uint8Array) => void]>([
    ['its codeplug', (image) => image.fill(0x55, 0x1000, 0x1010)],
    ['only what belongs to one radio', (image) => image.fill(0x55, 0x3140, 0x3142)],
  ])('stops when another radio is on the cable by then, with %s different', async (_, change) => {
    const { pipe, radio } = await connect(ours());
    agree(await settle(radio.prepareRestore(savedFile(stockData()), {})));
    change(pipe.image);
    const err = await failure(radio.restore({}));
    expect(err).toMatchObject({ sent: 'nothing-sent' });
    expect(err.message).toMatch(/isn’t the radio Studio read.*Start the restore again/);
    expect(sent(pipe, COMMAND.RESTORE)).toEqual([]);
  });

  it('changes nothing after a no at the radio, and says so', async () => {
    const { pipe, radio } = await connect(ours(), { person: 'no' });
    agree(await settle(radio.prepareRestore(savedFile(stockData()), {})));
    const err = await failure(radio.restore({}));
    expect(err).toMatchObject({ status: 9, sent: 'nothing-saved' });
    expect(err.message).toMatch(/Nothing was restored: the radio’s memory is as it was/);
    expect(pipe.image).toEqual(ours());
  });

  it('can be cancelled while the radio asks', async () => {
    const { pipe, radio } = await connect(ours(), { person: 'nobody' });
    agree(await settle(radio.prepareRestore(savedFile(stockData()), {})));
    const stop = new AbortController();
    const onProgress = (p: ProgressUpdate) => {
      if (p.stage === ASK_STAGE) setTimeout(() => stop.abort(), 10_000);
    };
    const err = await failure(radio.restore({ onProgress, signal: stop.signal }));
    expect(err.cancelMessage).toMatch(/Nothing was restored.*If the radio still asks, answer no/);
    expect(pipe.image).toEqual(ours());
  });

  it.each<[string, number, 'half-loaded' | 'unknown' | undefined, RegExp]>([
    ['the first page', 0x30c0, undefined, /may hold part/],
    ['the second page', 0x3080, 'half-loaded', /now holds part/],
    ['a middle page', 0x1800, 'half-loaded', /now holds part/],
    ['a middle page of an unknown memory', 0x1800, 'unknown', /now holds part/],
    ['the last page', 0x0000, undefined, /may hold part/],
  ])(
    'cut off at %s says what is there, and starting again works',
    async (_, page, unfinishedRestore, says) => {
      const options: FakeRadioOptions = { fault: cutAt(page), unfinishedRestore };
      const pipe = new FakeMm9pdyRadio(ours(), options);
      const radio = await attach(pipe);
      const file = savedFile(stockData());
      agree(await settle(radio.prepareRestore(file, {})));
      const err = await failure(radio.restore({}));
      expect(err).toMatchObject({ sent: 'may-hold-part', retry: 'reconnect' });
      expect(err.message).toMatch(says);
      expect(err.message).toMatch(/restore the same backup again/);
      expect(err.cancelMessage).toMatch(/restore the same backup again/);
      await settle(radio.disconnect());

      options.fault = undefined;
      pipe.restart();
      const again = await attach(pipe);
      agree(await settle(again.prepareRestore(file, {})));
      const from = pipe.frames.length;
      await settle(again.restore({}));
      const second = pipe.frames.slice(from).filter((f) => f.type === COMMAND.RESTORE);
      expect(new Set(second.map(at)).size).toBe(196);
      expect(at(second[0]!)).toBe(0x30c0);
      expect(pipe.image).toEqual(stockData());
    },
  );

  it.each(['drop', 'damage', 'twice'] as const)('survives an answer that is a %s', async (does) => {
    let n = 0;
    const { pipe, radio } = await connect(ours(), {
      personMs: 0,
      fault: (_, f) => (f.type === COMMAND.RESTORE && n++ % 7 === 3 ? does : undefined),
    });
    agree(await settle(radio.prepareRestore(savedFile(stockData()), {})));
    await settle(radio.restore({}));
    expect(pipe.image).toEqual(stockData());
  });

  it.each([
    ['restored', 0x1234, /from 1234 on/],
    ['never touched', 0x3150, /never touches, from 3150 on/],
  ])('fails when the read-back differs in what is %s', async (_, address, says) => {
    const { pipe, radio } = await connect(ours());
    agree(await settle(radio.prepareRestore(savedFile(stockData()), {})));
    const onProgress = (p: ProgressUpdate) => {
      if (p.stage === RESTORE_STAGE && p.cur === p.max) pipe.image[address]! ^= 1;
    };
    const err = await failure(radio.restore({ onProgress }));
    expect(err).toMatchObject({ sent: 'write-complete', retry: 'reconnect' });
    expect(err.message).toMatch(says);
    expect(err.cancelMessage).toBe(err.message);
  });

  it.each<[string, () => Uint8Array, () => Uint8Array, boolean]>([
    ['accepts', ours, stockData, true],
    ['reports', stockData, ours, false],
  ])(
    '%s a changed working state, as the radio does or doesn’t work from the restored memory',
    async (_, inFile, before, fine) => {
      const { pipe, radio } = await connect(before());
      agree(await settle(radio.prepareRestore(savedFile(inFile()), {})));
      const onProgress = (p: ProgressUpdate) => {
        if (p.stage === RESTORE_STAGE && p.cur === p.max) pipe.image[WORKING_STATE.start]! ^= 1;
      };
      const work = radio.restore({ onProgress });
      if (fine) {
        expect((await settle(work)).memory).toBe('good');
      } else {
        const err = await failure(work);
        expect(err).toMatchObject({ sent: 'write-complete' });
        expect(err.message).toMatch(/differs from the backup: from [0-9A-F]{4} on\./);
      }
    },
  );

  it('runs once for each time it was prepared, even when nothing changed', async () => {
    const { pipe, radio } = await connect(ours(), { person: 'no' });
    agree(await settle(radio.prepareRestore(savedFile(stockData()), {})));
    expect(await failure(radio.restore({}))).toMatchObject({ sent: 'nothing-saved' });
    const asked = sent(pipe, COMMAND.RESTORE).length;
    const err = await failure(radio.restore({}));
    expect(err).toMatchObject({ sent: 'nothing-sent' });
    expect(err.message).toMatch(/no restore prepared/);
    expect(sent(pipe, COMMAND.RESTORE)).toHaveLength(asked);
  });

  it('isn’t a success when it couldn’t be read back', async () => {
    const options: FakeRadioOptions = {};
    const pipe = new FakeMm9pdyRadio(ours(), options);
    const radio = await attach(pipe);
    agree(await settle(radio.prepareRestore(savedFile(stockData()), {})));
    const onProgress = (p: ProgressUpdate) => {
      if (p.stage === RESTORE_READ_BACK_STAGE) options.fault = () => 'drop';
    };
    const err = await failure(radio.restore({ onProgress }));
    expect(err).toMatchObject({ sent: 'write-complete', retry: 'reconnect' });
    expect(err.message).toMatch(/took the whole backup.*couldn’t read it back/);
  });
});

describe('allowing the radio to transmit', () => {
  it('reports what the radio says after a yes', async () => {
    const { pipe, radio } = await connect(ours());
    const { hello, already } = await settle(radio.allowTransmitting(savedFile(stockData()), {}));
    expect([already, calibrationCheck(hello).state]).toEqual([false, 'good']);
    expect(new Set(sent(pipe, COMMAND.SEAL).map((f) => f.payload.join())).size).toBe(1);
    expect(pipe.image.subarray(0x3100)).toEqual(ours().subarray(0x3100));
    expect(pipe.ends).toBe(1);
  });

  it('asks nothing when it is allowed already', async () => {
    const { pipe, radio } = await connect(buildMm9pdyImage());
    expect((await settle(radio.allowTransmitting(savedFile(stockData()), {}))).already).toBe(true);
    expect(sent(pipe, COMMAND.SEAL)).toEqual([]);
  });

  it.each<[string, () => Uint8Array, RegExp]>([
    ['no codeplug', buildBlankImage, /Write a codeplug to it first/],
    ['stock data', stockData, /Write a codeplug to it first/],
    [
      'a blank calibration',
      () => ours().fill(0xff, 0x3c00, 0x3e00),
      /blank, so it can’t be allowed/,
    ],
    [
      'a changed calibration',
      () => {
        const image = ours();
        image[0x3c10]! ^= 1;
        return image;
      },
      /doesn’t match this radio/,
    ],
  ])('is refused on a radio with %s, before a byte is sent', async (_, make, says) => {
    const { pipe, radio } = await connect(make());
    const err = await failure(radio.allowTransmitting(savedFile(stockData()), {}));
    expect(err).toMatchObject({ sent: 'nothing-sent' });
    expect(err.message).toMatch(says);
    expect(sent(pipe, COMMAND.SEAL)).toEqual([]);
  });

  it.each([
    [6, 'nothing-saved', /Write a codeplug to it first/],
    [7, 'nothing-saved', /calibration has changed since that backup/],
    [9, 'nothing-saved', /said no, or nobody answered/],
    [12, 'may-hold-part', /can’t tell whether/],
    [14, 'nothing-saved', /blank/],
  ])('explains a %i', async (status, left, says) => {
    const { radio } = await connect(ours(), {
      fault: (_, f) => (f.type === COMMAND.SEAL ? { status } : undefined),
    });
    const err = await failure(radio.allowTransmitting(savedFile(stockData()), {}));
    expect(err).toMatchObject({ status, sent: left });
    expect(err.message).toMatch(says);
    expect(err.message).not.toMatch(/new backup/);
  });

  it('can’t tell after a lost answer, and the radio can when it is connected again', async () => {
    const options: FakeRadioOptions = {
      personMs: 0,
      fault: (_, f) => (f.type === COMMAND.SEAL ? 'drop' : undefined),
    };
    const pipe = new FakeMm9pdyRadio(ours(), options);
    const radio = await attach(pipe);
    const err = await failure(radio.allowTransmitting(savedFile(stockData()), {}));
    expect(err).toMatchObject({ sent: 'may-hold-part', retry: 'reconnect' });
    expect(err.message).toMatch(/can’t tell whether.*Connect it again/);
    options.fault = undefined;
    pipe.restart();
    expect(calibrationCheck((await attach(pipe)).identity!).state).toBe('good');
  });
});

describe('the calibration check in words', () => {
  it('has a text for each state, and never offers a new backup', async () => {
    const states = [];
    for (const image of [
      buildMm9pdyImage(),
      ours(),
      buildMm9pdyImage({ check: 'differs' }),
      ours().fill(0xff, 0x3c00, 0x3e00),
      stockData(),
    ]) {
      const check = calibrationCheck((await connect(image)).radio.identity!);
      states.push(check.state);
      expect(check.text).not.toMatch(/new backup/);
      expect(/won’t transmit/.test(check.text)).toBe(check.state !== 'good');
    }
    expect(states).toEqual(['good', 'none', 'differs', 'blank', 'no-codeplug']);
  });
});
