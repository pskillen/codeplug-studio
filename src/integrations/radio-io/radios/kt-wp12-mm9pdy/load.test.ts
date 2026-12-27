/** Whole loads against the pretend radio: what is sent, what is refused, and what is said when one stops. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import { RadioIoError } from '../../kit/errors.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import type { MemoryMap, ProgressUpdate } from '../../types.ts';
import { FakeMm9pdyRadio, settle, type FakeRadioOptions } from './__fixtures__/fakeMm9pdyRadio.ts';
import {
  FIXTURE_SETTINGS,
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
  makeHeader,
} from './__fixtures__/syntheticImage.ts';
import {
  defaultRadioSettings,
  type RadioSettings,
} from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import { decodeHeader, decodeSettings, encodeSettings } from './blocks.ts';
import { COMMAND } from './commands.ts';
import { KT_WP12_MM9PDY_DESCRIPTOR as DESCRIPTOR } from './descriptor.ts';
import type { Frame } from './frame.ts';
import { decodeMemory } from './image.ts';
import { ADDRESS, TABLE_PAGE_ADDRESSES } from './layout.ts';
import { KtWp12Mm9pdyProtocol } from './protocol.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const CHANNEL: RadioChannelDto = {
  slotIndex: 1,
  empty: false,
  wireName: 'GB3AA Hill',
  rxHz: 145_600_000,
  txHz: 145_000_000,
  rxTone: { kind: 'none' },
  txTone: { kind: 'ctcss', hz: 88.5 },
  powerPercent: 100,
  bandwidth: 'NFM',
  scanAdd: true,
};
const BUILD = {
  channels: [CHANNEL],
  organisation: { zones: [{ wireName: 'Home', channelNumbers: [1] }] },
};
const halfLoaded = () => buildMm9pdyImage({ header: { complete: false } });
const otherVersion = () => buildMm9pdyImage({ header: { major: 2 } });

async function connect(image: Uint8Array, opts?: FakeRadioOptions) {
  const pipe = new FakeMm9pdyRadio(image, opts);
  const radio = new KtWp12Mm9pdyProtocol();
  await settle(radio.connect(pipe));
  const failure = async (work: Promise<unknown>): Promise<RadioIoError> => {
    const err: unknown = await settle(
      work.then(
        () => null,
        (e: unknown) => e,
      ),
    );
    expect(err).toBeInstanceOf(RadioIoError);
    return err as RadioIoError;
  };
  const prepare = async () => {
    const got = await settle(radio.prepareWriteImage(BUILD, {}));
    return { ...got, texts: got.findings.map(formatExportWarning) };
  };
  return { pipe, radio, failure, prepare };
}
/** What the user does in Review over a memory that isn't ours. */
function saveAndConfirm(radio: KtWp12Mm9pdyProtocol) {
  const backup = radio.safetyBackup!;
  backup.fileSaved('backup.zip', backup.image);
  backup.confirmSaved(true);
  backup.confirmLoad(true);
}
const loadFrames = (frames: readonly Frame[]) =>
  frames.filter((f) => f.type >= COMMAND.BEGIN && f.type <= COMMAND.COMMIT);
const at = (f: Frame) => (f.payload[0]! << 8) | f.payload[1]!;
/** Matches the answers to one kind of command. */
const on =
  (type: number, does: 'drop' | 'damage' | 'twice' | { status: number }, from = 1, to = Infinity) =>
  () => {
    let n = 0;
    const seen = new Set<number>();
    return (nth: number, frame: Frame) => {
      if (frame.type !== type) return undefined;
      // The radio asks twice about one frame: once before it does it, once before it answers.
      if (!seen.has(nth)) {
        seen.add(nth);
        n++;
      }
      return n >= from && n <= to ? does : undefined;
    };
  };

