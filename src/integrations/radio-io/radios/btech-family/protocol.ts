/**
 * BTech family CloneImageRadio: ident and Read (Write arrives in a later step).
 * Cite: CHIRP chirp/drivers/btech.py `_do_ident` l. 420-462, `_download` l. 497-514.
 */
import type { BytePipe, CloneImageRadio, IdentResult, MemoryMap, ProgressFn } from '../../types.ts';
import {
  makeBtechReadFrame,
  makeBtechWriteFrame,
  parseBtechReadReply,
  readBtechWriteAck,
} from '../../kit/codecs/btechClone.ts';
import { captureWriteVerifyStaging } from '../../writeVerifyCompare.ts';
import type { WriteVerifyStagingSnapshot } from '../../writeVerify.ts';
import type { RadioBackupManifestV1 } from '../../backup/types.ts';
import { intendedBtechRestoreImage } from './restoreFromBackup.ts';
import { assertBtechUploadPlan, assertBtechWriteAllowed } from './writeFence.ts';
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
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import { pushGeneralInfoWarning, pushGeneralWarning } from '@core/import-export/exportWarning.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import type { RadioWriteOrganisation } from '../../radioWriteProjection.ts';
import { readBtechBandLimits, splitChannelsByBand } from './bands.ts';
import { decodeBtechChannels, encodeBtechChannelsIntoImage } from './channelCodec.ts';
import type { BtechLayout } from './layout.ts';

const ACK = 0x06;
const RESTART_POLL_MS = 25;
const RESTART_REPORT_MS = 250;

export const BTECH_RESTART_MESSAGE =
  'The radio restarted during the read. Wait for it to finish starting up, then try again. Nothing was changed on the radio.';

/** The radio sent its startup text where a reply belonged. */
export class BtechRadioRestartedError extends RadioProtocolError {
  constructor() {
    super(BTECH_RESTART_MESSAGE);
    this.name = 'BtechRadioRestartedError';
  }
}

/** A real reply starts 0x06 or 0x05; printable ASCII there is the radio's startup text ("Uart functional ..."). */
function isBannerStart(b: number | undefined): boolean {
  return b !== undefined && b >= 0x20 && b <= 0x7e;
}

function restartedError(layout: BtechLayout, reply: Uint8Array, trace: FrameTrace): RadioIoError {
  const err = adviseRadioError(new BtechRadioRestartedError(), {
    retry: 'reconnect',
    sent: 'nothing-sent',
  });
  err.debugText = `Reply: ${hexBytes(reply, Math.min(reply.length, layout.identLength))}\n${trace.format()}`;
  return err;
}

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
/** The one guarded sender: the fence runs before the frame is built, the ACK is read before returning. */
async function sendBtechWriteFrame(
  pipe: BytePipe,
  layout: BtechLayout,
  addr: number,
  payload: Uint8Array,
  onStray: (b: number) => void,
): Promise<void> {
  assertBtechWriteAllowed(layout, addr, payload.length);
  await pipe.write(makeBtechWriteFrame(addr, layout.writeBlockSize, payload));
  await readBtechWriteAck(pipe, layout.writeAckTimeoutMs, addr, onStray);
}

export class BtechCloneProtocol implements CloneImageRadio {
  private pipe: BytePipe | null = null;
  private readonly trace = new FrameTrace();
  /** Named when the radio doesn't answer; empty unless the caller offers such a radio type. */
  private otherFirmware: readonly string[] = [];
  private identFresh = false;
  /** A clone session ended (the read's final 0x06, or the upload's last block) and the radio may still be restarting. */
  private sessionEnded = false;
  private sessionEndedAt = 0;
  private lastIdent: Uint8Array | null = null;
  private priorImage: MemoryMap | null = null;
  private uploadStaging: WriteVerifyStagingSnapshot | undefined;
  private neverWritten: { start: number; bytes: Uint8Array } | undefined;

  constructor(readonly layout: BtechLayout) {}

  async connect(
    pipe: BytePipe,
    opts?: {
      signal?: AbortSignal;
      settleScale?: number;
      handshake?: 'read' | 'none';
      otherFirmware?: readonly string[];
    },
  ): Promise<IdentResult> {
    this.otherFirmware = opts?.otherFirmware ?? [];
    this.pipe = new TracingPipe(pipe, this.trace);
    if (opts?.handshake !== 'none') {
      await this.ident(opts?.signal, 'read');
      this.identFresh = true;
    }
    return {
      raw: this.lastIdent ?? new Uint8Array(0),
      modelHints: [this.layout.radioModelId],
    };
  }

