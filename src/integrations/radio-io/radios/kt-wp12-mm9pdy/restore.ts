/** Putting a backup back, and asking the radio to allow transmitting: the steps, and what to say at each end. */
import {
  RadioIoError,
  RadioProtocolError,
  adviseRadioError,
  type RadioRetryAdvice,
  type RadioSentState,
} from '../../kit/errors.ts';
import { reportProgress } from '../../kit/progress.ts';
import type { ProgressFn } from '../../types.ts';
import { decodeJournal } from './blocks.ts';
import type { MemoryState, RadioHello } from './commands.ts';
import { withJournalApplied } from './image.ts';
import {
  ADDRESS,
  IMAGE_SIZE,
  JOURNAL_RECORD_SIZE,
  OWN_AREA,
  PAGE_SIZE,
  RESTORE_PAGE_ADDRESSES,
  WORKING_STATE,
  sameButWorkingState,
  sameBytes,
} from './layout.ts';
import type { KtWp12Mm9pdyLink } from './link.ts';
import { SafetyBackup, sameHello } from './safetyBackup.ts';
import type { SavedBackup } from './savedBackup.ts';

export const RESTORE_UNCHANGED_STAGE = 'Checking that nothing has changed';
export const ASK_STAGE = 'Waiting for a yes at the radio';
export const RESTORE_STAGE = 'Putting the backup back';
export const RESTORE_READ_BACK_STAGE = 'Reading it back to compare';
export const COMPARE_CALIBRATION_STAGE = 'Comparing the calibration with the backup';

type Opts = { onProgress?: ProgressFn; signal?: AbortSignal };

/** What the steps need of the protocol: it keeps what the radio last said about itself. */
export interface RadioAccess {
  readonly link: KtWp12Mm9pdyLink;
  /** Opens the session again if it lapsed. Throws when the radio's memory can't be used at all. */
  hello(signal?: AbortSignal): Promise<RadioHello>;
  readTwice(opts: Opts): Promise<{ hello: RadioHello; first: Uint8Array; second: Uint8Array }>;
  readAll(opts: Opts, stage: string, event?: { dataSent?: boolean }): Promise<Uint8Array>;
}

/** A restore the user can still turn down. `backup` has to be saved and agreed to before it may run. */
export interface PreparedRestore {
  readonly file: SavedBackup;
  readonly hello: RadioHello;
  readonly backup: SafetyBackup;
}

const stopped = (message: string, retry: RadioRetryAdvice, sent: RadioSentState) =>
  adviseRadioError(new RadioProtocolError(message), { retry, sent });

/** Read what the radio holds now, and see that the file is this radio's. Sends nothing that changes it. */
export async function prepareRestore(
  radio: RadioAccess,
  file: SavedBackup,
  opts: Opts,
): Promise<PreparedRestore> {
  await radio.hello(opts.signal);
  const { hello, first, second } = await radio.readTwice(opts);
  radio.link.assertOwnRadio(file);
  const backup = new SafetyBackup({
    connection: radio.link,
    hello,
    first,
    second,
    replacedBy: 'restore',
  });
  return { file, hello, backup };
}

/** Put the file back, and return what the radio says about itself once the read-back matched. */
export async function runRestore(
  radio: RadioAccess,
  { file, hello, backup }: PreparedRestore,
  opts: Opts,
): Promise<RadioHello> {
  const { onProgress, signal } = opts;
  const stage = (label: string, cur: number, max: number, event: { dataSent?: boolean } = {}) =>
    reportProgress(onProgress, { cur, max, msg: label, stage: label, ...event }, signal);

  stage(RESTORE_UNCHANGED_STAGE, 0, IMAGE_SIZE, { dataSent: false });
  const again = await radio.hello(signal);
  const before = await radio.readAll(opts, RESTORE_UNCHANGED_STAGE, { dataSent: false });
  const same = hello.memory === 'good' ? sameButWorkingState : sameBytes;
  if (!sameHello(again, hello) || !same(before, backup.image)) {
    throw stopped(
      'This isn’t the radio Studio read, or its memory has changed since. Nothing was sent. Start the restore again.',
      'reconnect',
      'nothing-sent',
    );
  }
  backup.readAgain(again, before);

  const { link } = radio;
  const pages = RESTORE_PAGE_ADDRESSES.length;
  let done = 0;
  link.startRestore(file, backup);
  try {
    stage(ASK_STAGE, 0, 1, { dataSent: true });
    for (const at of RESTORE_PAGE_ADDRESSES) {
      await link.restorePage(at, signal);
      done++;
      if (done === 1) stage(ASK_STAGE, 1, 1);
      stage(RESTORE_STAGE, done * PAGE_SIZE, pages * PAGE_SIZE);
    }
  } catch (err) {
    throw explainCutOff(err, link.leaves, done);
  }
  // The radio starts from its new memory at the end of the session.
  await link.end();
  return readBack(radio, file, before, opts);
}