describe('a load', () => {
  it.each([
    ['good', () => buildMm9pdyImage(), 0],
    ['half loaded', halfLoaded, 0],
    ['blank', buildBlankImage, 1],
    ['another firmware’s', buildForeignImage, 1],
    ['of another version', otherVersion, 1],
  ])('over a memory that is %s sends exactly the whole codeplug', async (_, make, flag) => {
    const { pipe, radio, prepare } = await connect(make());
    const { image } = await prepare();
    expect(loadFrames(pipe.frames)).toEqual([]);
    expect(radio.safetyBackup !== null).toBe(flag === 1);
    if (flag) saveAndConfirm(radio);
    await settle(radio.upload(image, {}));

    // The COMMIT takes longer than Studio waits, so the same frame comes twice.
    const sent = loadFrames(pipe.frames);
    const commits = sent.filter((f) => f.type === COMMAND.COMMIT);
    expect(commits).toHaveLength(2);
    expect(commits[1]).toEqual(commits[0]);
    expect(pipe.commits).toBe(1);
    expect(sent.slice(0, -1).map((f) => f.type)).toEqual([
      COMMAND.BEGIN,
      ...TABLE_PAGE_ADDRESSES.map(() => COMMAND.WRITE),
      COMMAND.SETTINGS,
      COMMAND.COMMIT,
    ]);
    expect(sent[0]!.payload).toEqual(Uint8Array.of(flag));
    const writes = sent.filter((f) => f.type === COMMAND.WRITE);
    expect(writes.map(at)).toEqual([...TABLE_PAGE_ADDRESSES]);
    expect(writes.every((f) => at(f) < 0x3000)).toBe(true);
    for (const f of writes) {
      expect(f.payload.slice(2)).toEqual(image.get(at(f), 64));
    }
    expect(new Set(pipe.frames.map((f) => f.type))).toEqual(
      new Set([0x01, 0x10, 0x11, 0x12, 0x13, 0x14, 0x17]),
    );

    expect(pipe.image.slice(0x3000)).toEqual(make().slice(0x3000));
    const memory = decodeMemory(pipe.image);
    expect(memory.header.title).toBe('Codeplug Studio');
    expect([...memory.channels.records.values()].map((c) => c.name)).toEqual(['GB3AA Hill']);
    expect([...memory.zones.records.values()].map((z) => z.name)).toEqual(['Home']);
  });

  it('keeps settings, FM and DTMF of our own memory, and none of another', async () => {
    const own = await connect(buildMm9pdyImage());
    await settle(own.radio.upload((await own.prepare()).image, {}));
    const kept = decodeMemory(own.pipe.image);
    expect(decodeSettings(own.pipe.image)?.settings).toEqual(FIXTURE_SETTINGS);
    expect([kept.fmPresets.records.size, kept.dtmf.records.size]).toEqual([1, 1]);

    const other = await connect(otherVersion());
    const { image } = await other.prepare();
    expect(other.radio.settingsPlan?.source).toBe('defaults');
    saveAndConfirm(other.radio);
    await settle(other.radio.upload(image, {}));
    const fresh = decodeMemory(other.pipe.image);
    expect([fresh.fmPresets.records.size, fresh.dtmf.records.size]).toEqual([0, 0]);
    expect(decodeSettings(other.pipe.image)?.settings.startLines).toEqual(['', '']);
  });

  it('emits exactly the planned stages, and says when the first byte of the load goes', async () => {
    const { pipe, radio } = await connect(buildMm9pdyImage());
    const seen: ProgressUpdate[] = [];
    let loadHadBegun: boolean | undefined;
    const onProgress = (p: ProgressUpdate) => {
      seen.push(p);
      if (p.dataSent) loadHadBegun = loadFrames(pipe.frames).length > 0;
    };
    const { image } = await settle(radio.prepareWriteImage(BUILD, { onProgress }));
    const read = seen.length;
    await settle(radio.upload(image, { onProgress }));
    expect([...new Set(seen.map((p) => p.stage))]).toEqual(
      DESCRIPTOR.planStages!('write', {}).map((s) => s.label),
    );
    expect(loadHadBegun).toBe(false);
    const upload = seen.slice(read);
    const first = upload.findIndex((p) => p.dataSent);
    expect(upload.slice(0, first).every((p) => p.dataSent === false)).toBe(true);
  });

  it.each([
    ['BEGIN', COMMAND.BEGIN],
    ['WRITE', COMMAND.WRITE],
    ['SETTINGS', COMMAND.SETTINGS],
    ['COMMIT', COMMAND.COMMIT],
    ['END', COMMAND.END],
    ['READ', COMMAND.READ],
  ])('gets over lost, damaged and repeated answers to %s', async (_, type) => {
    for (const does of ['drop', 'damage', 'twice'] as const) {
      const { pipe, radio, prepare } = await connect(buildMm9pdyImage(), {
        fault: on(type, does, 1, 2)(),
      });
      await settle(radio.upload((await prepare()).image, {}));
      expect(pipe.commits).toBe(1);
      expect(decodeHeader(pipe.image)).toMatchObject({ header: { complete: true } });
    }
  });

  it.each([
    ['busy', 1],
    ['not ready', 15],
    ['asking', 10],
  ])('waits while the radio is %s', async (_, status) => {
    const { pipe, radio, prepare } = await connect(buildMm9pdyImage(), {
      fault: on(COMMAND.BEGIN, { status }, 1, 20)(),
    });
    await settle(radio.upload((await prepare()).image, {}));
    expect(pipe.commits).toBe(1);
  });

  it('is sent once only, and only as prepared', async () => {
    const { pipe, radio, failure, prepare } = await connect(buildMm9pdyImage());
    const other: MemoryMap = (await prepare()).image;
    const { image } = await prepare();
    expect(await failure(radio.upload(other, {}))).toMatchObject({ sent: 'nothing-sent' });
    expect(await failure(radio.upload(image, {}))).toMatchObject({ sent: 'nothing-sent' });
    expect(loadFrames(pipe.frames)).toEqual([]);
  });
});