  /** A stage note: kept in the trace for `debugText` and logged to the console so the owner can follow the run. */
  private note(text: string, level: 'info' | 'debug' = 'info'): void {
    this.trace.push('NOTE', text);
    console[level](`[btech-clone] ${text}`);
  }

  private requirePipe(): BytePipe {
    if (!this.pipe) throw new RadioProtocolError('Radio is not connected.');
    return this.pipe;
  }

  /**
   * Send nothing while the radio restarts (a magic mid-boot restarts it again), and discard what it prints. Counted
   * from `from`: at least `restartMinWaitMs` however the line looks, then until the line has been quiet for
   * `restartQuietMs`, or `restartWaitMs` runs out (then the ident tries decide).
   */
  private async waitOutRestart(
    from: number,
    signal?: AbortSignal,
    onProgress?: ProgressFn,
  ): Promise<void> {
    const { layout } = this;
    const pipe = this.requirePipe();
    let lastByteAt = 0;
    let discarded = 0;
    let firstBytes: Uint8Array | undefined;
    let lastReport = 0;
    this.note(
      `restart wait start (send nothing for at least ${layout.restartMinWaitMs} ms, then quiet ${layout.restartQuietMs} ms, cap ${layout.restartWaitMs} ms)`,
    );
    for (;;) {
      throwIfAborted(signal);
      const now = Date.now();
      const elapsed = now - from;
      if (elapsed >= layout.restartWaitMs) break;
      const bytes = pipe.drain ? await pipe.drain() : new Uint8Array(0);
      if (bytes.length > 0) {
        discarded += bytes.length;
        lastByteAt = Date.now();
        if (!firstBytes) {
          firstBytes = bytes.slice();
          this.note(`startup bytes after ${Date.now() - from} ms: ${hexBytes(firstBytes, 16)}`);
        }
      } else if (
        elapsed >= layout.restartMinWaitMs &&
        (lastByteAt === 0 || Date.now() - lastByteAt >= layout.restartQuietMs)
      )
        break;
      if (onProgress && now - lastReport >= RESTART_REPORT_MS) {
        lastReport = now;
        reportProgress(
          onProgress,
          {
            cur: Math.min(elapsed, layout.restartMinWaitMs),
            max: layout.restartMinWaitMs,
            msg: 'Waiting for the radio to restart…',
            waiting: true,
          },
          signal,
        );
      }
      await sleep(RESTART_POLL_MS, signal);
    }
    this.note(
      `restart wait ended after ${Date.now() - from} ms for the radio to restart (min ${layout.restartMinWaitMs}, quiet ${layout.restartQuietMs}); ${discarded} bytes discarded` +
        (firstBytes ? `; first: ${hexBytes(firstBytes, 16)}` : ''),
    );
  }

  private async identOnce(signal: AbortSignal | undefined, purpose: 'read' | 'write') {
    const { layout } = this;
    const pipe = this.requirePipe();
    throwIfAborted(signal);
    if (pipe.drain) await pipe.drain();
    else await pipe.flush?.();
    await sendBtechMagic(pipe, layout.magic);
    const reply = await pipe
      .readExact(layout.identLength, layout.identTimeoutMs)
      .catch((err: unknown) => {
        if (err instanceof RadioTimeoutError && this.otherFirmware.length > 0) {
          err.message = `The radio didn’t answer. It may be switched off, the cable may be out, or it may not be running its stock firmware. If it runs the ${this.otherFirmware.join(' or ')} firmware, choose that radio type instead.`;
        }
        throw err;
      });
    this.note(`ident reply: ${hexBytes(reply, 16)}`, 'debug');
    if (isBannerStart(reply[0])) throw restartedError(layout, reply, this.trace);
    const ok = reply[0] === ACK && layout.fingerprints.some((fp) => hasSequence(reply, fp));
    if (!ok) {
      const err = adviseRadioError(
        new RadioWrongIdentError(
          `This radio doesn't answer as a ${layout.protocolLabel}. ${
            purpose === 'read' ? 'Nothing was changed on the radio.' : 'Nothing was written.'
          }`,
        ),
        { retry: 'reconnect', sent: 'nothing-sent' },
      );
      err.debugText = `Ident reply: ${hexBytes(reply, layout.identLength)}\n${this.trace.format()}`;
      throw err;
    }
    await sleep(layout.settleAfterIdentMs, signal);
    this.lastIdent = reply.slice();
  }