function explainCutOff(err: unknown, left: RadioSentState, done: number): unknown {
  if (!(err instanceof RadioIoError)) return err;
  err.sent ??= left;
  if (err.sent === 'nothing-sent') {
    err.cancelMessage = 'Restore cancelled. Nothing was sent to the radio.';
    return err;
  }
  if (err.sent === 'nothing-saved') {
    const state = 'Nothing was restored: the radio’s memory is as it was.';
    err.message = `${err.message} ${state}`;
    err.cancelMessage = `Restore cancelled. ${state} If the radio still asks, answer no.`;
    return err;
  }
  // The answer to the first or the last page may be all that is missing.
  const sure = done > 0 && done < RESTORE_PAGE_ADDRESSES.length - 1;
  const state =
    `The restore didn’t finish. The radio’s memory ${sure ? 'now holds' : 'may hold'} part of the backup and part of ` +
    'what was there before, so don’t use the radio like this. Connect it and restore the same backup again: that starts ' +
    'from the beginning, however far this one got.';
  err.message = `${err.message} ${state}`;
  err.cancelMessage = `Restore cancelled. ${state}`;
  return adviseRadioError(err, { retry: 'reconnect', sent: 'may-hold-part' });
}

/** Success is what the radio holds afterwards, not what it answered. */
async function readBack(
  radio: RadioAccess,
  file: SavedBackup,
  before: Uint8Array,
  opts: Opts,
): Promise<RadioHello> {
  let found: string[];
  let hello: RadioHello;
  try {
    hello = await radio.hello(opts.signal);
    found = differences(file.image, before, await radio.readAll(opts, RESTORE_READ_BACK_STAGE), {
      inUse: hello.memory === 'good',
    });
  } catch (err) {
    if (err instanceof RadioIoError) {
      const state =
        'The radio took the whole backup, but Studio couldn’t read it back to compare, so don’t rely on it yet. Connect it and restore the same backup again.';
      err.message = `${err.message} ${state}`;
      err.cancelMessage = `Restore cancelled. ${state}`;
      adviseRadioError(err, { retry: 'reconnect', sent: 'write-complete' });
    }
    throw err;
  }
  if (found.length === 0) return hello;
  const differs = stopped(
    `What the radio holds differs from the backup: ${found.join(', ')}. Don’t rely on it: connect the radio and restore the same backup again.`,
    'reconnect',
    'write-complete',
  );
  // A Cancel at the last moment doesn't hide what was found.
  differs.cancelMessage = differs.message;
  throw differs;
}

const hex = (at: number) => at.toString(16).toUpperCase().padStart(4, '0');

/**
 * What isn't as it should be. A radio that works from the restored memory (`inUse`) has already written down how it is
 * left, and finished an edit that the backup caught half-way. Nothing else may differ.
 */
function differences(
  file: Uint8Array,
  before: Uint8Array,
  stored: Uint8Array,
  { inUse }: { inUse: boolean },
): string[] {
  const hadEdit = inUse && decodeJournal(file) !== null;
  const wanted = inUse ? withJournalApplied(file) : file;
  const got = inUse ? withJournalApplied(stored) : stored;
  const mayDiffer = (at: number) =>
    inUse &&
    ((at >= WORKING_STATE.start && at < WORKING_STATE.end) ||
      (hadEdit && at >= ADDRESS.JOURNAL_PAGE && at < ADDRESS.JOURNAL_RECORD + JOURNAL_RECORD_SIZE));
  const found: string[] = [];
  const restored = got.findIndex(
    (v, at) => at < OWN_AREA.start && v !== wanted[at] && !mayDiffer(at),
  );
  if (restored >= 0) found.push(`from ${hex(restored)} on`);
  const own = stored.findIndex((v, at) => at >= OWN_AREA.start && v !== before[at]);
  if (own >= 0) found.push(`data that a restore never touches, from ${hex(own)} on`);
  return found;
}