describe('a load that is refused', () => {
  it.each([
    ['closed', /switched off/],
    ['being-read', /still reading/],
    ['no-answer', /doesn’t answer/],
  ] as const)('because the memory is %s', async (memory, message) => {
    const { pipe, radio, failure } = await connect(buildMm9pdyImage(), { memory });
    expect(await failure(radio.prepareWriteImage(BUILD, {}))).toMatchObject({
      message: expect.stringMatching(message) as string,
      sent: 'nothing-sent',
    });
    expect(loadFrames(pipe.frames)).toEqual([]);
  });

  it.each([
    ['no backup is saved', () => {}],
    [
      'the save isn’t confirmed',
      (r: KtWp12Mm9pdyProtocol) => {
        saveAndConfirm(r);
        r.safetyBackup!.confirmSaved(false);
      },
    ],
    [
      'the load isn’t confirmed',
      (r: KtWp12Mm9pdyProtocol) => {
        saveAndConfirm(r);
        r.safetyBackup!.confirmLoad(false);
      },
    ],
  ])('over a foreign memory because %s', async (_, act) => {
    const { pipe, radio, failure, prepare } = await connect(buildForeignImage());
    const { image } = await prepare();
    act(radio);
    expect(await failure(radio.upload(image, {}))).toMatchObject({
      code: 'interlock',
      sent: 'nothing-sent',
    });
    expect(loadFrames(pipe.frames)).toEqual([]);
    expect(pipe.image).toEqual(buildForeignImage());
  });

  it.each([
    ['good', () => buildMm9pdyImage(), () => buildMm9pdyImage({ header: { title: 'Other' } })],
    ['good', () => buildMm9pdyImage(), halfLoaded],
    ['good', () => buildMm9pdyImage(), buildForeignImage],
    ['half loaded', halfLoaded, buildForeignImage],
    ['half loaded', halfLoaded, () => buildMm9pdyImage()],
    ['foreign', buildForeignImage, buildBlankImage],
    ['foreign', buildForeignImage, () => buildMm9pdyImage()],
  ])(
    'because another radio is on the cable than the %s one that was read (%#)',
    async (_, make, makeOther) => {
      const { pipe, radio, failure, prepare } = await connect(make());
      const { image } = await prepare();
      if (radio.safetyBackup) saveAndConfirm(radio);
      await vi.advanceTimersByTimeAsync(60_000);
      pipe.image.set(makeOther());
      expect(await failure(radio.upload(image, {}))).toMatchObject({
        message: expect.stringMatching(/isn’t the radio Studio read/) as string,
        sent: 'nothing-sent',
      });
      expect(loadFrames(pipe.frames)).toEqual([]);
    },
  );

  it('because the radio runs another firmware than the one that was read', async () => {
    const { pipe, radio, failure, prepare } = await connect(buildMm9pdyImage());
    const { image } = await prepare();
    pipe.opts.firmware = [0, 1, 1];
    expect(await failure(radio.upload(image, {}))).toMatchObject({ sent: 'nothing-sent' });
    expect(loadFrames(pipe.frames)).toEqual([]);
  });

  it.each([
    ['ours', () => buildMm9pdyImage()],
    ['foreign', buildForeignImage],
  ])('because one byte of a memory that is %s has changed', async (_, make) => {
    const { pipe, radio, failure, prepare } = await connect(make());
    const { image } = await prepare();
    if (radio.safetyBackup) saveAndConfirm(radio);
    pipe.image[0x3f00]! ^= 1;
    expect(await failure(radio.upload(image, {}))).toMatchObject({ sent: 'nothing-sent' });
    expect(loadFrames(pipe.frames)).toEqual([]);
  });

  it('but not because the radio wrote down what it was doing', async () => {
    const { pipe, radio, prepare } = await connect(buildMm9pdyImage());
    const { image } = await prepare();
    await vi.advanceTimersByTimeAsync(60_000);
    pipe.image[ADDRESS.WORKING_STATE + 70]! ^= 1;
    await settle(radio.upload(image, {}));
    expect(pipe.commits).toBe(1);
  });

  it.each([
    ['the radio says it isn’t ours', 6, /holds no complete MM9PDY codeplug/],
    ['the user says no at the radio', 9, /refused at the radio/],
    ['the supply is low', 11, /supply voltage/],
    ['nobody answers the radio’s question', 10, /nobody answered/],
  ])('at BEGIN because %s, with no other way tried', async (_, status, message) => {
    const { pipe, radio, failure, prepare } = await connect(buildMm9pdyImage(), {
      fault: on(COMMAND.BEGIN, { status })(),
    });
    const { image } = await prepare();
    const err = await failure(radio.upload(image, {}));
    expect(err).toMatchObject({ sent: 'nothing-saved' });
    expect(err.message).toMatch(message);
    expect(err.message).not.toMatch(/isn’t finished/);
    const sent = loadFrames(pipe.frames);
    expect(sent.every((f) => f.type === COMMAND.BEGIN && f.payload[0] === 0)).toBe(true);
    expect(pipe.image).toEqual(buildMm9pdyImage());
  });
});

