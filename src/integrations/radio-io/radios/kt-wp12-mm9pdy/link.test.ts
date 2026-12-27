import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RadioAbortedError,
  RadioClosedError,
  RadioIoError,
  RadioNoResponseError,
} from '../../kit/errors.ts';
import { FakeMm9pdyRadio, settle, type FakeRadioOptions } from './__fixtures__/fakeMm9pdyRadio.ts';
import {
  FIXTURE_CHANNEL,
  FIXTURE_SETTINGS,
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
} from './__fixtures__/syntheticImage.ts';
import { decodeSettings, encodeSettings } from './blocks.ts';
import { COMMAND } from './commands.ts';
import { FrameReader, buildFrame } from './frame.ts';
import { decodeMemory, tablesCrc } from './image.ts';
import { ADDRESS, TABLE_PAGE_ADDRESSES } from './layout.ts';
import { KtWp12Mm9pdyLink } from './link.ts';
import { encodeChannel } from './records.ts';
import { SafetyBackup } from './safetyBackup.ts';
import { RadioStatusError } from './statusErrors.ts';

const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
const bytes = (h: string) => Uint8Array.from(h.match(/../g)!, (v) => parseInt(v, 16));

/** The worked examples of the protocol document. */
const EXAMPLES = [
  { frame: 'c55c010100c89d', type: 0x01, seq: 1, payload: '' },
  { frame: 'c55c1002031000109a99', type: 0x10, seq: 2, payload: '100010' },
  {
    frame: 'c55c90021100c08523c085230000001901020000326df630',
    type: 0x90,
    seq: 2,
    payload: '00c08523c085230000001901020000326d',
  },
  { frame: 'c55c1103010083b2', type: 0x11, seq: 3, payload: '00' },
  { frame: 'c55c910301005e8a', type: 0x91, seq: 3, payload: '00' },
  {
    frame: 'c55c140518d87504cc53616d706c6520554b203230323600006b2c60802259',
    type: 0x14,
    seq: 5,
    payload: 'd87504cc53616d706c6520554b203230323600006b2c6080',
  },
  { frame: 'c55c170600a0c9', type: 0x17, seq: 6, payload: '' },
  { frame: 'c55c95090109c293', type: 0x95, seq: 9, payload: '09' },
];

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('frames', () => {
  it.each(EXAMPLES)('$frame both ways', ({ frame, type, seq, payload }) => {
    const body = payload ? bytes(payload) : new Uint8Array(0);
    expect(hex(buildFrame({ type, seq, payload: body }))).toBe(frame);
    const reader = new FrameReader();
    reader.push(bytes(frame));
    expect(reader.next()).toEqual({ type, seq, payload: body });
  });

  it('finds a frame after text, a stray C5 and a damaged frame', () => {
    const damaged = bytes('c55c910301005e8b');
    const reader = new FrameReader();
    reader.push(new TextEncoder().encode('state ok\r\n'));
    reader.push(Uint8Array.of(0xc5, ...damaged, ...bytes('c55c910301005e8a')));
    expect(reader.next()).toMatchObject({ type: 0x91, seq: 3 });
    expect(reader.next()).toEqual({ need: 1 });
  });

  it('drops a head with an impossible length', () => {
    const reader = new FrameReader();
    reader.push(Uint8Array.of(0xc5, 0x5c, 1, 1, 200, ...bytes('c55c910301005e8a')));
    expect(reader.next()).toMatchObject({ type: 0x91 });
  });
});

function open(image = buildMm9pdyImage(), opts: FakeRadioOptions = {}) {
  const radio = new FakeMm9pdyRadio(image, opts);
  return { radio, link: new KtWp12Mm9pdyLink(radio) };
}

async function failure(work: Promise<unknown>): Promise<RadioIoError> {
  const err = await settle(
    work.then(
      () => null,
      (e: unknown) => e,
    ),
  );
  expect(err).toBeInstanceOf(RadioIoError);
  return err as RadioIoError;
}

