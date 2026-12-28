/**
 * A pretend KT-WP12 with the MM9PDY firmware on the far end of a BytePipe, behaving as the protocol document says.
 * It keeps its own time with setTimeout and Date, so tests drive it with fake timers (`settle`).
 */
import { vi } from 'vitest';
import { RadioClosedError, RadioTimeoutError } from '../../../kit/errors.ts';
import { crc32Ieee } from '../../../kit/checksums.ts';
import type { BytePipe } from '../../../types.ts';
import { decodeHeader, decodeJournal, decodeRadioPage, decodeSettings } from '../blocks.ts';
import { MEMORY_STATES, type MemoryState } from '../commands.ts';
import { FrameReader, buildFrame, type Frame } from '../frame.ts';
import {
  ADDRESS,
  IMAGE_SIZE,
  SETTINGS_SIZE,
  decodeText,
  isBlank,
  isOneValue,
  putUint,
  u32,
} from '../layout.ts';
import { tablesCrc } from '../image.ts';
import {
  MADE_UP_CALIBRATION,
  makeHeader,
  makeRadioPage,
  sealBlock,
  settingsNumber,
} from './syntheticImage.ts';

/** The first page of a restore, and how far down the next one is. */
const RESTORE_TOP = 0x30c0;
const ANSWER_MS = 5;
const SESSION_MS = 5_000;
const READ_MEMORY_MS = 1_000;
/** Busy, asking, low supply, not ready: not the last word, so the same frame is tried again and not repeated. */
const TRIED_AGAIN = [1, 10, 11, 15];
/** Payload lengths by type. The radio looks at these first. */
const LENGTHS: Record<number, number> = {
  0x01: 0,
  0x10: 3,
  0x11: 1,
  0x12: 66,
  0x13: SETTINGS_SIZE,
  0x14: 24,
  0x15: 66,
  0x16: 4,
  0x17: 0,
};

export interface FakeRadioOptions {
  /** Answers nothing at all: another firmware, switched off, or no cable. */
  silent?: boolean;
  /** Status text each second while no session is open. */
  statusText?: string;
  /** What to do with the answer to the nth good frame (from 1). */
  fault?: (
    nth: number,
    frame: Frame,
  ) => 'drop' | 'damage' | 'twice' | { status: number } | undefined;
  /** Reports this whatever the image holds. */
  memory?: MemoryState;
  commitMs?: number;
  /** What the person at the radio does with a question, and after how long. Default yes, after 3 s. */
  person?: 'yes' | 'no' | 'nobody';
  personMs?: number;
  /** What it found its calibration's checksum to be at start-up, if that isn't what the image says. */
  calibrationCrc?: number;
  /**
   * What it calls its memory while a restore isn't finished. The protocol document leaves that open, so by default it
   * goes by the headers it holds at that moment.
   */
  unfinishedRestore?: MemoryState;
  /** Default 0.1.0. */
  firmware?: readonly [number, number, number];
  protocolVersion?: number;
}

export class FakeMm9pdyRadio implements BytePipe {
  /** Every write as it came, one entry each. */
  readonly writes: Uint8Array[] = [];
  /** Every good frame. */
  readonly frames: Frame[] = [];
  ends = 0;
  commits = 0;
  closed = false;
  sessionOpen = false;

  private out: number[] = [];
  private waiters: (() => void)[] = [];
  /** The command being done (no answer yet), or the last one done. */
  private last: { frame: Frame; answer: Uint8Array | null } | null = null;
  private loadBegun = false;
  /** One restore: agreed at the radio in this session, and the page it took last. */
  private restoreAgreed = false;
  private restoredTo: number | null = null;
  private restoreUnfinished = false;
  private sealed = false;
  /** The question on its screen: what it is about, and since when. */
  private question: { about: string; since: number } | null = null;
  private readingUntil = 0;
  private sessionTimer: ReturnType<typeof setTimeout> | undefined;
  private textTimer: ReturnType<typeof setInterval> | undefined;

  constructor(
    readonly image: Uint8Array,
    readonly opts: FakeRadioOptions = {},
  ) {
    if (opts.statusText) {
      this.textTimer = setInterval(() => {
        if (!this.sessionOpen) this.emit(this.textBytes());
      }, 1_000);
    }
  }

