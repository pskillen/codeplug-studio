/**
 * One cable session with a KT-WP12 running the MM9PDY firmware: ask, wait, ask again.
 *
 * The same frame with the same sequence number is sent again when no answer comes; the radio repeats the answer to a
 * command it has finished rather than doing it twice.
 */
import { FrameTrace, hexBytes } from '../../kit/frameTrace.ts';
import {
  RadioIoError,
  RadioProtocolError,
  RadioTimeoutError,
  adviseRadioError,
  type RadioSentState,
} from '../../kit/errors.ts';
import { throwIfAborted } from '../../kit/progress.ts';
import type { BytePipe } from '../../types.ts';
import { COMMAND, decodeHello, type RadioHello } from './commands.ts';
import { ANSWER_BIT, FrameReader, buildFrame } from './frame.ts';
import { PAGE_SIZE, encodeText } from './layout.ts';
import {
  OwnAreaRead,
  assertMayRestore,
  assertMaySeal,
  assertOwnRadio,
} from './restoreInterlock.ts';
import { assertMayReplace, type SafetyBackup } from './safetyBackup.ts';
import type { SavedBackup } from './savedBackup.ts';
import { STATUS, noHelloError, statusError, wentSilentError } from './statusErrors.ts';
import { assertCommandAllowed } from './writeFence.ts';
import { KT_WP12_MM9PDY_LIMITS as LIMITS } from '@core/radios/qyt/kt-wp12-mm9pdy/limits.ts';

const RESEND_MS = 500;
const SILENCE_MS = 5_000;
/** For "busy" and "not ready". */
const NOT_NOW_MS = 10_000;
/** For a question on the radio's screen. */
const ASKING_MS = 90_000;
const PAUSE_MS = 100;
const END_TRIES = 3;

/** The commands that change a radio's memory for the first time in a session. */
const FIRST: ReadonlySet<number> = new Set([COMMAND.BEGIN, COMMAND.RESTORE, COMMAND.SEAL]);

/** Answers to one of those that say it wasn't done: the memory is as it was. */
const NOT_DONE: ReadonlySet<number> = new Set([
  STATUS.BUSY,
  STATUS.WRONG_LENGTH,
  STATUS.ADDRESS_NOT_ALLOWED,
  STATUS.NO_SESSION,
  STATUS.MEMORY_NOT_OURS,
  STATUS.CRC_DIFFERS,
  STATUS.REFUSED,
  STATUS.ASKING,
  STATUS.SUPPLY_LOW,
  STATUS.WRONG_ORDER,
  STATUS.CALIBRATION_BLANK,
  STATUS.NOT_READY,
]);

/**
 * The same, even when an earlier copy of the frame went unanswered: a radio that had done it would repeat "done" to
 * this one. The others may also come from a radio that has restarted since.
 */
const SETTLED: ReadonlySet<number> = new Set([
  STATUS.MEMORY_NOT_OURS,
  STATUS.CRC_DIFFERS,
  STATUS.REFUSED,
  STATUS.ASKING,
  STATUS.CALIBRATION_BLANK,
]);

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const empty = new Uint8Array(0);

/**
 * The only place a byte goes to this radio. A frame is one write: the radio drops one with a gap in it.
 * A BEGIN that replaces a memory that isn't ours goes only with the complete proof of its backup. RESTORE and SEAL go
 * only to the radio their file came from.
 */
async function sendFrame(
  link: {
    pipe: BytePipe;
    owner: KtWp12Mm9pdyLink;
    replace: SafetyBackup | null;
    file: SavedBackup | null;
    ownArea: OwnAreaRead;
  },
  type: number,
  seq: number,
  payload: Uint8Array,
): Promise<Uint8Array> {
  const { pipe } = link;
  assertCommandAllowed(type, payload);
  if (type === COMMAND.BEGIN && payload[0] !== 0) {
    assertMayReplace(link.replace, link.owner, 'load');
  }
  if (type === COMMAND.RESTORE) {
    const proof = { file: link.file, replaces: link.replace };
    assertMayRestore(proof, link.ownArea, link.owner, payload);
  }
  if (type === COMMAND.SEAL) assertMaySeal(link.file, link.ownArea, payload);
  const frame = buildFrame({ type, seq, payload });
  await pipe.write(frame);
  return frame;
}

export class KtWp12Mm9pdyLink {
  readonly trace = new FrameTrace();
  private readonly reader = new FrameReader();
  /** Random, because the radio may still remember the commands of a session that was cut off. */
  private seq = Math.floor(Math.random() * 256);
  private open = false;
  /** What the radio may hold after an error now. */
  private sent: RadioSentState = 'nothing-sent';
  private replace: SafetyBackup | null = null;
  /** The file a RESTORE or SEAL goes by. */
  private file: SavedBackup | null = null;
  /** What this session has read of the part that belongs to one radio. */
  private readonly ownArea = new OwnAreaRead();
  /** A first command went unanswered: the radio may have done it, whatever it answers to the same frame later. */
  private firstUnanswered = false;
  /** The radio has done one: from here on it holds part, whatever a later answer says. */
  private firstDone = false;
  private commitGone = false;
  /** The same for a COMMIT: a radio that restarts after it has forgotten the session, not the load. */
  private commitUnanswered = false;