describe('session', () => {
  it('says what the radio is', async () => {
    const { link } = open();
    expect(await settle(link.hello())).toMatchObject({
      firmware: '0.1.0',
      formatMajor: 1,
      memory: 'good',
      calibration: { seal: 'good' },
      loaded: { title: 'Made up', writtenAt: 1_800_000_000 },
    });
  });

  it('sends each frame in one write', async () => {
    const { radio, link } = open();
    await settle(link.hello());
    await settle(link.read(0x1000, 16));
    expect(radio.writes).toHaveLength(2);
    expect(radio.frames).toHaveLength(2);
    expect(radio.frames[1]!.seq).toBe((radio.frames[0]!.seq + 1) & 0xff);
  });

  it('starts at a random sequence number', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const { radio, link } = open();
    await settle(link.hello());
    expect(radio.frames[0]!.seq).toBe(129);
    random.mockRestore();
  });

  it('reads past status text before the session', async () => {
    const { radio, link } = open(undefined, { statusText: 'v0.1.0 state ok' });
    radio.emit(radio.textBytes());
    expect((await settle(link.hello())).memory).toBe('good');
  });

  it.each(['drop', 'damage'] as const)('asks again after an answer is lost: %s', async (fault) => {
    const { radio, link } = open(undefined, { fault: (n) => (n <= 2 ? fault : undefined) });
    const started = Date.now();
    await settle(link.hello());
    expect(radio.writes.map(hex)).toEqual(Array(3).fill(hex(radio.writes[0]!)));
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_000);
  });

  it('ignores an answer to an older command', async () => {
    const { radio, link } = open();
    await settle(link.hello());
    const seq = radio.frames[0]!.seq;
    radio.emit(buildFrame({ type: 0x90, seq, payload: Uint8Array.of(0, 9, 9) }));
    expect(hex(await settle(link.read(ADDRESS.HEADER_COPIES[0], 2)))).toBe('4801');
  });

  it('ignores an answer to another command with the same number', async () => {
    const { radio, link } = open();
    await settle(link.hello());
    const seq = (radio.frames[0]!.seq + 1) & 0xff;
    radio.emit(buildFrame({ type: 0x91, seq, payload: Uint8Array.of(0, 9, 9) }));
    expect(hex(await settle(link.read(ADDRESS.HEADER_COPIES[0], 2)))).toBe('4801');
  });

  it('asks for END again while the radio is busy', async () => {
    const { radio, link } = open(undefined, {
      fault: (n) => (n === 2 || n === 3 ? { status: 1 } : undefined),
    });
    await settle(link.hello());
    await settle(link.end());
    expect(radio.frames.filter((f) => f.type === COMMAND.END).length).toBeGreaterThan(1);
    expect(radio.ends).toBe(1);
    expect(radio.sessionOpen).toBe(false);
  });

  it('gives up on a radio that never answers after about 5 s, and sends no END', async () => {
    const { radio, link } = open(undefined, { silent: true });
    const started = Date.now();
    const err = await failure(link.hello());
    expect(err).toBeInstanceOf(RadioNoResponseError);
    expect(err.message).toMatch(/stock firmware, be switched off, or have the cable out/);
    expect(err).toMatchObject({ retry: 'reconnect', sent: 'nothing-sent' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(5_000);
    expect(Date.now() - started).toBeLessThan(6_000);
    expect(new Set(radio.writes.map(hex)).size).toBe(1);
    const sent = radio.writes.length;
    await settle(link.end());
    expect(radio.writes).toHaveLength(sent);
  });

  it('says so when the radio goes silent in a session', async () => {
    const { link } = open(undefined, { fault: (n) => (n > 1 ? 'drop' : undefined) });
    await settle(link.hello());
    expect((await failure(link.read(0, 1))).message).toMatch(/stopped answering/);
  });

  it.each([1, 15])('waits out status %i', async (status) => {
    const { link } = open(undefined, { fault: (n) => (n > 1 && n < 20 ? { status } : undefined) });
    await settle(link.hello());
    expect(await settle(link.read(0, 1))).toHaveLength(1);
  });

  it('stops waiting for a radio that is switched off after 10 s', async () => {
    const { link } = open(undefined, { memory: 'closed' });
    expect((await settle(link.hello())).memory).toBe('closed');
    const started = Date.now();
    const err = await failure(link.read(0, 1));
    expect(err).toMatchObject({ status: 15, retry: 'reconnect' });
    expect(err.message).toMatch(/Switch it on/);
    expect(Date.now() - started).toBeGreaterThanOrEqual(10_000);
    expect(Date.now() - started).toBeLessThan(11_000);
  });

  it.each([2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 77])(
    'makes status %i an error',
    async (status) => {
      const { link } = open(undefined, { fault: (n) => (n > 1 ? { status } : undefined) });
      await settle(link.hello());
      const err = await failure(link.read(0, 1));
      expect(err).toBeInstanceOf(RadioStatusError);
      expect(err).toMatchObject({ status, command: COMMAND.READ, code: 'protocol' });
      expect(err.message.length).toBeGreaterThan(20);
      expect(err.debugText).toContain('TX');
    },
  );

  it('gives a person time to answer a question on the radio', async () => {
    const until = Date.now() + 60_000;
    const { link } = open(undefined, {
      fault: (n) => (n > 1 && Date.now() < until ? { status: 10 } : undefined),
    });
    await settle(link.hello());
    expect(await settle(link.read(0, 1))).toHaveLength(1);
  });

  it('waits for a radio that is busy after a long question', async () => {
    const until = Date.now() + 30_000;
    let busy = 3;
    const { link } = open(undefined, {
      fault: (n) => {
        if (n === 1) return undefined;
        if (Date.now() < until) return { status: 10 };
        return busy-- > 0 ? { status: 1 } : undefined;
      },
    });
    await settle(link.hello());
    expect(await settle(link.read(0, 1))).toHaveLength(1);
  });

  it('turns down another protocol version', async () => {
    const { link } = open(undefined, { protocolVersion: 2 });
    expect((await failure(link.hello())).message).toMatch(/Update Studio/);
  });

  it('finds the session closed after 5 s without a frame', async () => {
    const { link } = open();
    await settle(link.hello());
    await vi.advanceTimersByTimeAsync(5_100);
    expect(await failure(link.read(0, 1))).toMatchObject({ status: 4 });
  });

  it('stops on a cancel, and still ends the session', async () => {
    const { radio, link } = open();
    await settle(link.hello());
    const stop = new AbortController();
    stop.abort();
    expect(await failure(link.read(0, 1, stop.signal))).toBeInstanceOf(RadioAbortedError);
    await settle(link.end());
    expect(radio.ends).toBe(1);
    expect(radio.sessionOpen).toBe(false);
  });

  it('ends quietly when the cable is gone', async () => {
    const { radio, link } = open();
    await settle(link.hello());
    await radio.close();
    expect(await failure(link.read(0, 1))).toBeInstanceOf(RadioClosedError);
    await expect(settle(link.end())).resolves.toBeUndefined();
  });
});