  /** Off and on again: the session and the answers it remembers are gone, the memory stays. */
  restart(): void {
    clearTimeout(this.sessionTimer);
    this.last = null;
    this.closeSession();
  }

  /** Put stray bytes on the line. */
  emit(bytes: Uint8Array): void {
    for (const b of bytes) this.out.push(b);
    for (const wake of this.waiters.splice(0)) wake();
  }

  /** Everything sent so far that nobody has read, for a test that talks to the radio by hand. */
  takeOutput(): Uint8Array {
    return Uint8Array.from(this.out.splice(0));
  }

  textBytes(): Uint8Array {
    return new TextEncoder().encode(`${this.opts.statusText ?? ''}\r\n`);
  }

  async write(data: Uint8Array): Promise<void> {
    if (this.closed) throw new RadioClosedError();
    this.writes.push(data.slice());
    // A frame has to come in one piece, so each write is looked at alone.
    const reader = new FrameReader();
    reader.push(data);
    const frame = reader.next();
    if ('need' in frame || this.opts.silent) return;
    this.frames.push(frame);
    this.handle(frame, this.frames.length);
  }

  async readExact(n: number, timeoutMs: number): Promise<Uint8Array> {
    const until = Date.now() + timeoutMs;
    while (this.out.length < n) {
      if (this.closed) throw new RadioClosedError();
      const left = until - Date.now();
      if (left <= 0) throw new RadioTimeoutError();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return Uint8Array.from(this.out.splice(0, n));
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.sessionTimer);
    clearInterval(this.textTimer);
    for (const wake of this.waiters.splice(0)) wake();
  }

  private get memory(): MemoryState {
    if (this.opts.memory) return this.opts.memory;
    if (Date.now() < this.readingUntil) return 'being-read';
    if (this.restoreUnfinished && this.opts.unfinishedRestore) return this.opts.unfinishedRestore;
    const head = decodeHeader(this.image);
    if (head.state === 'ok') return head.header.complete ? 'good' : 'half-loaded';
    if (head.state !== 'none') return 'other-version';
    return isBlank(this.image) ? 'blank' : 'unknown';
  }

  private handle(frame: Frame, nth: number): void {
    const { type, seq } = frame;
    clearTimeout(this.sessionTimer);
    this.sessionTimer = setTimeout(() => this.closeSession(), SESSION_MS);
    // Not for this firmware: no answer, not even a refusal.
    if (type !== 0x01 && (type < 0x10 || type > 0x17)) return;
    const last = this.last;
    const same =
      last?.frame.type === type &&
      last.frame.seq === seq &&
      last.frame.payload.join() === frame.payload.join();
    if (type !== 0x01 && last) {
      if (!last.answer) {
        // Still at work: the answer to that one is on its way, and anything else has to wait.
        if (!same) this.send(frame, nth, Uint8Array.of(1), ANSWER_MS);
        return;
      }
      if (same && type !== 0x10 && !TRIED_AGAIN.includes(last.answer[0]!)) {
        this.send(frame, nth, last.answer, ANSWER_MS);
        return;
      }
    }
    const fault = this.opts.fault?.(nth, frame);
    if (typeof fault === 'object') {
      this.send(frame, nth, Uint8Array.of(fault.status), ANSWER_MS);
      return;
    }
    const answer = this.execute(frame);
    const takes = type === 0x14 && answer[0] === 0 ? (this.opts.commitMs ?? 900) : 0;
    if (type !== 0x01) {
      const entry = { frame, answer: takes ? null : answer };
      this.last = entry;
      if (takes) setTimeout(() => (entry.answer = answer), takes);
    }
    this.send(frame, nth, answer, takes + ANSWER_MS);
  }

  private send(frame: Frame, nth: number, payload: Uint8Array, afterMs: number): void {
    const fault = this.opts.fault?.(nth, frame);
    if (fault === 'drop') return;
    const bytes = buildFrame({ type: frame.type | 0x80, seq: frame.seq, payload });
    if (fault === 'damage') bytes[bytes.length - 3]! ^= 0x10;
    setTimeout(() => this.emit(bytes), afterMs);
    if (fault === 'twice') setTimeout(() => this.emit(bytes), afterMs + 2);
  }