  constructor(private readonly pipe: BytePipe) {}

  /** What the radio may hold after what was sent so far. */
  get leaves(): RadioSentState {
    return this.sent;
  }

  /** Whether this load's COMMIT may have reached the radio. */
  get commitSent(): boolean {
    return this.commitGone;
  }

  /** Whether this load's COMMIT went unanswered and nothing since says how it ended. */
  get commitUncertain(): boolean {
    return this.commitUnanswered;
  }

  /** Open the session, or refresh it, and wait while the radio reads its memory. */
  async hello(signal?: AbortSignal): Promise<RadioHello> {
    const until = Date.now() + NOT_NOW_MS;
    // Another radio may be on the cable by now.
    this.ownArea.forget();
    for (;;) {
      const answer = await this.ask(COMMAND.HELLO, empty, signal);
      this.open = true;
      const hello = decodeHello(answer);
      if (!hello) {
        throw adviseRadioError(
          new RadioProtocolError(
            'This radio’s MM9PDY firmware speaks a version of the cable protocol that this Studio doesn’t know. Update Studio.',
          ),
          { retry: 'none', sent: 'nothing-sent' },
        );
      }
      if (hello.memory !== 'being-read' || Date.now() >= until) return hello;
      await pause(PAUSE_MS);
    }
  }

  async read(at: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    const answer = await this.ask(COMMAND.READ, Uint8Array.of(at >> 8, at & 0xff, length), signal);
    if (answer.length !== length + 1) {
      throw adviseRadioError(new RadioProtocolError('The radio sent the wrong number of bytes.'), {
        retry: 'reconnect',
        sent: this.sent,
      });
    }
    const bytes = answer.slice(1);
    this.ownArea.note(at, bytes);
    return bytes;
  }

  /** Forget what an earlier load, restore or approval left behind. */
  private startAnew(replace: SafetyBackup | null, file: SavedBackup | null): void {
    this.replace = replace;
    this.file = file;
    this.sent = 'nothing-sent';
    this.firstUnanswered = false;
    this.firstDone = false;
    this.commitGone = false;
    this.commitUnanswered = false;
  }

  /** `replace` is the proof that allows a load over a memory that isn't ours. `null` is an ordinary load. */
  async begin(replace: SafetyBackup | null, signal?: AbortSignal): Promise<void> {
    this.startAnew(replace, null);
    await this.ask(COMMAND.BEGIN, Uint8Array.of(replace ? 1 : 0), signal);
  }

  async writePage(at: number, page: Uint8Array, signal?: AbortSignal): Promise<void> {
    if (page.length !== PAGE_SIZE) throw new RangeError(`A page is ${PAGE_SIZE} bytes`);
    await this.ask(COMMAND.WRITE, Uint8Array.of(at >> 8, at & 0xff, ...page), signal);
  }

  async writeSettings(block: Uint8Array, signal?: AbortSignal): Promise<void> {
    await this.ask(COMMAND.SETTINGS, block, signal);
  }

  async commit(
    load: { tablesCrc: number; title: string; writtenAt: number },
    signal?: AbortSignal,
  ): Promise<void> {
    const payload = new Uint8Array(24);
    const view = new DataView(payload.buffer);
    view.setUint32(0, load.tablesCrc);
    payload.set(encodeText(load.title, LIMITS.TITLE_LENGTH), 4);
    view.setUint32(20, load.writtenAt);
    await this.ask(COMMAND.COMMIT, payload, signal);
    this.sent = 'write-complete';
  }

  /** Throws unless this session has read all of the radio's own part and it is the file's. The sender checks it again. */
  assertOwnRadio(file: SavedBackup): void {
    try {
      assertOwnRadio(file, this.ownArea);
    } catch (err) {
      throw err instanceof RadioIoError ? adviseRadioError(err, { sent: 'nothing-sent' }) : err;
    }
  }

  /** Before the first {@link restorePage}: the file to put back, and the proof that what it replaces is saved. */
  startRestore(file: SavedBackup, replaces: SafetyBackup): void {
    this.startAnew(replaces, file);
  }

  /** The radio wants the pages from the top down, and asks its user before it takes the first. */
  async restorePage(at: number, signal?: AbortSignal): Promise<void> {
    if (!this.file) throw new Error('No restore was started.');
    const payload = Uint8Array.of(at >> 8, at & 0xff, ...this.file.page(at));
    await this.ask(COMMAND.RESTORE, payload, signal);
  }

