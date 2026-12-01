/**
 * BTech family CloneImageRadio: ident and Read (Write arrives in a later step).
 * Cite: CHIRP chirp/drivers/btech.py `_do_ident` l. 420-462, `_download` l. 497-514.
 */
import type { BytePipe, CloneImageRadio, IdentResult, MemoryMap, ProgressFn } from '../../types.ts';
import { makeBtechReadFrame, parseBtechReadReply } from '../../kit/codecs/btechClone.ts';
import { FrameTrace, TracingPipe, hexBytes } from '../../kit/frameTrace.ts';
import { createMemoryMap, memoryMapFromBytes } from '../../kit/memoryMap.ts';
import {
  RadioAbortedError,
  RadioIoError,
  RadioProtocolError,
  RadioTimeoutError,
  RadioWrongIdentError,
  adviseRadioError,
} from '../../kit/errors.ts';
import { reportProgress, throwIfAborted } from '../../kit/progress.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import { decodeBtechChannels, encodeBtechChannelsIntoImage } from './channelCodec.ts';
import type { BtechLayout } from './layout.ts';

const ACK = 0x06;

function hasSequence(haystack: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new RadioAbortedError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** The only places this file writes to the pipe. */
async function sendBtechMagic(pipe: BytePipe, magic: Uint8Array): Promise<void> {
  await pipe.write(magic);
}
async function sendBtechReadRequest(pipe: BytePipe, addr: number, len: number): Promise<void> {
  await pipe.write(makeBtechReadFrame(addr, len));
}
async function sendBtechReadEnd(pipe: BytePipe): Promise<void> {
  await pipe.write(Uint8Array.of(ACK));
}

export class BtechCloneProtocol implements CloneImageRadio {
  private pipe: BytePipe | null = null;
  private readonly trace = new FrameTrace();
  private identFresh = false;
  private lastIdent: Uint8Array | null = null;
  private priorImage: MemoryMap | null = null;

  constructor(readonly layout: BtechLayout) {}

  async connect(
    pipe: BytePipe,
    opts?: { signal?: AbortSignal; settleScale?: number; handshake?: 'read' | 'none' },
  ): Promise<IdentResult> {
    this.pipe = new TracingPipe(pipe, this.trace);
    if (opts?.handshake !== 'none') {
      await this.ident(opts?.signal);
      this.identFresh = true;
    }
    return {
      raw: this.lastIdent ?? new Uint8Array(0),
      modelHints: [this.layout.radioModelId],
    };
  }

  private requirePipe(): BytePipe {
    if (!this.pipe) throw new RadioProtocolError('Radio is not connected.');
    return this.pipe;
  }

  private async ident(signal?: AbortSignal): Promise<void> {
    const { layout } = this;
    const pipe = this.requirePipe();
    throwIfAborted(signal);
    if (pipe.drain) await pipe.drain();
    else await pipe.flush?.();
    await sendBtechMagic(pipe, layout.magic);
    const reply = await pipe.readExact(layout.identLength, layout.identTimeoutMs);
    const ok = reply[0] === ACK && layout.fingerprints.some((fp) => hasSequence(reply, fp));
    if (!ok) {
      const err = adviseRadioError(
        new RadioWrongIdentError(
          `This radio doesn't answer as a ${layout.protocolLabel}. Nothing was written.`,
        ),
        { retry: 'reconnect', sent: 'nothing-sent' },
      );
      err.debugText = `Ident reply: ${hexBytes(reply, layout.identLength)}\n${this.trace.format()}`;
      throw err;
    }
    await sleep(layout.settleAfterIdentMs, signal);
    this.lastIdent = reply.slice();
  }

  async download(opts: {
    onProgress?: ProgressFn;
    signal?: AbortSignal;
    progressStage?: string;
  }): Promise<MemoryMap> {
    const { layout } = this;
    const pipe = this.requirePipe();
    const { signal } = opts;
    if (!this.identFresh) await this.ident(signal);
    this.identFresh = false;
    const image = createMemoryMap(layout.imageSize);
    const blocks = layout.imageSize / layout.readBlockSize;
    try {
      for (let i = 0; i < blocks; i++) {
        throwIfAborted(signal);
        const addr = i * layout.readBlockSize;
        await sendBtechReadRequest(pipe, addr, layout.readBlockSize);
        const hex = `0x${addr.toString(16).padStart(4, '0')}`;
        let reply: Uint8Array;
        try {
          reply = await pipe.readExact(layout.readBlockSize + 5, layout.ioTimeoutMs);
        } catch (e) {
          if (e instanceof RadioTimeoutError) {
            throw adviseRadioError(new RadioTimeoutError(`No reply for block ${hex}`), {
              retry: 'reconnect',
              sent: 'nothing-sent',
            });
          }
          throw e;
        }
        image.set(addr, parseBtechReadReply(reply, addr, layout.readBlockSize));
        reportProgress(
          opts.onProgress,
          {
            cur: i + 1,
            max: blocks,
            msg: `Reading 0x${addr.toString(16).padStart(4, '0')}`,
            ...(opts.progressStage ? { stage: opts.progressStage } : {}),
          },
          signal,
        );
      }
      await sendBtechReadEnd(pipe);
    } catch (err) {
      if (err instanceof RadioIoError && err.debugText === undefined) {
        err.debugText = this.trace.format();
      }
      throw err;
    }
    this.priorImage = memoryMapFromBytes(image.bytes);
    return image;
  }

  async upload(): Promise<void> {
    // Step 05 replaces this. Refuse before touching the pipe.
    throw adviseRadioError(new RadioProtocolError('KT-WP12 Write is not built yet.'), {
      retry: 'none',
      sent: 'nothing-sent',
    });
  }

  decodeChannels(image: MemoryMap): RadioChannelDto[] {
    return decodeBtechChannels(this.layout, image);
  }

  /** No band filtering here: Write does that when it prepares the image. */
  encodeChannels(image: MemoryMap, channels: readonly RadioChannelDto[]): MemoryMap {
    const copy = memoryMapFromBytes(image.bytes);
    encodeBtechChannelsIntoImage(this.layout, copy, channels);
    return copy;
  }

  readFirmware(): string | undefined {
    return undefined;
  }

  getLastIdent(): Uint8Array | null {
    return this.lastIdent;
  }

  getPriorImage(): MemoryMap | null {
    return this.priorImage;
  }

  async disconnect(): Promise<void> {
    this.pipe = null;
    this.identFresh = false;
    this.lastIdent = null;
    this.priorImage = null;
  }
}

export function createBtechCloneProtocol(layout: BtechLayout): BtechCloneProtocol {
  return new BtechCloneProtocol(layout);
}