  /** The radio reads its memory again after every END, and after a session with a load in it that just stopped. */
  private closeSession(ended = false): void {
    this.sessionOpen = false;
    const wrote = this.loadBegun || this.restoredTo !== null || this.sealed;
    if (ended || wrote) this.readingUntil = Date.now() + READ_MEMORY_MS;
    if (this.restoredTo !== null) this.finishEdit();
    this.loadBegun = false;
    this.restoreAgreed = false;
    this.restoredTo = null;
    this.sealed = false;
    this.question = null;
  }

  /** Starting from a memory that is ours, it puts an edit that was cut off in its place. */
  private finishEdit(): void {
    const head = decodeHeader(this.image);
    const edit = decodeJournal(this.image);
    if (head.state !== 'ok' || !head.header.complete || !edit) return;
    this.image.set(edit.page, edit.address);
    this.image.fill(0xff, ADDRESS.JOURNAL_RECORD, ADDRESS.JOURNAL_RECORD + 16);
  }

  /** Ask the person at the radio. `null` once they agreed, else the status to answer with. */
  private asks(about: string): 9 | 10 | null {
    this.question ??= { about, since: Date.now() };
    if (this.question.about !== about) this.question = { about, since: Date.now() };
    const { person = 'yes', personMs = 3_000 } = this.opts;
    if (person === 'nobody' || Date.now() - this.question.since < personMs) return 10;
    this.question = null;
    return person === 'yes' ? null : 9;
  }

  private get calibration(): Uint8Array {
    return this.image.subarray(MADE_UP_CALIBRATION.start, MADE_UP_CALIBRATION.end);
  }

  private get calibrationCrc(): number {
    return this.opts.calibrationCrc ?? crc32Ieee(this.calibration);
  }

  /** Over the older copy, numbered on from the newer one. */
  private putHeader(opts: Omit<Parameters<typeof makeHeader>[0], 'sequence'>): void {
    const numbers = ADDRESS.HEADER_COPIES.map((at) => {
      const alone = new Uint8Array(IMAGE_SIZE).fill(0xff);
      alone.set(this.image.subarray(at, at + 64), at);
      return decodeHeader(alone).state === 'none' ? 0 : u32(this.image, at + 4);
    });
    const older = numbers[0]! <= numbers[1]! ? 0 : 1;
    const sequence = Math.max(...numbers) + 1;
    this.image.set(makeHeader({ ...opts, sequence }), ADDRESS.HEADER_COPIES[older]!);
  }