  /** Ask at the radio whether it may transmit on the calibration it has. Carries the checksum of the file's. */
  async seal(file: SavedBackup, signal?: AbortSignal): Promise<void> {
    this.startAnew(null, file);
    const payload = new Uint8Array(4);
    new DataView(payload.buffer).setUint32(0, file.calibrationCrc);
    await this.ask(COMMAND.SEAL, payload, signal);
    this.sent = 'write-complete';
  }

  /**
   * Close the session, if one was opened. Never throws, and takes no signal: it runs after an error or a cancel too,
   * and the radio closes a session by itself after 5 s.
   */
  async end(): Promise<void> {
    if (!this.open) return;
    this.open = false;
    this.ownArea.forget();
    this.seq = (this.seq + 1) & 0xff;
    try {
      for (let i = 0; i < END_TRIES; i++) {
        await this.send(COMMAND.END, empty);
        const answer = await this.answerTo(COMMAND.END);
        if (answer && answer[0] !== STATUS.BUSY) return;
        if (answer) await pause(RESEND_MS);
      }
    } catch {
      // The cable is gone: nothing more to do.
    }
  }

  private send(type: number, payload: Uint8Array): Promise<Uint8Array> {
    return sendFrame(
      {
        pipe: this.pipe,
        owner: this,
        replace: this.replace,
        file: this.file,
        ownArea: this.ownArea,
      },
      type,
      this.seq,
      payload,
    );
  }

  /** Send a command until it is done. Returns the answer, status byte included. */
  private async ask(type: number, payload: Uint8Array, signal?: AbortSignal): Promise<Uint8Array> {
    this.seq = (this.seq + 1) & 0xff;
    try {
      return await this.askUntilDone(type, payload, signal);
    } catch (err) {
      if (err instanceof RadioIoError) {
        err.debugText ??= this.trace.format();
        err.sent ??= this.sent;
      }
      throw err;
    }
  }

  private async askUntilDone(
    type: number,
    payload: Uint8Array,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    let heardAt = Date.now();
    let wait = null as { why: 'asking' | 'not-now'; since: number } | null;
    for (;;) {
      throwIfAborted(signal);
      if (type === COMMAND.COMMIT) this.commitGone = true;
      const frame = await this.send(type, payload);
      if (FIRST.has(type)) this.sent = 'may-hold-part';
      this.trace.push('TX', hexBytes(frame));
      const answer = await this.answerTo(type);
      if (!answer) {
        if (FIRST.has(type)) this.firstUnanswered = true;
        if (type === COMMAND.COMMIT) this.commitUnanswered = true;
        if (Date.now() - heardAt < SILENCE_MS) continue;
        throw this.open ? wentSilentError(this.sent) : noHelloError();
      }
      heardAt = Date.now();
      const status = answer[0]!;
      if (status === STATUS.DONE) {
        if (FIRST.has(type)) this.firstDone = true;
        return answer;
      }
      if (FIRST.has(type) && !this.firstDone) {
        if (type !== COMMAND.BEGIN && SETTLED.has(status)) this.firstUnanswered = false;
        if (NOT_DONE.has(status) && !this.firstUnanswered) this.sent = 'nothing-saved';
      }
      // Only a radio that still has the load open compares its tables, so this one didn't finish it.
      if (type === COMMAND.COMMIT && status === STATUS.CRC_DIFFERS) this.commitUnanswered = false;
      const why =
        status === STATUS.ASKING
          ? 'asking'
          : status === STATUS.BUSY || status === STATUS.NOT_READY
            ? 'not-now'
            : null;
      if (!why) throw statusError(status, type, this.sent);
      // Each kind of wait has its own time: a long question must not use up the patience for "busy" after it.
      if (wait?.why !== why) wait = { why, since: heardAt };
      if (heardAt - wait.since >= (why === 'asking' ? ASKING_MS : NOT_NOW_MS)) {
        throw statusError(status, type, this.sent);
      }
      await pause(PAUSE_MS);
    }
  }

  /** The answer to the last command, or `null` when none came in time. Text and older answers are skipped. */
  private async answerTo(type: number): Promise<Uint8Array | null> {
    const until = Date.now() + RESEND_MS;
    for (;;) {
      const got = this.reader.next();
      if ('need' in got) {
        const left = until - Date.now();
        if (left <= 0) return null;
        try {
          this.reader.push(await this.pipe.readExact(got.need, left));
        } catch (err) {
          if (err instanceof RadioTimeoutError) return null;
          throw err;
        }
      } else if (
        got.type === (type | ANSWER_BIT) &&
        got.seq === this.seq &&
        got.payload.length > 0
      ) {
        this.trace.push('RX', hexBytes(got.payload));
        return got.payload;
      } else {
        this.trace.push('STALE', `type ${got.type.toString(16)} seq ${got.seq}`);
      }
    }
  }
}