describe('load commands', () => {
  /** `backUp`: go the whole way to a load over a memory that isn't ours. */
  async function load(link: KtWp12Mm9pdyLink, image: Uint8Array, backUp: boolean) {
    const hello = await link.hello();
    const readAll = async () => {
      const all = new Uint8Array(0x4000);
      for (let at = 0; at < all.length; at += 64) all.set(await link.read(at, 64), at);
      return all;
    };
    let proof: SafetyBackup | null = null;
    if (backUp) {
      const [first, second] = [await readAll(), await readAll()];
      proof = new SafetyBackup({ connection: link, hello, first, second });
      proof.fileSaved('backup.zip', first);
      proof.confirmSaved(true);
      proof.confirmLoad(true);
      proof.readAgain(hello, await readAll());
    }
    await link.begin(proof);
    for (const at of TABLE_PAGE_ADDRESSES) await link.writePage(at, image.subarray(at, at + 64));
    await link.writeSettings(encodeSettings(FIXTURE_SETTINGS).bytes);
    await link.commit({ tablesCrc: tablesCrc(image), title: 'New one', writtenAt: 1_800_000_001 });
    await link.end();
  }

  it.each([
    ['blank', buildBlankImage()],
    ['another firmware’s', buildForeignImage()],
  ])('puts a codeplug in a memory that is %s', async (_, memory) => {
    const source = buildMm9pdyImage();
    source.set(
      encodeChannel(2, { ...FIXTURE_CHANNEL, name: 'Added' }).bytes,
      ADDRESS.CHANNELS + 64,
    );
    const factory = memory.slice(0x3000);
    const { radio, link } = open(memory);
    await settle(load(link, source, true));
    const got = decodeMemory(radio.image);
    expect(got.header).toMatchObject({ title: 'New one', writtenAt: 1_800_000_001 });
    expect(got.channels.records.get(3)?.name).toBe('Added');
    expect(decodeSettings(radio.image)?.settings).toEqual(FIXTURE_SETTINGS);
    expect(radio.image.slice(0x3000)).toEqual(factory);
    expect(radio.ends).toBe(1);
  });

  it('commits once although COMMIT takes 0.9 s and is asked again', async () => {
    const { radio, link } = open();
    await settle(load(link, buildMm9pdyImage(), false));
    expect(radio.commits).toBe(1);
    expect(radio.frames.filter((f) => f.type === COMMAND.COMMIT)).toHaveLength(2);
  });

  it('forgets an unanswered COMMIT when another load begins', async () => {
    const { link } = open();
    await settle(load(link, buildMm9pdyImage(), false));
    expect([link.commitSent, link.commitUncertain]).toEqual([true, true]);
    await settle(link.hello().then(() => link.begin(null)));
    expect([link.commitSent, link.commitUncertain]).toEqual([false, false]);
  });

  it('does not replace a foreign memory unless told to', async () => {
    const { radio, link } = open(buildForeignImage());
    const before = radio.image.slice();
    expect(await failure(load(link, buildMm9pdyImage(), false))).toMatchObject({ status: 6 });
    expect(radio.image).toEqual(before);
  });

  it('says part may be on the radio once a load began', async () => {
    const { link } = open(undefined, { fault: (n) => (n > 2 ? 'drop' : undefined) });
    expect(await failure(load(link, buildMm9pdyImage(), false))).toMatchObject({
      sent: 'may-hold-part',
    });
  });
});

