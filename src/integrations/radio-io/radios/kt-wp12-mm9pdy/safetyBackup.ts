/**
 * Hard interlock on replacing what a radio holds: by a load over a memory that holds no MM9PDY codeplug, or by a
 * restore over any memory. What is there may be the only copy, so BEGIN may carry the replace flag, and RESTORE may go
 * out, only with a complete proof: this class. The function that sends the frame checks it (`link.ts`); the screens
 * only fill it in.
 */
import { RadioInterlockError, adviseRadioError } from '../../kit/errors.ts';
import type { MemoryState, RadioHello } from './commands.ts';
import { IMAGE_SIZE, sameBytes, sameButWorkingState } from './layout.ts';

export const REPLACE_INTERLOCK_KEY = 'kt-wp12-mm9pdy-replace';

const REPLACED: ReadonlySet<MemoryState> = new Set(['blank', 'unknown', 'other-version']);

/** Whether a load over this memory replaces something that isn't ours. A half-finished load is ours. */
export const needsReplace = (memory: MemoryState): boolean => REPLACED.has(memory);

/** The radio has no serial number: all it says about itself has to be the same. */
export function sameHello(a: RadioHello, b: RadioHello): boolean {
  return (
    a.firmware === b.firmware &&
    a.formatMajor === b.formatMajor &&
    a.formatMinor === b.formatMinor &&
    a.memory === b.memory &&
    a.calibration?.crc === b.calibration?.crc &&
    a.calibration?.seal === b.calibration?.seal &&
    a.loaded?.title === b.loaded?.title &&
    a.loaded?.writtenAt === b.loaded?.writtenAt
  );
}

function refuse(why: string): never {
  throw adviseRadioError(
    new RadioInterlockError(
      `Studio refused to replace what is in this radio: ${why}. Nothing was sent.`,
      REPLACE_INTERLOCK_KEY,
    ),
    { retry: 'reconnect', sent: 'nothing-sent' },
  );
}

/** What the backup is taken for. A proof for one is no proof for the other. */
export type ReplacedBy = 'load' | 'restore';

export class SafetyBackup {
  readonly #replacedBy: ReplacedBy;
  readonly #connection: object;
  readonly #hello: RadioHello;
  readonly #first: Uint8Array;
  readonly #second: Uint8Array;
  #file: { name: string; image: Uint8Array } | null = null;
  #saveConfirmed = false;
  #loadConfirmed = false;
  #again: { hello: RadioHello; image: Uint8Array } | null = null;

  /** `first` and `second` are two reads of the whole memory over `connection`, and `hello` what the radio said then. */
  constructor(read: {
    connection: object;
    hello: RadioHello;
    first: Uint8Array;
    second: Uint8Array;
    replacedBy?: ReplacedBy;
  }) {
    this.#replacedBy = read.replacedBy ?? 'load';
    this.#connection = read.connection;
    this.#hello = { ...read.hello };
    this.#first = read.first.slice();
    this.#second = read.second.slice();
  }

  /** The 16 KB to save. */
  get image(): Uint8Array {
    return this.#first.slice();
  }

  get fileName(): string | null {
    return this.#file?.name ?? null;
  }

  /** A file was offered to the user. `image` is what that file holds, read back out of it. */
  fileSaved(name: string, image: Uint8Array): void {
    this.#file = { name, image: image.slice() };
    this.#saveConfirmed = false;
  }

  confirmSaved(yes: boolean): void {
    this.#saveConfirmed = yes;
  }

  confirmLoad(yes: boolean): void {
    this.#loadConfirmed = yes;
  }

  /** The whole memory read once more, just before the load. */
  readAgain(hello: RadioHello, image: Uint8Array): void {
    this.#again = { hello: { ...hello }, image: image.slice() };
  }

  /** Whether the user has done their part. The rest is checked when the load is sent. */
  get confirmed(): boolean {
    return this.#file !== null && this.#saveConfirmed && this.#loadConfirmed;
  }

  /** Throws unless every part is there, for this use, and `connection` is the one the backup was read over. */
  assertComplete(connection: object, replacedBy: ReplacedBy): void {
    if (this.#replacedBy !== replacedBy) refuse(`the backup wasn’t made for a ${replacedBy}`);
    if (this.#connection !== connection) refuse('the backup was read over another connection');
    if (replacedBy === 'load' && !needsReplace(this.#hello.memory)) {
      refuse('its memory isn’t one that has to be replaced');
    }
    if (this.#first.length !== IMAGE_SIZE) refuse('the backup isn’t the whole memory');
    if (!sameBytes(this.#first, this.#second)) refuse('the two reads for the backup differ');
    if (!this.#file) refuse('the backup hasn’t been saved as a file');
    if (!sameBytes(this.#file.image, this.#first)) {
      refuse('the saved file doesn’t hold what was read from the radio');
    }
    if (!this.#saveConfirmed) refuse('you haven’t confirmed that the backup is saved');
    if (!this.#loadConfirmed) refuse('you haven’t confirmed that it may be replaced');
    if (!this.#again) refuse('the radio wasn’t read again just before it was to be replaced');
    if (!sameHello(this.#again.hello, this.#hello)) {
      refuse('the radio no longer says the same about itself as when it was backed up');
    }
    // A radio that works from its memory writes down how it was left, so that may differ and is not worth a new backup.
    const same = this.#hello.memory === 'good' ? sameButWorkingState : sameBytes;
    if (!same(this.#again.image, this.#first)) {
      refuse('its memory no longer matches the backup');
    }
  }
}

/** For the function that sends the frame: anything but a complete {@link SafetyBackup} is refused. */
export function assertMayReplace(
  proof: unknown,
  connection: object,
  replacedBy: ReplacedBy,
): asserts proof is SafetyBackup {
  if (!(proof instanceof SafetyBackup)) refuse('there is no backup of it');
  proof.assertComplete(connection, replacedBy);
}
