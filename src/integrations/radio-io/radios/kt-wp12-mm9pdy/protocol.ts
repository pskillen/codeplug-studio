/** The KT-WP12 with the MM9PDY firmware as a clone-image radio: reads and backs up its whole 16 KB. No Write yet. */
import { RadioProtocolError, RadioUnsupportedError, adviseRadioError } from '../../kit/errors.ts';
import { memoryMapFromBytes, memoryMapToBytes } from '../../kit/memoryMap.ts';
import { reportProgress } from '../../kit/progress.ts';
import type { BytePipe, CloneImageRadio, IdentResult, MemoryMap, ProgressFn } from '../../types.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import { channelsFromMemory } from './channelDto.ts';
import type { RadioHello } from './commands.ts';
import { decodeMemory } from './image.ts';
import { IMAGE_SIZE, KT_WP12_MM9PDY_MODEL_ID, PAGE_SIZE } from './layout.ts';
import { KtWp12Mm9pdyLink } from './link.ts';

export const READ_STAGE = 'Reading the radio';
export const CHECK_STAGE = 'Reading it again to compare';

export function writeNotBuiltError(): RadioUnsupportedError {
  return adviseRadioError(
    new RadioUnsupportedError('Studio can’t write to a KT-WP12 with the MM9PDY firmware yet.'),
    { retry: 'none', sent: 'nothing-sent' },
  );
}

export class KtWp12Mm9pdyProtocol implements CloneImageRadio {
  private link: KtWp12Mm9pdyLink | null = null;
  private hello: RadioHello | null = null;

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
  async download(opts: {
    onProgress?: ProgressFn;
    signal?: AbortSignal;
    progressStage?: string;
  }): Promise<MemoryMap> {
    const { link } = this;
    if (!link) throw new Error('Connect to the radio before reading it.');
    // The session may have lapsed while the user was deciding.
    this.hello = await link.hello(opts.signal);
    const first = await this.readAll(link, opts, opts.progressStage ?? READ_STAGE);
    const second = await this.readAll(link, opts, opts.progressStage ?? CHECK_STAGE);
    if (first.some((b, i) => b !== second[i])) {
      throw adviseRadioError(
        new RadioProtocolError(
          'Studio read the radio twice and the two copies differ, so neither was kept. Leave the radio’s keys alone while it is being read, then try again.',
        ),
        { retry: 'reconnect', sent: 'nothing-sent' },
      );
    }
    return memoryMapFromBytes(first);
  }

  private async readAll(
    link: KtWp12Mm9pdyLink,
    opts: { onProgress?: ProgressFn; signal?: AbortSignal },
    stage: string,
  ): Promise<Uint8Array> {
    const image = new Uint8Array(IMAGE_SIZE);
    for (let at = 0; at < IMAGE_SIZE; at += PAGE_SIZE) {
      image.set(await link.read(at, PAGE_SIZE, opts.signal), at);
      reportProgress(
        opts.onProgress,
        { cur: at + PAGE_SIZE, max: IMAGE_SIZE, msg: stage, stage },
        opts.signal,
      );
    }
    return image;
  }

  async upload(): Promise<void> {
    throw writeNotBuiltError();
  }

  encodeChannels(): MemoryMap {
    throw writeNotBuiltError();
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
