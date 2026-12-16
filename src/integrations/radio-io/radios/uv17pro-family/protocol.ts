/**
 * UV-17Pro family CloneImageRadio — PROGRAM+R/W handshake, multi-region download/upload.
 */

import type { RadioBackupManifestV1 } from '../../backup/types.ts';
import type { BytePipe, CloneImageRadio, IdentResult, MemoryMap, ProgressFn } from '../../types.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import {
  expectAck,
  waitForAckOrNak,
  makeProgramRwReadFrame,
  makeProgramRwWriteFrame,
  parseProgramRwReadReply,
  sendIdent,
} from '../../kit/codecs/programRw.ts';
import { createMemoryMap, memoryMapFromBytes } from '../../kit/memoryMap.ts';
import {
  adviseRadioError,
  RadioClosedError,
  RadioLinkAuthError,
  RadioProtocolError,
  RadioTimeoutError,
  RadioWrongIdentError,
} from '../../kit/errors.ts';
import { reportProgress, throwIfAborted } from '../../kit/progress.ts';
import type { WriteVerifyStagingSnapshot } from '../../writeVerify.ts';
import { captureWriteVerifyStaging } from '../../writeVerifyCompare.ts';
import type { Uv17ProLayout, Uv17ProWriteContext } from './layout.ts';
import { uv17ProBackupMemSpans } from './backupRestoreRoles.ts';
import { uv17ProCrypt } from './crypt.ts';
import { intendedUv17ProRestoreImage, listUv17ProRestoreWriteFrames } from './restoreFromBackup.ts';
import {
  listWriteFrames,
  packedOffsetForRadioAddr,
  stagingChunksForFrame,
  uv17ProCloneSpans,
  writeAckTimeoutFor,
  writeFrameBytesFor,
  writeFramePayload,
  type Uv17ProWriteFrame,
} from './writeFrames.ts';
import {
  decodeChannelsFromImage,
  encodeChannelsIntoImage,
  readFirmwareFromImage,
} from './channelCodec.ts';

export { packedOffsetForRadioAddr };

type HandshakeMode = 'read' | 'upload';

/** Frames a modified-firmware target writes after the clone blocks, under their own progress stage. */
export interface Uv17ProExtraUploadFrames {
  /** Progress stage label; the descriptor's plan names it too. */
  stage: string;
  /** In write order. Each is one frame of the upload's frame size at a radio address outside the clone. */
  frames: readonly { address: number; bytes: Uint8Array }[];
  /**
   * Write only. When set, a NAK to the first of these frames may be a refusal by firmware that lacks the area rather
   * than a failure. Studio then re-sends the last clone frame the radio acknowledged, byte for byte: a radio that
   * only refused the area takes it again (nothing changes), while one whose flash failed (a latched failure, as
   * Open-UV5R-Mini's `s_failed`) NAKs it. Taken: nothing more of these frames is sent, the upload returns as done,
   * and {@link Uv17ProProtocol.uploadNotices} gives `notice`. Refused or no answer: the upload fails as a partial
   * write. A NAK to any other frame stays an error.
   */
  firstFrameRefusal?: { notice: string };
}

export interface Uv17ProConnectOptions {
  signal?: AbortSignal;
  settleScale?: number;
  handshake?: 'read' | 'none';
}

type HandshakeOpts = Uv17ProConnectOptions;

/** A frame of a Write or Restore plan with its plain payload, built before the handshake. */
interface PlannedWriteFrame extends Uv17ProWriteFrame {
  readonly payload: Uint8Array;
}

function scaledMs(baseMs: number, scale: number): number {
  if (scale <= 0) return 0;
  return Math.round(baseMs * scale);
}

