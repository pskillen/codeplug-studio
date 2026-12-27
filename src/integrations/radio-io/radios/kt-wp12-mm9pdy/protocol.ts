/** The KT-WP12 with the MM9PDY firmware as a clone-image radio: reads, backs up, loads and restores its memory. */
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import {
  RadioAbortedError,
  RadioClosedError,
  RadioIoError,
  RadioNoResponseError,
  RadioProtocolError,
  adviseRadioError,
  type RadioRetryAdvice,
  type RadioSentState,
} from '../../kit/errors.ts';
import { memoryMapFromBytes, memoryMapToBytes } from '../../kit/memoryMap.ts';
import { reportProgress } from '../../kit/progress.ts';
import type { BytePipe, CloneImageRadio, IdentResult, MemoryMap, ProgressFn } from '../../types.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import type { RadioWriteOrganisation } from '../../radioWriteProjection.ts';
import { channelsFromMemory } from './channelDto.ts';
import type { MemoryState, RadioHello } from './commands.ts';
import { SETTINGS_BODY, decodeSettings } from './blocks.ts';
import { decodeMemory, withJournalApplied } from './image.ts';
import {
  ADDRESS,
  HEADER_SIZE,
  IMAGE_SIZE,
  JOURNAL_RECORD_SIZE,
  KT_WP12_MM9PDY_MODEL_ID,
  PAGE_SIZE,
  SETTINGS_SIZE,
  TABLE_SPANS,
  WORKING_STATE,
  sameButWorkingState,
  sameBytes,
} from './layout.ts';
import { KtWp12Mm9pdyLink } from './link.ts';
import { buildLoad, type RadioLoad } from './loadImage.ts';
import type { SettingsPlan } from './settingsPlan.ts';
import {
  askToTransmit,
  prepareRestore,
  runRestore,
  type AllowTransmittingResult,
  type PreparedRestore,
  type RadioAccess,
} from './restore.ts';
import { SafetyBackup, needsReplace, sameHello } from './safetyBackup.ts';
import type { SavedBackup } from './savedBackup.ts';

export const READ_STAGE = 'Reading the radio';
export const CHECK_STAGE = 'Reading it again to compare';
export const UNCHANGED_STAGE = 'Checking that nothing has changed';
export const SEND_STAGE = 'Sending the codeplug';
export const FINISH_STAGE = 'Finishing the load';
export const READ_BACK_STAGE = 'Reading it back to compare';

/** Shown on the radio and in Review as what was loaded last. */
const LOAD_TITLE = 'Codeplug Studio';

/** What a load that stopped part-way leaves behind, and the way on. */
export const UNFINISHED_LOAD =
  'Until a load is finished, the radio receives with its defaults and refuses to transmit. Connect and write again to finish it.';

const CANT_LOAD: Partial<Record<MemoryState, string>> = {
  closed:
    'The radio’s memory is closed: it is switched off, or still starting. Switch it on, then try again.',
  'being-read': 'The radio is still reading its memory. Wait a few seconds, then try again.',
  'no-answer': 'The radio’s memory doesn’t answer, so nothing can be written to it.',
};

type Opts = { onProgress?: ProgressFn; signal?: AbortSignal };

/** What Review was built on. A load is sent only while all of it still holds. */
interface PreparedLoad {
  hello: RadioHello;
  radioImage: Uint8Array;
  load: RadioLoad;
  image: MemoryMap;
  backup: SafetyBackup | null;
}

const finishing = (cur: number, { onProgress, signal }: Opts) =>
  reportProgress(onProgress, { cur, max: 1, msg: FINISH_STAGE, stage: FINISH_STAGE }, signal);

const stopped = (message: string, retry: RadioRetryAdvice, sent: RadioSentState) =>
  adviseRadioError(new RadioProtocolError(message), { retry, sent });

/**
 * Say what the radio is left with when a load stops part-way, and what to say if it was the user's Cancel that stopped
 * it. The error keeps its type.
 */