describe('a load that stops part-way', () => {
  it.each([
    ['at BEGIN', on(COMMAND.BEGIN, 'drop'), /may have begun the load, which isn’t finished/],
    ['between pages', on(COMMAND.WRITE, 'drop', 70), /isn’t finished/],
    ['at SETTINGS', on(COMMAND.SETTINGS, 'drop'), /isn’t finished/],
    ['at COMMIT', on(COMMAND.COMMIT, 'drop'), /can’t tell whether/],
    ['at COMMIT, on wrong tables', on(COMMAND.COMMIT, { status: 7 }), /differs.*isn’t finished/],
  ])('%s says what the radio does now, and can be finished', async (_, fault, message) => {
    const cut = await connect(buildMm9pdyImage(), { fault: fault() });
    const err = await cut.failure(cut.radio.upload((await cut.prepare()).image, {}));
    expect(err).toMatchObject({ sent: 'may-hold-part', retry: 'reconnect' });
    expect(err.message).toMatch(message);
    expect(err.message).toMatch(/receives with its defaults and refuses to transmit/);
    expect(err.message).toMatch(/write again/);

    const again = await connect(cut.pipe.image);
    const { image } = await again.prepare();
    expect(again.radio.safetyBackup).toBeNull();
    await settle(again.radio.upload(image, {}));
    const memory = decodeMemory(again.pipe.image);
    // The FM presets and DTMF memories that arrived whole are still there.
    expect(memory.header.complete).toBe(true);
    expect([memory.fmPresets.records.size, memory.dtmf.records.size]).toEqual([1, 1]);
    expect(decodeSettings(again.pipe.image)?.settings).toEqual(FIXTURE_SETTINGS);
  });

  it('because the cable came out, is unfinished too', async () => {
    const { pipe, radio, failure, prepare } = await connect(buildMm9pdyImage());
    const { image } = await prepare();
    const err = await failure(
      radio.upload(image, {
        onProgress: (p) => {
          if (p.stage === 'Sending the codeplug' && p.cur === 640) void pipe.close();
        },
      }),
    );
    expect(err).toMatchObject({ code: 'closed', sent: 'may-hold-part' });
    expect(err.message).toMatch(/isn’t finished/);
  });

  /** Cancels when `when` says so, and returns what the user is told. */
  async function cancelled(when: (p: ProgressUpdate) => boolean, opts?: FakeRadioOptions) {
    const { pipe, radio, failure, prepare } = await connect(buildMm9pdyImage(), opts);
    const { image } = await prepare();
    const stop = new AbortController();
    const err = await failure(
      radio.upload(image, {
        signal: stop.signal,
        onProgress: (p) => {
          if (when(p)) stop.abort();
        },
      }),
    );
    expect(err.code).toBe('aborted');
    return { pipe, err };
  }

  it('because the user cancelled, sends no more of it and says how it is left', async () => {
    const { pipe, err } = await cancelled(
      (p) => p.stage === 'Sending the codeplug' && p.cur === 640,
    );
    expect(err).toMatchObject({ sent: 'may-hold-part', retry: 'reconnect' });
    expect(err.cancelMessage).toMatch(
      /^Write cancelled\. The load isn’t finished.*refuses to transmit.*write again/,
    );
    expect(loadFrames(pipe.frames)).toHaveLength(11);
  });

  it('because the user cancelled before BEGIN, says nothing was sent', async () => {
    const { pipe, err } = await cancelled((p) => p.dataSent === true);
    expect(err).toMatchObject({
      sent: 'nothing-sent',
      cancelMessage: 'Write cancelled. Nothing was sent to the radio.',
    });
    expect(loadFrames(pipe.frames)).toEqual([]);
  });

  it('because the user cancelled as the last check before it ended, says nothing was sent', async () => {
    const { pipe, err } = await cancelled((p) => p.dataSent === false && p.cur === p.max);
    expect(err).toMatchObject({
      sent: 'nothing-sent',
      cancelMessage: 'Write cancelled. Nothing was sent to the radio.',
    });
    expect(loadFrames(pipe.frames)).toEqual([]);
  });

  it('because the user cancelled while the radio was asking, says it had not begun', async () => {
    const { pipe, radio, failure, prepare } = await connect(buildMm9pdyImage(), {
      fault: on(COMMAND.BEGIN, { status: 10 })(),
    });
    const { image } = await prepare();
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 20_000);
    const err = await failure(radio.upload(image, { signal: stop.signal }));
    expect(err).toMatchObject({ code: 'aborted', sent: 'nothing-saved' });
    expect(err.cancelMessage).toMatch(/had not begun the load, so its memory is as it was/);
    expect(pipe.image).toEqual(buildMm9pdyImage());
  });

  it('because the user cancelled just before COMMIT, says the load isn’t finished', async () => {
    const { pipe, err } = await cancelled((p) => p.stage === 'Finishing the load' && p.cur === 0);
    expect(pipe.commits).toBe(0);
    expect(err.cancelMessage).toMatch(/^Write cancelled\. The load isn’t finished/);
  });

  it('because the user cancelled while COMMIT was unanswered, says Studio can’t tell', async () => {
    const { pipe, radio, failure, prepare } = await connect(buildMm9pdyImage(), {
      commitMs: 3_000,
    });
    const { image } = await prepare();
    const stop = new AbortController();
    const err = await failure(
      radio.upload(image, {
        signal: stop.signal,
        onProgress: (p) => {
          if (p.stage === 'Finishing the load' && p.cur === 0) {
            setTimeout(() => stop.abort(), 1_000);
          }
        },
      }),
    );
    expect(pipe.commits).toBe(1);
    expect(err).toMatchObject({ code: 'aborted', sent: 'may-hold-part' });
    expect(err.cancelMessage).toMatch(/^Write cancelled\. Studio can’t tell.*refuses to transmit/);
  });

  it.each([
    ['as it begins', (p: ProgressUpdate) => p.stage === 'Finishing the load' && p.cur === 1],
    ['half-way', (p: ProgressUpdate) => p.stage === 'Reading it back to compare' && p.cur === 8192],
  ])('is complete when the user cancels the read-back %s, and says so', async (_, when) => {
    const { pipe, err } = await cancelled(when);
    expect(pipe.commits).toBe(1);
    expect(err).toMatchObject({ sent: 'write-complete', retry: 'reconnect' });
    expect(err.cancelMessage).toMatch(/^Write cancelled\. The radio had finished the load/);
    expect(err.cancelMessage).not.toMatch(/isn’t finished|refuses to transmit/);
  });

  it('may have begun when the answer to BEGIN is lost and the radio restarts', async () => {
    const drop = on(COMMAND.BEGIN, 'drop', 1, 1)();
    let restarted = false;
    const cut: Awaited<ReturnType<typeof connect>> = await connect(buildMm9pdyImage(), {
      fault: (nth, frame) => {
        const does = drop(nth, frame);
        if (does === 'drop' && !restarted) {
          restarted = true;
          // The session goes with the restart, so the same BEGIN is then refused.
          setTimeout(() => cut.pipe.restart(), 50);
        }
        return does;
      },
    });
    const err = await cut.failure(cut.radio.upload((await cut.prepare()).image, {}));
    expect(cut.pipe.frames.filter((f) => f.type === COMMAND.BEGIN)).toHaveLength(2);
    expect(decodeHeader(cut.pipe.image)).toMatchObject({ header: { complete: false } });
    expect(err).toMatchObject({ status: 4, sent: 'may-hold-part', retry: 'reconnect' });
    expect(err.message).toMatch(/may have begun the load.*refuses to transmit.*write again/);
  });

  it('may have finished when the answer to COMMIT is lost and the radio restarts', async () => {
    const drop = on(COMMAND.COMMIT, 'drop', 1, 1)();
    let restarted = false;
    const cut: Awaited<ReturnType<typeof connect>> = await connect(buildMm9pdyImage(), {
      commitMs: 0,
      fault: (nth, frame) => {
        const does = drop(nth, frame);
        if (does === 'drop' && !restarted) {
          restarted = true;
          setTimeout(() => cut.pipe.restart(), 50);
        }
        return does;
      },
    });
    const err = await cut.failure(cut.radio.upload((await cut.prepare()).image, {}));
    expect(cut.pipe.frames.filter((f) => f.type === COMMAND.COMMIT)).toHaveLength(2);
    // The load is in fact finished, so "isn't finished" would be wrong.
    expect(decodeHeader(cut.pipe.image)).toMatchObject({ header: { complete: true } });
    expect(err).toMatchObject({ status: 4, sent: 'may-hold-part', retry: 'reconnect' });
    expect(err.message).toMatch(/can’t tell whether the radio finished the load/);
    expect(err.message).not.toMatch(/isn’t finished/);
    expect(err.cancelMessage).toMatch(/can’t tell whether/);
  });

  it('isn’t finished when a COMMIT asked twice finds other tables', async () => {
    const drop = on(COMMAND.COMMIT, 'drop', 1, 1)();
    let spoilt = false;
    const cut: Awaited<ReturnType<typeof connect>> = await connect(buildMm9pdyImage(), {
      fault: (nth, frame) => {
        const does = drop(nth, frame);
        if (does === 'drop' && !spoilt) {
          spoilt = true;
          cut.pipe.image[ADDRESS.CHANNELS]! ^= 1;
        }
        return does;
      },
    });
    const err = await cut.failure(cut.radio.upload((await cut.prepare()).image, {}));
    expect(cut.pipe.frames.filter((f) => f.type === COMMAND.COMMIT).length).toBeGreaterThan(1);
    expect(err).toMatchObject({ status: 7 });
    expect(err.message).toMatch(/isn’t finished/);
    expect(err.message).not.toMatch(/can’t tell/);
  });

  it('may hold part when the radio’s memory fails at BEGIN', async () => {
    const cut = await connect(buildMm9pdyImage(), {
      fault: on(COMMAND.BEGIN, { status: 12 })(),
    });
    const err = await cut.failure(cut.radio.upload((await cut.prepare()).image, {}));
    expect(cut.pipe.frames.filter((f) => f.type === COMMAND.BEGIN)).toHaveLength(1);
    expect(err).toMatchObject({ status: 12, sent: 'may-hold-part' });
    expect(err.message).toMatch(/may have begun the load/);
    expect(err.cancelMessage).not.toMatch(/as it was/);
  });

  it('before BEGIN because the cable came out, sent nothing', async () => {
    const { pipe, radio, failure, prepare } = await connect(buildMm9pdyImage());
    const { image } = await prepare();
    await pipe.close();
    expect(await failure(radio.upload(image, {}))).toMatchObject({ sent: 'nothing-sent' });
  });
});