  /**
   * Enter clone mode. After an ended session the radio restarts first: wait it out (sending nothing), then try up to
   * `identAttempts` times. A timeout or startup text is a fresh restart (the magic itself may have restarted the
   * radio), so the whole wait runs again before the next try; a wrong answer is final.
   */
  private async ident(
    signal: AbortSignal | undefined,
    purpose: 'read' | 'write',
    onProgress?: ProgressFn,
  ): Promise<void> {
    const { layout } = this;
    if (!this.sessionEnded) {
      await this.identOnce(signal, purpose);
      return;
    }
    let from = this.sessionEndedAt;
    for (let attempt = 1; ; attempt++) {
      await this.waitOutRestart(from, signal, onProgress);
      const tryStarted = Date.now();
      try {
        await this.identOnce(signal, purpose);
        this.sessionEnded = false;
        this.note(
          `ident try ${attempt}/${layout.identAttempts} ok after ${Date.now() - tryStarted} ms`,
        );
        return;
      } catch (err) {
        const retryable =
          err instanceof RadioTimeoutError || err instanceof BtechRadioRestartedError;
        this.note(
          `ident try ${attempt}/${layout.identAttempts} failed after ${Date.now() - tryStarted} ms: ${(err as Error).message}`,
        );
        if (!retryable || attempt >= layout.identAttempts) throw err;
        from = Date.now();
      }
    }
  }