function explainCutOff(
  err: unknown,
  load: { left: RadioSentState; begun: boolean; commitSent: boolean; commitUncertain: boolean },
): unknown {
  if (!(err instanceof RadioIoError)) return err;
  err.sent ??= load.left;
  if (err.sent === 'nothing-sent') {
    err.cancelMessage = 'Write cancelled. Nothing was sent to the radio.';
    return err;
  }
  if (err.sent === 'nothing-saved') {
    err.cancelMessage =
      'Write cancelled. The radio had not begun the load, so its memory is as it was.';
    return err;
  }
  const cutOff =
    err instanceof RadioNoResponseError ||
    err instanceof RadioClosedError ||
    err instanceof RadioAbortedError;
  const state =
    load.commitUncertain || (load.commitSent && cutOff)
      ? 'Studio can’t tell whether the radio finished the load.'
      : load.begun
        ? 'The load isn’t finished, and part of it is in the radio.'
        : 'The radio may have begun the load, which isn’t finished.';
  err.message = `${err.message} ${state} ${UNFINISHED_LOAD}`;
  err.cancelMessage = `Write cancelled. ${state} ${UNFINISHED_LOAD}`;
  return adviseRadioError(err, { retry: 'reconnect', sent: 'may-hold-part' });
}

export class KtWp12Mm9pdyProtocol implements CloneImageRadio {
  private link: KtWp12Mm9pdyLink | null = null;
  private hello: RadioHello | null = null;
  private prepared: PreparedLoad | null = null;
  private preparedRestore: PreparedRestore | null = null;

  async connect(pipe: BytePipe, opts?: { signal?: AbortSignal }): Promise<IdentResult> {
    const link = new KtWp12Mm9pdyLink(pipe);
    this.link = link;
    try {
      this.hello = await link.hello(opts?.signal);
    } catch (err) {
      await this.disconnect();
      throw err;
    }
    return {
      raw: new Uint8Array(0),
      firmwareHint: this.firmwareLabel(),
      modelHints: [KT_WP12_MM9PDY_MODEL_ID],
    };
  }

  async disconnect(): Promise<void> {
    const { link } = this;
    this.link = null;
    this.prepared = null;
    this.preparedRestore = null;
    await link?.end();
  }

  /** What the radio said about itself when it was last asked. */
  get identity(): RadioHello | null {
    return this.hello;
  }

  /**
   * All 16 KB, whatever they hold, read twice. A cable without a check on every byte's way from the memory can't
   * otherwise tell a bad read from a good one, and a backup may be the only copy.
   */
  async download(opts: Opts & { progressStage?: string }): Promise<MemoryMap> {
    return memoryMapFromBytes((await this.readTwice(opts)).first);
  }

  private async readTwice(opts: Opts & { progressStage?: string }) {
    const link = this.connected();
    // The session may have lapsed while the user was deciding.
    const hello = (this.hello = await link.hello(opts.signal));
    const first = await this.readAll(link, opts, opts.progressStage ?? READ_STAGE);
    const second = await this.readAll(link, opts, opts.progressStage ?? CHECK_STAGE);
    if (!sameBytes(first, second)) {
      throw adviseRadioError(
        new RadioProtocolError(
          'Studio read the radio twice and the two copies differ, so neither was kept. Leave the radio’s keys alone while it is being read, then try again.',
        ),
        { retry: 'reconnect', sent: 'nothing-sent' },
      );
    }
    return { hello, first, second };
  }

  private connected(): KtWp12Mm9pdyLink {
    if (!this.link) throw new Error('Connect to the radio first.');
    return this.link;
  }