  private execute({ type, payload }: Frame): Uint8Array {
    const status = (n: number) => Uint8Array.of(n);
    if (type === 0x01) {
      if (payload.length) return status(2);
      // Another program may well count from the same number.
      if (!this.sessionOpen && this.last?.answer) this.last = null;
      this.sessionOpen = true;
      return this.helloAnswer();
    }
    if (!this.sessionOpen) return status(4);
    if (type in LENGTHS && payload.length !== LENGTHS[type]) return status(2);
    if (type === 0x17) {
      this.ends++;
      this.closeSession(true);
      return status(0);
    }
    // What is wrong with the command itself comes before what the memory is doing.
    const { memory } = this;
    const notNow =
      memory === 'closed' || memory === 'being-read'
        ? status(15)
        : memory === 'no-answer'
          ? status(12)
          : null;
    const at = (payload[0]! << 8) | payload[1]!;
    switch (type) {
      case 0x10: {
        const n = payload[2]!;
        if (n < 1 || n > 64 || at + n > IMAGE_SIZE) return status(3);
        if (notNow) return notNow;
        return Uint8Array.of(0, ...this.image.subarray(at, at + n));
      }
      case 0x11: {
        if (notNow) return notNow;
        const ours = memory === 'good' || memory === 'half-loaded';
        if (!ours && !(payload[0]! & 1)) return status(6);
        this.loadBegun = true;
        this.putHeader({ complete: false });
        return status(0);
      }
      case 0x12: {
        const table = (at >= 0x300 && at < 0x600) || (at >= 0x1000 && at < 0x3000);
        if (!table || at % 64) return status(3);
        if (!this.loadBegun) return status(5);
        if (notNow) return notNow;
        this.image.set(payload.subarray(2), at);
        return status(0);
      }
      case 0x13: {
        const number = settingsNumber(this.image);
        const slot = this.image.slice();
        slot.fill(0xff, ADDRESS.SETTINGS_COPIES[0], ADDRESS.ZONES);
        slot.set(payload, ADDRESS.SETTINGS_COPIES[0]);
        if (!decodeSettings(slot)) return status(8);
        if (!this.loadBegun) return status(5);
        if (notNow) return notNow;
        const block = payload.slice();
        putUint(block, 4, 4, number + 1);
        this.image.set(sealBlock(block), ADDRESS.SETTINGS_COPIES[(number + 1) % 2]!);
        return status(0);
      }
      case 0x14: {
        if (!this.loadBegun) return status(5);
        if (notNow) return notNow;
        this.commits++;
        const view = new DataView(payload.buffer, payload.byteOffset);
        if (view.getUint32(0) !== tablesCrc(this.image)) return status(7);
        this.putHeader({
          title: decodeText(payload.subarray(4, 20)) ?? '',
          writtenAt: view.getUint32(20),
        });
        return status(0);
      }
      case 0x15: {
        if (at % 64 || at > RESTORE_TOP) return status(3);
        if (notNow) return notNow;
        const next = this.restoredTo === null ? RESTORE_TOP : this.restoredTo - 64;
        if (at !== next && at !== this.restoredTo) return status(13);
        if (!this.restoreAgreed) {
          const not = this.asks('Restore a backup?');
          if (not) return status(not);
          this.restoreAgreed = true;
        }
        this.image.set(payload.subarray(2), at);
        this.restoredTo = at;
        this.restoreUnfinished = at !== 0;
        return status(0);
      }
      case 0x16: {
        if (notNow) return notNow;
        if (memory !== 'good') return status(6);
        if (isOneValue(this.calibration)) return status(14);
        const crc = new DataView(payload.buffer, payload.byteOffset).getUint32(0);
        if (crc !== this.calibrationCrc) return status(7);
        const not = this.asks('Allow transmit?');
        if (not) return status(not);
        this.sealed = true;
        const pages = ADDRESS.RADIO_PAGE_COPIES;
        this.image.set(makeRadioPage(crc, 2), pages[0]);
        this.image.set(makeRadioPage(crc, 1), pages[1]);
        return status(0);
      }
      default:
        throw new Error(`The pretend radio has no command ${type}`);
    }
  }

  private helloAnswer(): Uint8Array {
    const { memory } = this;
    const a = new Uint8Array(42);
    const view = new DataView(a.buffer);
    const firmware = this.opts.firmware ?? [0, 1, 0];
    a.set([0, this.opts.protocolVersion ?? 1, ...firmware, 1, 0, MEMORY_STATES.indexOf(memory)]);
    a[8] = this.loadBegun ? 1 : 0;
    if (memory === 'good') {
      const kept = decodeRadioPage(this.image)?.calibrationCrc;
      a[9] = isOneValue(this.calibration)
        ? 3
        : kept === undefined
          ? 0
          : kept === this.calibrationCrc
            ? 1
            : 2;
      view.setUint32(10, this.calibrationCrc);
    }
    a[14] = 128;
    view.setUint16(15, 256);
    a.set([32, 16, 16, 16, 8], 17);
    const head = decodeHeader(this.image);
    if (head.state === 'ok') {
      a.set(new TextEncoder().encode(head.header.title), 22);
      view.setUint32(38, head.header.writtenAt);
    }
    return a;
  }
}

/** Run fake timers until `work` is done. Rejections come back as rejections. */
export async function settle<T>(work: Promise<T>): Promise<T> {
  let done = false;
  const watched = work.finally(() => {
    done = true;
  });
  watched.catch(() => undefined);
  while (!done) await vi.advanceTimersByTimeAsync(5);
  return watched;
}