describe('the fake radio', () => {
  /** Sends frames by hand and returns the statuses answered, as `type:status`. */
  function byHand(image = buildMm9pdyImage()) {
    const { radio } = open(image);
    const reader = new FrameReader();
    let seq = 0;
    const send = async (type: number, payload: ArrayLike<number> = [], number = ++seq) => {
      await radio.write(buildFrame({ type, seq: number, payload: Uint8Array.from(payload) }));
    };
    const heard = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      reader.push(radio.takeOutput());
      const got: string[] = [];
      for (let f = reader.next(); 'type' in f; f = reader.next()) {
        got.push(`${(f.type & 0x7f).toString(16)}:${f.payload[0]}`);
      }
      return got;
    };
    const ask = async (type: number, payload: ArrayLike<number> = [], number?: number) => {
      await send(type, payload, number);
      return (await heard(20))[0];
    };
    return { radio, send, heard, ask, seq: () => seq };
  }
  const commit = () => {
    const payload = new Uint8Array(24);
    const crc = tablesCrc(buildMm9pdyImage());
    payload.set([crc >>> 24, (crc >>> 16) & 255, (crc >>> 8) & 255, crc & 255]);
    return payload;
  };

  it('says busy to another command while it commits, and nothing to the same one', async () => {
    const { radio, ask, send, heard, seq } = byHand();
    await ask(0x01);
    expect(await ask(0x11, [0])).toBe('11:0');
    await send(0x14, commit());
    const committing = seq();
    expect(await heard(100)).toEqual([]);
    await send(0x14, commit(), committing);
    await send(0x10, [0, 0, 1]);
    expect(await heard(100)).toEqual(['10:1']);
    expect(await heard(1_000)).toEqual(['14:0']);
    expect(radio.commits).toBe(1);
  });

  it('does a command with the same number but another payload anew', async () => {
    const { ask, seq } = byHand();
    await ask(0x01);
    const page = (high: number) => [high, 0, ...new Uint8Array(64)];
    expect(await ask(0x12, page(0x31))).toBe('12:3');
    expect(await ask(0x12, page(0x10), seq())).toBe('12:5');
  });

  it('forgets the last command when HELLO opens another session', async () => {
    const { radio, ask, seq } = byHand();
    await ask(0x01);
    expect(await ask(0x17)).toBe('17:0');
    await ask(0x01);
    expect(await ask(0x17, [], seq() - 1)).toBe('17:0');
    expect(radio.ends).toBe(2);
  });

  it('checks lengths first, then the address, then whether a load began', async () => {
    const { ask } = byHand();
    expect(await ask(0x01, [1])).toBe('1:2');
    await ask(0x01);
    expect(await ask(0x11)).toBe('11:2');
    expect(await ask(0x12, [0x31, 0])).toBe('12:2');
    expect(await ask(0x12, [0x31, 0, ...new Uint8Array(64)])).toBe('12:3');
    expect(await ask(0x12, [0x10, 0, ...new Uint8Array(64)])).toBe('12:5');
  });

  it('faults the command itself before it says that its memory is not ready', async () => {
    const { ask } = byHand();
    await ask(0x01);
    await ask(0x17);
    await ask(0x01);
    expect(await ask(0x10, [0x3f, 0xc1, 64])).toBe('10:3');
    expect(await ask(0x10, [0x3f, 0xc0, 64])).toBe('10:15');
    expect(await ask(0x12, [0x31, 0, ...new Uint8Array(64)])).toBe('12:3');
    expect(await ask(0x12, [0x10, 0, ...new Uint8Array(64)])).toBe('12:5');
    expect(await ask(0x13, new Uint8Array(128))).toBe('13:8');
    expect(await ask(0x13, encodeSettings(FIXTURE_SETTINGS).bytes)).toBe('13:5');
  });

  it('tries a command again that came while the memory was not ready', async () => {
    const { ask, heard, seq } = byHand();
    await ask(0x01);
    await ask(0x17);
    await ask(0x01);
    expect(await ask(0x11, [0])).toBe('11:15');
    await heard(1_000);
    expect(await ask(0x11, [0], seq())).toBe('11:0');
  });

  it('says nothing to a type it does not know', async () => {
    const { ask } = byHand();
    await ask(0x01);
    for (const type of [0x02, 0x0f, 0x18, 0x40, 0x4f]) expect(await ask(type)).toBeUndefined();
  });

  it('reads its memory again for a second after every END', async () => {
    const { ask, heard } = byHand();
    await ask(0x01);
    await ask(0x17);
    await ask(0x01);
    expect(await ask(0x10, [0, 0, 1])).toBe('10:15');
    await heard(1_000);
    expect(await ask(0x10, [0, 0, 1])).toBe('10:0');
  });
});