  private async readAll(
    link: KtWp12Mm9pdyLink,
    opts: Opts,
    stage: string,
    event: { dataSent?: boolean } = {},
  ): Promise<Uint8Array> {
    const image = new Uint8Array(IMAGE_SIZE);
    for (let at = 0; at < IMAGE_SIZE; at += PAGE_SIZE) {
      image.set(await link.read(at, PAGE_SIZE, opts.signal), at);
      reportProgress(
        opts.onProgress,
        { cur: at + PAGE_SIZE, max: IMAGE_SIZE, msg: stage, stage, ...event },
        opts.signal,
      );
    }
    return image;
  }

  /** The backup that has to be saved before the prepared load may be sent, or `null` when none has to be. */
  get safetyBackup(): SafetyBackup | null {
    return this.prepared?.backup ?? null;
  }

  /** What the radio held when the load was prepared. */
  get radioImage(): MemoryMap | null {
    return this.prepared && memoryMapFromBytes(this.prepared.radioImage);
  }

  /** Whose settings the prepared load sends, and what they change. */
  get settingsPlan(): SettingsPlan | null {
    return this.prepared?.load.settingsPlan ?? null;
  }

  async prepareWriteImage(
    build: { channels: readonly RadioChannelDto[]; organisation: RadioWriteOrganisation },
    opts: Opts,
  ): Promise<{ image: MemoryMap; findings: readonly ExportWarning[] }> {
    this.prepared = null;
    const link = this.connected();
    this.hello = await link.hello(opts.signal);
    assertCanLoad(this.hello);
    const { hello, first, second } = await this.readTwice(opts);
    assertCanLoad(hello);
    const load = buildLoad({
      channels: build.channels,
      zones: build.organisation.zones ?? [],
      radioImage: first,
      memory: hello.memory,
      settings: build.organisation.ktWp12Mm9pdySettings,
    });
    const image = memoryMapFromBytes(load.image);
    this.prepared = {
      hello,
      radioImage: first,
      load,
      image,
      backup: needsReplace(hello.memory)
        ? new SafetyBackup({ connection: link, hello, first, second })
        : null,
    };
    return { image, findings: load.findings };
  }

  /** Send the load that was prepared, once. Reads the radio before and after it. */
  async upload(image: MemoryMap, opts: Opts): Promise<void> {
    const { prepared } = this;
    const link = this.connected();
    this.prepared = null;
    if (!prepared || prepared.image !== image) {
      throw stopped(
        'Studio has no load prepared for this radio. Start the write again.',
        'reconnect',
        'nothing-sent',
      );
    }
    const before = await this.assertUnchanged(link, prepared, opts);
    const writtenAt = Math.floor(Date.now() / 1000);
    await this.send(link, prepared, writtenAt, opts);
    await this.assertLoaded(link, prepared.load, before, writtenAt, opts);
  }

  /**
   * The user may have taken minutes over Review, and may have changed the radio on the cable. Nothing decided there
   * holds for another radio or another memory, so any difference stops the load.
   */
  private async assertUnchanged(
    link: KtWp12Mm9pdyLink,
    { hello, radioImage, backup }: PreparedLoad,
    opts: Opts,
  ): Promise<Uint8Array> {
    reportProgress(
      opts.onProgress,
      { cur: 0, max: IMAGE_SIZE, msg: UNCHANGED_STAGE, stage: UNCHANGED_STAGE, dataSent: false },
      opts.signal,
    );
    const again = (this.hello = await link.hello(opts.signal));
    const changed = () =>
      stopped(
        'This isn’t the radio Studio read, or its memory has changed since. Nothing was sent. Start the write again.',
        'reconnect',
        'nothing-sent',
      );
    if (!sameHello(again, hello)) throw changed();
    const now = await this.readAll(link, opts, UNCHANGED_STAGE, { dataSent: false });
    if (!sameButWorkingState(now, radioImage)) throw changed();
    backup?.readAgain(again, now);
    return now;
  }