async function delay(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  if (ms <= 0) return;
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(t);
      reject(signal?.reason ?? new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  throwIfAborted(signal);
}

async function flushPipe(pipe: BytePipe): Promise<void> {
  if (pipe.flush) {
    await pipe.flush();
  }
}

function listRadioBlockAddresses(layout: Uv17ProLayout): number[] {
  const addrs: number[] = [];
  for (let i = 0; i < layout.memStarts.length; i++) {
    const start = layout.memStarts[i]!;
    const size = layout.memSizes[i]!;
    for (let off = 0; off < size; off += layout.blockSize) {
      addrs.push(start + off);
    }
  }
  return addrs;
}

async function waitForReadResponse(
  pipe: BytePipe,
  readResponseLen: number,
  timeoutMs: number,
): Promise<Uint8Array> {
  const deadline = Date.now() + timeoutMs;
  const pending: number[] = [];
  while (Date.now() < deadline) {
    while (pending.length > 0 && pending[0] !== 0x52) {
      pending.shift();
    }
    if (pending.length >= readResponseLen) {
      return new Uint8Array(pending.splice(0, readResponseLen));
    }
    const remaining = Math.max(1, deadline - Date.now());
    const byte = await pipe.readExact(1, remaining);
    pending.push(byte[0]!);
  }
  throw new RadioTimeoutError(
    `Timeout waiting for read response (${readResponseLen} bytes). Have ${pending.length} bytes.`,
  );
}

const MODEL_MAGIC = 0x4d;

async function runMagics(
  layout: Uv17ProLayout,
  pipe: BytePipe,
  mode: HandshakeMode,
  signal?: AbortSignal,
): Promise<void> {
  const magics = mode === 'read' ? layout.magics.read : layout.magics.upload;
  for (const { send, responseLen } of magics) {
    throwIfAborted(signal);
    await flushPipe(pipe);
    await pipe.write(send);
    const reply = await pipe.readExact(responseLen, layout.ioTimeoutMs);
    if (send.length === 1 && send[0] === MODEL_MAGIC) {
      assertModelReply(layout, reply);
    }
  }
}

/** The `M` magic's reply names the model. Refuse a mismatch before any write frame. */
function assertModelReply(layout: Uv17ProLayout, reply: Uint8Array): void {
  const prefix = layout.modelReplyPrefix;
  if (!prefix) return;
  if (prefix.length > reply.length || !prefix.every((b, i) => reply[i] === b)) {
    throw new RadioWrongIdentError(
      `This radio doesn't answer as a ${layout.protocolLabel}. Nothing was written.`,
    );
  }
}

async function handshake(
  layout: Uv17ProLayout,
  pipe: BytePipe,
  mode: HandshakeMode,
  opts?: HandshakeOpts,
): Promise<void> {
  const signal = opts?.signal;
  const skipPortSettle = mode === 'upload';
  const scale = skipPortSettle ? 0 : (opts?.settleScale ?? 1);
  throwIfAborted(signal);
  if (!skipPortSettle) {
    await delay(scaledMs(layout.initDelayMs, scale), signal);
  }
  await flushPipe(pipe);
  if (!skipPortSettle) {
    await delay(scaledMs(layout.clearBufferDelayMs, scale), signal);
  }
  try {
    await sendIdent(pipe, layout.ident, layout.identTimeoutMs);
  } catch (err) {
    // A closed port is not a wrong ident: leave it unwrapped so the baud fallback does not reopen and send it again.
    if (err instanceof RadioClosedError || err instanceof RadioLinkAuthError) {
      throw err;
    }
    // The cause is kept so the app can tell "the radio never answered" from a real wrong ident.
    const wrong = new RadioWrongIdentError(
      err instanceof Error
        ? `${layout.protocolLabel} ident failed: ${err.message}`
        : `${layout.protocolLabel} ident failed`,
      { cause: err },
    );
    if (pipe.link?.kind === 'ble') wrong.linkHint = pipe.link.spec.identTimeoutHint;
    throw wrong;
  }
  await runMagics(layout, pipe, mode, signal);
}

export class Uv17ProProtocol implements CloneImageRadio {
  private pipe: BytePipe | null = null;
  private lastUploadStaging: WriteVerifyStagingSnapshot | undefined;
  /** Set once the first W of the current Write or Restore has been announced on the progress stream. */
  private firstWriteAnnounced = false;
  /** Live packed image from the most recent {@link download} in this session. */
  private priorImage: MemoryMap | null = null;
  /** True after ident + read magics this session. Upload then skips a second handshake. */
  private identComplete = false;
  /** `Date.now()` when the radio last completed an exchange (handshake, block reply, write ACK). */
  private lastExchangeAt: number | null = null;
  /** Notices of the last {@link upload}: what it left out and why. Unset before the first upload. */
  private lastUploadNotices?: string[];

  constructor(private readonly layout: Uv17ProLayout) {}

  /** Packed clone from the last in-session download — used as the Write encode base. */
  getPriorImage(): MemoryMap | null {
    return this.priorImage;
  }

  async connect(pipe: BytePipe, opts?: Uv17ProConnectOptions): Promise<IdentResult> {
    this.pipe = pipe;
    this.identComplete = false;
    if (opts?.handshake !== 'none') {
      await handshake(this.layout, pipe, 'read', opts);
      this.identComplete = true;
      this.markExchange();
    }
    return {
      raw: this.layout.ident.slice(),
      modelHints: [...this.layout.modelHints],
    };
  }

  async disconnect(): Promise<void> {
    this.pipe = null;
    this.identComplete = false;
    this.lastExchangeAt = null;
  }

  private markExchange(): void {
    this.lastExchangeAt = Date.now();
  }

  /**
   * True when the held session can carry `W` frames: the handshake ran and, on a layout with `sessionIdleMs`, the
   * radio answered recently enough that it has not ended the session on its idle timeout.
   */
  private sessionLive(): boolean {
    if (!this.identComplete) return false;
    const idleMs = this.layout.sessionIdleMs;
    if (idleMs === undefined) return true;
    return this.lastExchangeAt !== null && Date.now() - this.lastExchangeAt <= idleMs;
  }

  /**
   * Before the first `W` of a Write or Restore: reuse a live session, or run ident plus upload magics (with the
   * model check). A session that has gone idle is first left to end, since a radio still in it ignores the ident.
   */
  private async ensureWriteSession(pipe: BytePipe, signal?: AbortSignal): Promise<void> {
    if (this.sessionLive()) return;
    if (this.identComplete && this.lastExchangeAt !== null) {
      const endedAfter = this.layout.sessionEndedAfterMs ?? this.layout.sessionIdleMs ?? 0;
      await delay(this.lastExchangeAt + endedAfter - Date.now(), signal);
    }
    this.identComplete = false;
    await handshake(this.layout, pipe, 'upload', { signal });
    this.identComplete = true;
    this.markExchange();
  }

  private requirePipe(): BytePipe {
    if (!this.pipe) {
      throw new RadioProtocolError(
        `${this.layout.protocolLabel} not connected — call connect() first`,
      );
    }
    return this.pipe;
  }

  private async readBlock(pipe: BytePipe, radioAddr: number): Promise<Uint8Array> {
    const frame = makeProgramRwReadFrame(radioAddr, this.layout.blockSize);
    await pipe.write(frame);
    const readResponseLen = 4 + this.layout.blockSize;
    const raw = await waitForReadResponse(pipe, readResponseLen, this.layout.ioTimeoutMs);
    const encrypted = parseProgramRwReadReply(raw, this.layout.blockSize);
    const echoed = (raw[1]! << 8) | raw[2]!;
    if (echoed !== radioAddr) {
      throw new RadioProtocolError(
        `${this.layout.protocolLabel} read reply echoed address 0x${echoed.toString(16)}, expected 0x${radioAddr.toString(16)}`,
      );
    }
    this.markExchange();
    return uv17ProCrypt(encrypted, this.layout.defaultEncrsym);
  }

  /** Write profile; `stock` until a modified-firmware target sets it. */
  private writeProfile: Uv17ProWriteContext['profile'] = 'stock';

  /** For a subclass whose radio has a modified-firmware target (the UV-5R Mini MM9PDY). */
  protected setWriteProfile(profile: Uv17ProWriteContext['profile']): void {
    this.writeProfile = profile;
  }

  getWriteProfile(): Uv17ProWriteContext['profile'] {
    return this.writeProfile;
  }

  /**
   * Frames to write after the clone blocks, or `null`. Called once per upload before the first frame with the
   * upload's frame size (the link's), so an encode error refuses the Write before the radio sees anything. Each
   * frame must be `frameBytes` long. Restore never calls it.
   */
  protected extraUploadFrames(frameBytes: number): Uv17ProExtraUploadFrames | null {
    void frameBytes;
    return null;
  }

  /**
   * Restore frames outside the clone (the UV-5R Mini MM9PDY zone table), or `null`. Called once per Restore before
   * the first frame with the region ids the caller selected and the Restore's frame size; it names the ids it
   * consumes, and may throw to refuse the Restore. Each frame must be `frameBytes` long. Written after the clone
   * blocks, in the order given, under the same interlock.
   */
  protected restoreExtraFrames(
    archive: { manifest: RadioBackupManifestV1; image: MemoryMap },
    regionIds: readonly string[],
    frameBytes: number,
  ): (Uv17ProExtraUploadFrames & { regionIds: readonly string[] }) | null {
    void archive;
    void regionIds;
    void frameBytes;
    return null;
  }

  /**
   * The packed clone a Write or Restore actually sends, from the caller's image (Write) or the Restore's intended
   * image. Called once per plan before payloads and the plan check, so staging and Check write follow the result.
   * Only frames already in the plan are sent: changing bytes outside them sends nothing. Never mutate `image`:
   * return a copy when changing a byte. The default returns `image`.
   */
  protected adjustWriteImage(
    image: MemoryMap,
    pipe: BytePipe,
    operation: Uv17ProWriteContext['operation'],
  ): MemoryMap {
    void pipe;
    void operation;
    return image;
  }

  /** Read arbitrary 64-byte blocks by radio address (write verify of frames outside the clone). */
  async readBlocks(
    addresses: readonly number[],
    opts: { signal?: AbortSignal } = {},
  ): Promise<Map<number, Uint8Array>> {
    const pipe = this.requirePipe();
    const out = new Map<number, Uint8Array>();
    for (const addr of addresses) {
      throwIfAborted(opts.signal);
      out.set(addr, await this.readBlock(pipe, addr));
    }
    return out;
  }

  /**
   * Refuse the whole plan before any frame (handshake included) when the layout has an interlock. Every payload is
   * known by now, so the per-frame byte rules refuse before the first byte too.
   */
  private assertPlanAllowed(
    frames: readonly PlannedWriteFrame[],
    operation: Uv17ProWriteContext['operation'],
    frameBytes: number,
  ): void {
    const guard = this.layout.assertWriteAllowed;
    if (!guard) return;
    const pipe = this.requirePipe();
    const link = pipe.link?.kind ?? 'serial';
    const linkSpecId = pipe.link?.kind === 'ble' ? pipe.link.spec.id : undefined;
    for (const { address, payload } of frames) {
      guard(address, payload.length, {
        profile: this.writeProfile,
        operation,
        frameBytes,
        link,
        linkSpecId,
        payload,
      });
    }
  }

  /** Clone frames at `frameBytes` with their payloads from `image` (a packed clone). */
  private planFrames(
    frames: readonly Uv17ProWriteFrame[],
    image: MemoryMap,
    frameBytes: number,
  ): PlannedWriteFrame[] {
    return frames.map((f) => ({
      ...f,
      payload: writeFramePayload(this.layout, image, f, frameBytes),
    }));
  }

  /** Extra frames as planned frames; each must be one whole `frameBytes` frame. */
  private planExtraFrames(
    frames: readonly { address: number; bytes: Uint8Array }[],
    frameBytes: number,
  ): PlannedWriteFrame[] {
    return frames.map(({ address, bytes }) => {
      if (bytes.length !== frameBytes) {
        throw new RangeError(`Block must be ${frameBytes} bytes`);
      }
      return { address, inSpanBytes: frameBytes, payload: bytes };
    });
  }

  /** Send one `W` and wait for its ACK. With `nakAllowed`, a NAK resolves `false` instead of failing. */
  private async writeBlock(
    pipe: BytePipe,
    radioAddr: number,
    payload: Uint8Array,
    operation: Uv17ProWriteContext['operation'],
    frameBytes: number,
    nakAllowed = false,
  ): Promise<boolean> {
    this.layout.assertWriteAllowed?.(radioAddr, payload.length, {
      profile: this.writeProfile,
      operation,
      frameBytes,
      link: pipe.link?.kind ?? 'serial',
      linkSpecId: pipe.link?.kind === 'ble' ? pipe.link.spec.id : undefined,
      payload,
    });
    if (payload.length !== frameBytes) {
      throw new RangeError(`Block must be ${frameBytes} bytes`);
    }
    await flushPipe(pipe);
    const encrypted = uv17ProCrypt(payload, this.layout.defaultEncrsym);
    const frame = makeProgramRwWriteFrame(radioAddr, frameBytes, encrypted);
    await pipe.write(frame);
    if (nakAllowed) {
      const reply = await waitForAckOrNak(pipe, writeAckTimeoutFor(this.layout, pipe));
      this.markExchange();
      return reply === 'ack';
    }
    await expectAck(pipe, writeAckTimeoutFor(this.layout, pipe));
    this.markExchange();
    return true;
  }

  /**
   * Send planned frames in order under one progress stage, staging each frame's in-span bytes. With
   * `firstMayBeRefused`, a NAK to the first frame stops the run (nothing staged) and `refused` is true.
   */
  private async sendFrames(
    pipe: BytePipe,
    frames: readonly PlannedWriteFrame[],
    staging: { address: number; data: Uint8Array }[],
    run: {
      operation: Uv17ProWriteContext['operation'];
      frameBytes: number;
      stage: string;
      verb: string;
      done: number;
      max: number;
      onProgress?: ProgressFn;
      signal?: AbortSignal;
      firstMayBeRefused?: boolean;
    },
  ): Promise<{ done: number; refused: boolean }> {
    let done = run.done;
    for (const [i, frame] of frames.entries()) {
      throwIfAborted(run.signal);
      if (!this.firstWriteAnnounced) {
        // The stepper counts "data sent" from this event: the next thing out is the first W.
        this.firstWriteAnnounced = true;
        reportProgress(
          run.onProgress,
          {
            cur: done,
            max: run.max,
            msg: `${run.verb} 0x${frame.address.toString(16)}`,
            stage: run.stage,
            dataSent: true,
          },
          run.signal,
        );
      }
      const acked = await this.writeBlock(
        pipe,
        frame.address,
        frame.payload,
        run.operation,
        run.frameBytes,
        i === 0 && run.firstMayBeRefused === true,
      );
      if (!acked) return { done, refused: true };
      staging.push(...stagingChunksForFrame(frame, frame.payload, this.layout.blockSize));
      done += 1;
      reportProgress(
        run.onProgress,
        {
          cur: done,
          max: run.max,
          msg: `${run.verb} 0x${frame.address.toString(16)}`,
          stage: run.stage,
        },
        run.signal,
      );
    }
    return { done, refused: false };
  }

  async download(
    opts: { onProgress?: ProgressFn; signal?: AbortSignal; progressStage?: string } = {},
  ): Promise<MemoryMap> {
    const pipe = this.requirePipe();
    const addrs = listRadioBlockAddresses(this.layout);
    const image = createMemoryMap(this.layout.memTotal);
    let done = 0;
    const max = this.layout.cloneBlockCount;
    const stage = opts.progressStage;
    for (const addr of addrs) {
      throwIfAborted(opts.signal);
      const block = await this.readBlock(pipe, addr);
      const packed = packedOffsetForRadioAddr(this.layout, addr);
      image.set(packed, block);
      done += 1;
      reportProgress(
        opts.onProgress,
        {
          cur: done,
          max,
          msg: `Reading 0x${addr.toString(16)}`,
          ...(stage ? { stage } : {}),
        },
        opts.signal,
      );
    }
    this.priorImage = memoryMapFromBytes(image.bytes);
    return image;
  }

  async upload(
    image: MemoryMap,
    opts: { onProgress?: ProgressFn; signal?: AbortSignal },
  ): Promise<void> {
    if (image.size < this.layout.memTotal) {
      throw new RangeError(`Upload image must be at least 0x${this.layout.memTotal.toString(16)}`);
    }
    const pipe = this.requirePipe();
    const frameBytes = writeFrameBytesFor(this.layout, pipe);
    const frames = this.planFrames(
      listWriteFrames(frameBytes, uv17ProCloneSpans(this.layout)),
      this.adjustWriteImage(image, pipe, 'write'),
      frameBytes,
    );
    const extra = this.extraUploadFrames(frameBytes);
    const extraFrames = this.planExtraFrames(extra?.frames ?? [], frameBytes);
    this.assertPlanAllowed([...frames, ...extraFrames], 'write', frameBytes);
    reportProgress(
      opts.onProgress,
      { cur: 0, max: frames.length, msg: 'Upload handshake', stage: 'Upload', dataSent: false },
      opts.signal,
    );
    this.firstWriteAnnounced = false;
    const notices: string[] = [];
    this.lastUploadNotices = notices;
    await this.ensureWriteSession(pipe, opts.signal);
    const stagingChunks: { address: number; data: Uint8Array }[] = [];
    const common = { operation: 'write' as const, frameBytes, verb: 'Writing', ...opts };
    await this.sendFrames(pipe, frames, stagingChunks, {
      ...common,
      stage: 'Upload',
      done: 0,
      max: frames.length,
    });
    if (extra && extraFrames.length > 0) {
      reportProgress(
        opts.onProgress,
        { cur: 0, max: extraFrames.length, msg: extra.stage, stage: extra.stage },
        opts.signal,
      );
      const sent = await this.sendFrames(pipe, extraFrames, stagingChunks, {
        ...common,
        stage: extra.stage,
        done: 0,
        max: extraFrames.length,
        firstMayBeRefused: extra.firstFrameRefusal !== undefined,
      });
      if (sent.refused && extra.firstFrameRefusal) {
        await this.confirmAreaRefusal(pipe, frames, frameBytes, extra.stage);
        notices.push(extra.firstFrameRefusal.notice);
      }
    }
    this.lastUploadStaging = captureWriteVerifyStaging(stagingChunks);
  }

  /**
   * After a NAK on the first extra frame: re-send the last acknowledged clone frame unchanged. ACK means the radio
   * only refused the area; anything else means its flash may have failed, so the Write fails as partial.
   */
  private async confirmAreaRefusal(
    pipe: BytePipe,
    cloneFrames: readonly PlannedWriteFrame[],
    frameBytes: number,
    stage: string,
  ): Promise<void> {
    const last = cloneFrames[cloneFrames.length - 1];
    let taken = false;
    if (last) {
      try {
        taken = await this.writeBlock(pipe, last.address, last.payload, 'write', frameBytes, true);
      } catch {
        taken = false;
      }
    }
    if (!taken) {
      throw adviseRadioError(
        new RadioProtocolError(
          `The radio refused the ${stage.toLowerCase()} and then a block it had already taken, so it may have failed to save part of this write. The radio may hold part of the new codeplug: write again, or restore your backup.`,
        ),
        { retry: 'rewrite', sent: 'may-hold-part' },
      );
    }
  }

  /** What the last {@link upload} left out and why (empty when it sent every frame). */
  uploadNotices(): readonly string[] {
    return [...(this.lastUploadNotices ?? [])];
  }

  /**
   * Replay selected restorable MEM bins as a packed clone upload, then any {@link restoreExtraFrames}.
   * Does not merge channels, assemble, or seed from a project bag.
   */
  async restoreFromBackup(
    archive: { manifest: RadioBackupManifestV1; image: MemoryMap },
    opts: { regionIds: readonly string[]; onProgress?: ProgressFn; signal?: AbortSignal },
  ): Promise<void> {
    const pipe = this.requirePipe();
    const frameBytes = writeFrameBytesFor(this.layout, pipe);
    const memIds = new Set(uv17ProBackupMemSpans(this.layout).map((s) => s.id));
    const extra = this.restoreExtraFrames(archive, opts.regionIds, frameBytes);
    const extraIds = new Set(extra?.regionIds ?? []);
    if (this.layout.assertWriteAllowed) {
      const unknown = opts.regionIds.filter((id) => !memIds.has(id) && !extraIds.has(id));
      if (unknown.length > 0) {
        throw new RadioProtocolError(
          `${this.layout.protocolLabel} restore names regions outside the write set: ${unknown.join(', ')}`,
        );
      }
    }
    const extraFrames = this.planExtraFrames(extra?.frames ?? [], frameBytes);
    const cloneIds = opts.regionIds.filter((id) => memIds.has(id));
    // A Restore of only the extra frames writes no clone block; otherwise the clone rules apply as before.
    const cloneOnlyExtra = cloneIds.length === 0 && extraFrames.length > 0;
    const frames = cloneOnlyExtra
      ? []
      : this.planFrames(
          listUv17ProRestoreWriteFrames(this.layout, archive, cloneIds, frameBytes),
          this.adjustWriteImage(
            intendedUv17ProRestoreImage(this.layout, archive, cloneIds),
            pipe,
            'restore',
          ),
          frameBytes,
        );
    const all = [...frames, ...extraFrames];
    this.assertPlanAllowed(all, 'restore', frameBytes);
    reportProgress(
      opts.onProgress,
      { cur: 0, max: all.length, msg: 'Restore handshake', stage: 'Restore', dataSent: false },
      opts.signal,
    );
    this.firstWriteAnnounced = false;
    await this.ensureWriteSession(pipe, opts.signal);
    const stagingChunks: { address: number; data: Uint8Array }[] = [];
    await this.sendFrames(pipe, all, stagingChunks, {
      operation: 'restore',
      frameBytes,
      stage: 'Restore',
      verb: 'Restoring',
      done: 0,
      max: all.length,
      onProgress: opts.onProgress,
      signal: opts.signal,
    });
    this.lastUploadStaging = captureWriteVerifyStaging(stagingChunks);
  }

  /** Staging chunks from the last successful {@link upload} — consumed once. */
  takeUploadStagingSnapshot(): WriteVerifyStagingSnapshot | undefined {
    const snap = this.lastUploadStaging;
    this.lastUploadStaging = undefined;
    return snap;
  }

  decodeChannels(image: MemoryMap): RadioChannelDto[] {
    return decodeChannelsFromImage(this.layout, image);
  }

  encodeChannels(image: MemoryMap, channels: readonly RadioChannelDto[]): MemoryMap {
    const next = memoryMapFromBytes(image.bytes);
    encodeChannelsIntoImage(this.layout, next, channels);
    if (next.size < this.layout.channelSpan) {
      throw new RangeError('Image too small for channel encode');
    }
    return next;
  }

  readFirmware(image: MemoryMap): string | undefined {
    return readFirmwareFromImage(this.layout, image);
  }
}

export function createUv17ProProtocol(layout: Uv17ProLayout): CloneImageRadio {
  return new Uv17ProProtocol(layout);
}