describe('whose settings a load sends', () => {
  const OWN: RadioSettings = {
    values: { ...FIXTURE_SETTINGS.values, backlight: 9, powerOn: 2 },
    transmitRanges: [{ lowHz: 145e6, highHz: 145_800_000 }],
    startLines: ['', 'Mobile'],
  };
  /** The SETTINGS frame of a whole load, and what the radio holds after it. */
  const sent = async (image: Uint8Array, ktWp12Mm9pdySettings?: RadioSettings) => {
    const { pipe, radio } = await connect(image);
    const organisation = { ...BUILD.organisation, ktWp12Mm9pdySettings };
    const { image: load } = await settle(radio.prepareWriteImage({ ...BUILD, organisation }, {}));
    const plan = radio.settingsPlan;
    if (radio.safetyBackup) saveAndConfirm(radio);
    await settle(radio.upload(load, {}));
    const frames = pipe.frames.filter((f) => f.type === COMMAND.SETTINGS);
    expect(frames).toHaveLength(1);
    return { plan, frame: frames[0]!.payload, after: decodeSettings(pipe.image)?.settings };
  };

  it.each([
    ['a radio with settings of its own', () => buildMm9pdyImage()],
    ['a blank radio', buildBlankImage],
  ])('is the build’s over %s', async (_, make) => {
    const { plan, frame, after } = await sent(make(), OWN);
    expect(plan?.source).toBe('build');
    expect(frame).toEqual(encodeSettings(OWN).bytes);
    expect(after).toEqual(OWN);
  });

  it('is the radio’s own, byte for byte, when the build has none', async () => {
    const image = buildMm9pdyImage();
    const kept = decodeSettings(image)!.raw;
    const { plan, frame, after } = await sent(image);
    expect(plan).toMatchObject({ source: 'radio', changes: [] });
    // All but the number, which the radio gives, and the CRC over it.
    expect(frame.subarray(8, 124)).toEqual(kept.subarray(8, 124));
    expect(after).toEqual(FIXTURE_SETTINGS);
  });

  it('is the defaults when neither has any', async () => {
    const { plan, frame } = await sent(buildBlankImage());
    expect(plan?.source).toBe('defaults');
    expect(frame).toEqual(encodeSettings(defaultRadioSettings()).bytes);
  });

  it('sends no transmit range at all when the build has none', async () => {
    const { frame, after } = await sent(buildMm9pdyImage(), { ...OWN, transmitRanges: [] });
    expect([...frame.subarray(24, 48)]).toEqual(Array(24).fill(0));
    expect(after?.transmitRanges).toEqual([]);
  });
});