  private async send(
    link: KtWp12Mm9pdyLink,
    { load, backup }: PreparedLoad,
    writtenAt: number,
    opts: Opts,
  ): Promise<void> {
    const { signal } = opts;
    const max = load.pages.length * PAGE_SIZE + SETTINGS_SIZE;
    const sent = (cur: number, event: { dataSent?: boolean } = {}) =>
      reportProgress(
        opts.onProgress,
        { cur, max, msg: SEND_STAGE, stage: SEND_STAGE, ...event },
        signal,
      );
    let asked = false;
    let begun = false;
    try {
      sent(0, { dataSent: true });
      asked = true;
      await link.begin(backup, signal);
      begun = true;
      for (const [i, { address, bytes }] of load.pages.entries()) {
        await link.writePage(address, bytes, signal);
        sent((i + 1) * PAGE_SIZE);
      }
      await link.writeSettings(load.settings, signal);
      sent(max);
      finishing(0, opts);
      await link.commit({ tablesCrc: load.tablesCrc, title: LOAD_TITLE, writtenAt }, signal);
    } catch (err) {
      throw explainCutOff(err, {
        left: asked ? link.leaves : 'nothing-sent',
        begun,
        commitSent: asked && link.commitSent,
        commitUncertain: asked && link.commitUncertain,
      });
    }
    // The radio starts from its new memory at the end of the session.
    await link.end();
  }

  /** Success is what the radio holds afterwards, not what it answered. */
  private async assertLoaded(
    link: KtWp12Mm9pdyLink,
    load: RadioLoad,
    before: Uint8Array,
    writtenAt: number,
    opts: Opts,
  ): Promise<void> {
    let problem: string;
    try {
      finishing(1, opts);
      const hello = (this.hello = await link.hello(opts.signal));
      const image = await this.readAll(link, opts, READ_BACK_STAGE);
      const found = differences(load, before, image);
      const isOurs =
        hello.memory === 'good' &&
        hello.loaded?.title === LOAD_TITLE &&
        hello.loaded.writtenAt === writtenAt;
      if (isOurs && found.length === 0) return;
      problem = isOurs
        ? `What the radio holds differs from what Studio sent: ${found.join(', ')}.`
        : 'The radio doesn’t report the load as its codeplug.';
    } catch (err) {
      if (err instanceof RadioIoError) {
        err.message = `The radio accepted the load, but Studio couldn’t read it back to compare: ${err.message}`;
        err.cancelMessage =
          'Write cancelled. The radio had finished the load, but Studio stopped before it had read it back to compare. Read the radio to check it, or write again.';
        adviseRadioError(err, { retry: 'reconnect', sent: 'write-complete' });
      }
      throw err;
    }
    const differs = stopped(
      `${problem} Don’t rely on it: connect and write again. If it happens again, read the radio and save a backup.`,
      'reconnect',
      'write-complete',
    );
    // A Cancel at the last moment doesn't hide what was found.
    differs.cancelMessage = differs.message;
    throw differs;
  }

  /** What a restore needs of this class: every HELLO is kept, and none passes with a memory that can't be used. */
  private access(): RadioAccess {
    const link = this.connected();
    return {
      link,
      hello: async (signal) => {
        const hello = (this.hello = await link.hello(signal));
        assertCanLoad(hello);
        return hello;
      },
      readTwice: (opts) => this.readTwice(opts),
      readAll: (opts, stage, event) => this.readAll(link, opts, stage, event),
    };
  }

  /**
   * Read the radio for a restore of `file`, and refuse a file that isn't this radio's. Returns the backup of what the
   * radio holds now: it has to be saved and agreed to before {@link restore} sends anything.
   */
  async prepareRestore(file: SavedBackup, opts: Opts): Promise<SafetyBackup> {
    this.preparedRestore = null;
    const prepared = await prepareRestore(this.access(), file, opts);
    this.preparedRestore = prepared;
    return prepared.backup;
  }