const NO_USE: Partial<Record<MemoryState, string>> = {
  blank: 'The backup holds a blank codeplug memory.',
  'half-loaded': 'The backup was made after a load that never finished.',
  'other-version':
    'The backup is in a version of the MM9PDY format that this firmware doesn’t use.',
};
const NOT_OURS =
  'The backup isn’t an MM9PDY codeplug. It probably belongs to the firmware the radio ran when it was made, and only that firmware can use it.';

/**
 * Why the radio only receives once it holds this memory, or `null` when it works from it. The one rule for Review, which
 * goes by the file, and for Done.
 */
export function onlyReceivesText(memory: MemoryState): string | null {
  if (memory === 'good') return null;
  return `${NO_USE[memory] ?? NOT_OURS} After the restore the radio receives with its defaults and refuses to transmit until a codeplug is written to it.`;
}

/** What the memory a restore left means: whether the radio works from it is the radio's word, why not is the file's. */
export function restoredMemoryText(file: SavedBackup, { memory }: RadioHello): string {
  if (memory === 'good') return 'The radio works from the restored codeplug.';
  return onlyReceivesText(file.memory) ?? onlyReceivesText(memory)!;
}

export interface AllowTransmittingResult {
  /** What the radio said last. */
  hello: RadioHello;
  /** It was allowed before, so nothing was asked. */
  already: boolean;
}

/** Ask the radio to allow transmitting on the calibration in `file`. Whether it does is what it says afterwards. */
export async function askToTransmit(
  radio: RadioAccess,
  file: SavedBackup,
  opts: Opts,
): Promise<AllowTransmittingResult> {
  const { onProgress, signal } = opts;
  const stage = (label: string, cur: number, max: number) =>
    reportProgress(onProgress, { cur, max, msg: label, stage: label }, signal);
  const { link } = radio;
  const first = await radio.hello(signal);
  if (first.memory !== 'good') {
    throw stopped(
      'The radio holds no complete MM9PDY codeplug, so it can’t be allowed to transmit yet. Write a codeplug to it first. Nothing was sent.',
      'none',
      'nothing-sent',
    );
  }
  if (first.calibration?.seal === 'blank') {
    throw stopped(
      'The radio’s calibration is blank, so it can’t be allowed to transmit. Nothing was sent.',
      'none',
      'nothing-sent',
    );
  }
  if (first.calibration?.seal === 'good') return { hello: first, already: true };

  const { start, end } = OWN_AREA;
  for (let at = start; at < end; at += PAGE_SIZE) {
    await link.read(at, PAGE_SIZE, signal);
    stage(COMPARE_CALIBRATION_STAGE, at + PAGE_SIZE - start, end - start);
  }
  let asked = false;
  try {
    stage(ASK_STAGE, 0, 1);
    asked = true;
    await link.seal(file, signal);
  } catch (err) {
    throw explainNotAllowed(err, asked ? link.leaves : 'nothing-sent');
  }
  await link.end();
  try {
    const hello = await radio.hello(signal);
    stage(ASK_STAGE, 1, 1);
    return { hello, already: false };
  } catch (err) {
    if (err instanceof RadioIoError) {
      const state =
        'It was agreed at the radio, but Studio couldn’t ask the radio how it stands now. Connect it again to see.';
      err.message = `${err.message} ${state}`;
      err.cancelMessage = `Cancelled. ${state}`;
      adviseRadioError(err, { retry: 'reconnect', sent: 'write-complete' });
    }
    throw err;
  }
}

function explainNotAllowed(err: unknown, left: RadioSentState): unknown {
  if (!(err instanceof RadioIoError)) return err;
  err.sent ??= left;
  if (err.sent === 'nothing-sent') {
    err.cancelMessage = 'Cancelled. Nothing was sent to the radio.';
    return err;
  }
  if (err.sent === 'nothing-saved') {
    err.message = `${err.message} Nothing has changed: the radio still won’t transmit.`;
    err.cancelMessage =
      'Cancelled. Nothing has changed: the radio still won’t transmit. If it still asks, answer no.';
    return err;
  }
  const state =
    'Studio can’t tell whether the radio now allows transmitting. Connect it again: the radio says how it stands.';
  err.message = `${err.message} ${state}`;
  err.cancelMessage = `Cancelled. ${state}`;
  return adviseRadioError(err, { retry: 'reconnect' });
}