describe('the read-back', () => {
  /** Spoils the memory once the load is committed. */
  async function spoiled(spoil: (pipe: FakeMm9pdyRadio) => void) {
    const { pipe, radio, failure, prepare } = await connect(buildMm9pdyImage());
    const { image } = await prepare();
    return failure(
      radio.upload(image, {
        onProgress: (p) => {
          if (p.stage === 'Finishing the load' && p.cur === 1) spoil(pipe);
        },
      }),
    );
  }
  const flip = (address: number) => (pipe: FakeMm9pdyRadio) => {
    pipe.image[address]! ^= 1;
  };

  it.each([
    ['a channel', flip(ADDRESS.CHANNELS + 5), /tables/],
    [
      'the settings',
      (pipe: FakeMm9pdyRadio) => ADDRESS.SETTINGS_COPIES.forEach((a) => flip(a + 9)(pipe)),
      /the settings/,
    ],
    ['the radio page', flip(ADDRESS.RADIO_PAGE_COPIES[0]), /never touches, from 0080 on/],
    ['its second copy', flip(ADDRESS.RADIO_PAGE_COPIES[1]), /never touches, from 00C0 on/],
    ['the spare part after the journal', flip(0x0150), /never touches, from 0150 on/],
    ['the spare part after the working state', flip(0x0a00), /never touches, from 0A00 on/],
    ['the stock settings', flip(0x0e00), /never touches, from 0E00 on/],
    ['the gap after the channels', flip(0x3000), /never touches, from 3000 on/],
    ['the area no load may send', flip(0x3f00), /never touches, from 3F00 on/],
    [
      'when the load was written',
      (pipe: FakeMm9pdyRadio) => {
        const { header } = decodeHeader(pipe.image) as { header: { writtenAt: number } };
        const other = { title: 'Codeplug Studio', writtenAt: header.writtenAt - 60, sequence: 900 };
        pipe.image.set(makeHeader(other), ADDRESS.HEADER_COPIES[0]);
      },
      /doesn’t report the load/,
    ],
    [
      'the header',
      (pipe: FakeMm9pdyRadio) => ADDRESS.HEADER_COPIES.forEach((a) => flip(a + 3)(pipe)),
      /doesn’t report the load/,
    ],
  ])('is no success when it finds a difference in %s', async (_, spoil, message) => {
    const err = await spoiled(spoil);
    expect(err).toMatchObject({ sent: 'write-complete', retry: 'reconnect' });
    expect(err.message).toMatch(message);
    expect(err.message).toMatch(/write again/);
  });

  it('doesn’t mind what the radio writes by itself', async () => {
    const { pipe, radio, prepare } = await connect(buildMm9pdyImage());
    const { image } = await prepare();
    await settle(
      radio.upload(image, {
        onProgress: (p) => {
          if (p.stage !== 'Finishing the load' || p.cur !== 1) return;
          flip(ADDRESS.WORKING_STATE + 1023)(pipe);
          pipe.image.fill(0, ADDRESS.JOURNAL_PAGE, 0x150);
        },
      }),
    );
    expect(pipe.commits).toBe(1);
  });

  it('is no success when the radio doesn’t call the load good', async () => {
    const err = await spoiled((pipe) => {
      pipe.opts.memory = 'half-loaded';
    });
    expect(err.message).toMatch(/doesn’t report the load/);
  });

  it('that can’t be made is no success either', async () => {
    const err = await spoiled((pipe) => void pipe.close());
    expect(err).toMatchObject({ sent: 'write-complete' });
    expect(err.message).toMatch(/couldn’t read it back/);
  });
});