  /** Put back what was prepared, once. Returns what the radio says about itself after a read-back that matched. */
  async restore(opts: Opts): Promise<RadioHello> {
    const prepared = this.preparedRestore;
    this.preparedRestore = null;
    if (!prepared) {
      throw stopped(
        'Studio has no restore prepared for this radio. Start the restore again.',
        'reconnect',
        'nothing-sent',
      );
    }
    return runRestore(this.access(), prepared, opts);
  }

  /** Have the radio ask its user whether it may transmit, if its calibration is still the one in `file`. */
  async allowTransmitting(file: SavedBackup, opts: Opts): Promise<AllowTransmittingResult> {
    return askToTransmit(this.access(), file, opts);
  }

  /** A load is made from the whole of the radio's memory, in {@link prepareWriteImage}. */
  encodeChannels(): MemoryMap {
    throw new Error('The KT-WP12 MM9PDY load is made by prepareWriteImage.');
  }

  decodeChannels(image: MemoryMap): RadioChannelDto[] {
    return channelsFromMemory(decodeMemory(memoryMapToBytes(image)));
  }

  readFirmware(): string | undefined {
    return this.firmwareLabel();
  }

  private firmwareLabel(): string | undefined {
    return this.hello ? `MM9PDY ${this.hello.firmware}` : undefined;
  }
}

function assertCanLoad({ memory }: RadioHello): void {
  const why = CANT_LOAD[memory];
  if (why) throw stopped(why, 'reconnect', 'nothing-sent');
}

interface Span {
  start: number;
  end: number;
}
const copies = (addresses: readonly number[], size: number): Span[] =>
  addresses.map((start) => ({ start, end: start + size }));

/** The only parts that may differ from before the load, byte for byte. Everything else has to be as it was. */
const MAY_CHANGE: readonly { what: string; why: string; spans: readonly Span[] }[] = [
  {
    what: 'header',
    why: 'The radio writes it at BEGIN and COMMIT. HELLO says whether it is the load’s.',
    spans: copies(ADDRESS.HEADER_COPIES, HEADER_SIZE),
  },
  {
    what: 'journal',
    why: 'The radio’s own, for finishing a save that was cut off.',
    spans: [{ start: ADDRESS.JOURNAL_PAGE, end: ADDRESS.JOURNAL_RECORD + JOURNAL_RECORD_SIZE }],
  },
  {
    what: 'settings',
    why: 'The radio picks the copy and numbers it. What the good copy says is compared with what was sent.',
    spans: copies(ADDRESS.SETTINGS_COPIES, SETTINGS_SIZE),
  },
  {
    what: 'tables',
    why: 'They are the load. Compared with what was sent.',
    spans: TABLE_SPANS,
  },
  {
    what: 'working state',
    why: 'The radio writes down how it was left while it is on.',
    spans: [WORKING_STATE],
  },
];
const mayChange = Uint8Array.from({ length: IMAGE_SIZE }, (_, at) =>
  MAY_CHANGE.some(({ spans }) => spans.some((s) => at >= s.start && at < s.end)) ? 1 : 0,
);

/** What isn't as it was sent, or was changed and should not have been. */
function differences(load: RadioLoad, before: Uint8Array, stored: Uint8Array): string[] {
  const after = withJournalApplied(stored);
  const found: string[] = [];
  if (TABLE_SPANS.some((s) => !sameBytes(part(after, s), part(load.image, s)))) {
    found.push('the channel, zone, FM or DTMF tables');
  }
  const settings = decodeSettings(after)?.raw;
  if (!settings || !sameBytes(part(settings, SETTINGS_BODY), part(load.settings, SETTINGS_BODY))) {
    found.push('the settings');
  }
  const changedAt = stored.findIndex((v, at) => !mayChange[at] && v !== before[at]);
  if (changedAt >= 0) {
    const address = changedAt.toString(16).toUpperCase().padStart(4, '0');
    found.push(`data that a load never touches, from ${address} on`);
  }
  return found;
}

const part = (image: Uint8Array, { start, end }: Span) => image.subarray(start, end);