  async download(opts: {
    onProgress?: ProgressFn;
    signal?: AbortSignal;
    progressStage?: string;
  }): Promise<MemoryMap> {
    const { layout } = this;
    const pipe = this.requirePipe();
    const { signal } = opts;
    if (!this.identFresh) await this.ident(signal, 'read', opts.onProgress);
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
        if (isBannerStart(reply[0])) throw restartedError(layout, reply, this.trace);
        image.set(addr, parseBtechReadReply(reply, addr, layout.readBlockSize));
        console.debug(`[btech-clone] read block ${i + 1}/${blocks} at 0x${addr.toString(16)}`);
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
      this.sessionEnded = true;
      this.sessionEndedAt = Date.now();
    } catch (err) {
      if (err instanceof RadioIoError && err.debugText === undefined) {
        err.debugText = this.trace.format();
      }
      throw err;
    }
    this.priorImage = memoryMapFromBytes(image.bytes);
    return image;
  }

  async upload(
    image: MemoryMap,
    opts: { onProgress?: ProgressFn; signal?: AbortSignal } = {},
  ): Promise<void> {
    const { layout } = this;
    const { signal } = opts;
    if (image.size < layout.uploadEnd) {
      throw new RangeError(
        `KT-WP12 Write needs at least ${layout.uploadEnd} bytes, got ${image.size}.`,
      );
    }
    const addrs: number[] = [];
    for (let a = 0; a < layout.uploadEnd; a += layout.writeBlockSize) addrs.push(a);
    assertBtechUploadPlan(layout, addrs);
    const pipe = this.requirePipe();
    const max = addrs.length;
    reportProgress(
      opts.onProgress,
      { cur: 0, max, msg: 'Upload handshake', stage: 'Upload' },
      signal,
    );
    if (!this.identFresh) {
      try {
        await this.ident(signal, 'write', opts.onProgress);
      } catch (err) {
        if (
          err instanceof RadioAbortedError ||
          err instanceof RadioWrongIdentError ||
          err instanceof BtechRadioRestartedError
        )
          throw err;
        const handshake = adviseRadioError(
          new RadioIoError(
            'timeout',
            "The radio didn't answer the Write handshake. Turn the radio off and on, then Write again. Nothing was written.",
          ),
          { retry: 'reconnect', sent: 'nothing-sent' },
        );
        handshake.debugText = `${(err as Error).message}\n${this.trace.format()}`;
        throw handshake;
      }
    }
    this.identFresh = false;
    const chunks: { address: number; data: Uint8Array }[] = [];
    let started = false;
    try {
      for (let i = 0; i < max; i++) {
        throwIfAborted(signal);
        const address = addrs[i]!;
        const data = image.get(address, layout.writeBlockSize);
        started = true;
        await sendBtechWriteFrame(pipe, layout, address, data, (b) =>
          this.trace.push(
            'NOTE',
            `stray byte 0x${b.toString(16).padStart(2, '0')} before ACK at 0x${address.toString(16)}`,
          ),
        );
        chunks.push({ address, data });
        console.debug(`[btech-clone] wrote block ${i + 1}/${max} at 0x${address.toString(16)}`);
        reportProgress(
          opts.onProgress,
          {
            cur: i + 1,
            max,
            msg: `Writing 0x${address.toString(16).padStart(4, '0')}`,
            stage: 'Upload',
          },
          signal,
        );
      }
    } catch (err) {
      if (started && err instanceof Error) {
        adviseRadioError(err as RadioIoError, { retry: 'rewrite', sent: 'may-hold-part' });
      }
      if (err instanceof RadioIoError && err.debugText === undefined) {
        err.debugText = this.trace.format();
      }
      throw err;
    }
    // The radio restarts after an upload session too (bench): the next ident in this connection waits it out.
    this.sessionEnded = true;
    this.sessionEndedAt = Date.now();
    this.uploadStaging = captureWriteVerifyStaging(chunks);
    this.neverWritten = this.priorImage
      ? {
          start: layout.uploadEnd,
          bytes: this.priorImage.get(layout.uploadEnd, layout.imageSize - layout.uploadEnd),
        }
      : undefined;
  }

  /**
   * Pre-write read, fingerprint and band checks, then the build overlaid on what the radio holds. Channels outside
   * the radio's own band limits are left empty (their slots are not listed) and reported as a finding.
   */
  async prepareWriteImage(
    prepared: { channels: readonly RadioChannelDto[]; organisation: RadioWriteOrganisation },
    opts: { onProgress?: ProgressFn; signal?: AbortSignal },
  ): Promise<{ image: MemoryMap; findings: ExportWarning[] }> {
    const { layout } = this;
    const image = await this.download({ ...opts, progressStage: 'Pre-write read' });
    const fp = image.get(layout.fingerprintOffset, layout.fingerprints[0]!.length);
    if (
      !layout.fingerprints.some((f) => f.length === fp.length && f.every((b, i) => b === fp[i]))
    ) {
      throw adviseRadioError(
        new RadioWrongIdentError(
          "This radio's memory doesn't carry the KT-WP12 fingerprint (WP3094). Nothing was written.",
        ),
        { retry: 'none', sent: 'nothing-sent' },
      );
    }
    const findings: ExportWarning[] = [];
    const limits = readBtechBandLimits(layout, image);
    const { vhf, uhf } = layout.defaultBandsMhz;
    if (!limits.fromRadio) {
      pushGeneralInfoWarning(
        findings,
        `Studio couldn't read this radio's band limits, so it used ${vhf.min}–${vhf.max} and ${uhf.min}–${uhf.max} MHz.`,
        'Frequency and band limits',
      );
    }
    const { inBand, outOfBand } = splitChannelsByBand(limits, prepared.channels);
    if (outOfBand.length > 0) {
      const list = outOfBand
        .map((c) => `slot ${c.slotIndex} ${c.wireName} ${(c.rxHz / 1e6).toFixed(4)} MHz`)
        .join(', ');
      pushGeneralWarning(
        findings,
        `${outOfBand.length} ${outOfBand.length === 1 ? 'channel is' : 'channels are'} outside the band limits this radio reports (VHF ${limits.vhf.low}–${limits.vhf.high} MHz, UHF ${limits.uhf.low}–${limits.uhf.high} MHz) and were left empty: ${list}.`,
        'Frequency and band limits',
      );
    }
    const encoded = memoryMapFromBytes(image.bytes);
    encodeBtechChannelsIntoImage(layout, encoded, inBand);
    return { image: encoded, findings };
  }

  /** Restore: the backup's clone region through the same upload (fence, ident check and restart wait included). */
  async restoreFromBackup(
    archive: { manifest: RadioBackupManifestV1; image: MemoryMap },
    opts: { regionIds: readonly string[]; onProgress?: ProgressFn; signal?: AbortSignal },
  ): Promise<void> {
    const intended = intendedBtechRestoreImage(this.layout, archive, opts.regionIds);
    await this.upload(intended, {
      signal: opts.signal,
      onProgress: (p) => {
        if (p.waiting) return reportProgress(opts.onProgress, p, opts.signal);
        const msg =
          p.msg === 'Upload handshake'
            ? 'Restore handshake'
            : p.msg.startsWith('Writing ')
              ? `Restoring ${p.msg.slice('Writing '.length)}`
              : p.msg;
        reportProgress(opts.onProgress, { ...p, msg, stage: 'Restore' }, opts.signal);
      },
    });
  }

  /** The bytes the last upload sent, once. */
  takeUploadStagingSnapshot(): WriteVerifyStagingSnapshot | undefined {
    const out = this.uploadStaging;
    this.uploadStaging = undefined;
    return out;
  }

  /** The pre-write bytes of the span Write never touches, once. */
  takeNeverWrittenSnapshot(): { start: number; bytes: Uint8Array } | undefined {
    const out = this.neverWritten;
    this.neverWritten = undefined;
    return out;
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
    this.sessionEnded = false;
    this.lastIdent = null;
    this.priorImage = null;
  }
}

export function createBtechCloneProtocol(layout: BtechLayout): BtechCloneProtocol {
  return new BtechCloneProtocol(layout);
}
