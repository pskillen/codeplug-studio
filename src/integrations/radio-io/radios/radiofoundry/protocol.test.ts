import { describe, expect, it } from 'vitest';
import {
  newAprsConfiguration,
  newChannel,
  newDigitalContact,
  newOwnDigitalId,
} from '@core/domain/factories.ts';
import {
  APRS_BASE,
  APRS_PATH1_OFFSET,
  APRS_RECORD_COUNT,
  APRS_RECORD_SIZE,
  CONTACT_BASE,
  CONTACT_RECORD_SIZE,
  RADIOFOUNDRY_IMAGE_SIZE,
  channelSlotAddress,
} from '@core/import-export/formats/radiofoundry/layout.ts';
import type { AssembledBuild } from '@core/services/assemble.ts';
import { crc32Ieee } from '../../kit/checksums.ts';
import {
  RadioInterlockError,
  RadioIoError,
  RadioProtocolError,
  RadioTimeoutError,
  RadioWrongIdentError,
} from '../../kit/errors.ts';
import { memoryMapFromBytes } from '../../kit/memoryMap.ts';
import { expectEventsFollowPlan, stageRecorder } from '../../plannedStagesTestKit.ts';
import type { BytePipe } from '../../types.ts';
import {
  BLOCK_SIZE,
  CODEPLUG_COMMAND,
  FMT_BLANK,
  FMT_LZ4,
  HANDSHAKE_ERROR,
  MODE_DIRECT,
  OP_BEGIN,
  OP_BLOCK,
  OP_COMMIT,
  OP_DATA,
  OP_END,
  OP_INFO,
  OP_READ,
  OP_SUMS,
  PHYSICAL_CODEPLUG_BASE,
  RADIOFOUNDRY_SUMS_PAUSE_MS,
  servedBlockAddresses,
} from './constants.ts';
import { decodeDebugFrame, encodeDebugFrame } from '../../kit/codecs/radioFoundryDebugLink.ts';
import { decodeBlock, encodeBlock } from './lz4.ts';
import { planRadioFoundryStages } from './plannedStages.ts';
import {
  DMR_ID_DATABASE_ADDRESS,
  DMR_ID_DATABASE_AREA1_RECORDS,
  DMR_ID_DATABASE_AREA2_ADDRESS,
  DMR_ID_DATABASE_IMAGE_END,
  DMR_ID_DATABASE_RECORD_BYTES,
  dmrIdDatabaseArea2Blocks,
  dmrIdDatabaseLayoutRecords,
} from './idDatabase.ts';
import {
  DM1701_RADIOFOUNDRY_CABLE_BOARD,
  DM32UV_RADIOFOUNDRY_CABLE_BOARD,
  RT84_RADIOFOUNDRY_CABLE_BOARD,
  MD9600_RADIOFOUNDRY_CABLE_BOARD,
  RT90_RADIOFOUNDRY_CABLE_BOARD,
  AT_D890UV_RADIOFOUNDRY_CABLE_BOARD,
  radioFoundryCableBoardForProfileId,
  type RadioFoundryCableBoard,
} from './board.ts';
import {
  DM1701_RADIOFOUNDRY_DESCRIPTOR,
  MD9600_RADIOFOUNDRY_DESCRIPTOR,
  RT84_RADIOFOUNDRY_DESCRIPTOR,
  RT90_RADIOFOUNDRY_DESCRIPTOR,
  AT_D890UV_RADIOFOUNDRY_DESCRIPTOR,
} from './descriptor.ts';
import { listDescriptorsForProfile } from '../../registry.ts';
import {
  assertImageBlock,
  assertPlannedWriteBlock,
  BLOCK_CHECKSUMS_STAGE,
  isRadioFoundryCableRadio,
  PRE_WRITE_STAGE,
  RadioFoundryCableProtocol,
  RF_STORAGE_NOT_READY,
} from './protocol.ts';
import type { RadioSession } from '../../types.ts';
import { RADIOFOUNDRY_STORAGE_COMMAND } from './storageInfo.ts';
import {
  RADIOFOUNDRY_CABLE_M17_CONTACTS_NOTE,
  radioFoundryWriteSourceFromAssembled,
  type RadioFoundryWriteSource,
} from './writeSource.ts';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';

const REPLY = CODEPLUG_COMMAND | 0x80;
const DM32UV_VERSION_TEXT =
  'proto=1\ngit=454a5b76\ngit_time=1795365604\nsource=official\nboard=DM-32UV\nfeatures=\n';

export class ScriptedPipe implements BytePipe {
  readonly writes: Uint8Array[] = [];
  readonly beginModes: number[] = [];
  readonly blockAddresses: number[] = [];
  private pending = new Uint8Array(0);
  private blocks = new Map<number, Uint8Array>();
  private open: {
    addr: number;
    format: number;
    length: number;
    crc: number;
    stream: number[];
  } | null = null;
  infoStatus = 0;
  /** INFO byte 1 (flags); bit 1 set = storage writable. */
  infoFlags = 0x02;
  beginRefusalReason: number | null = null;
  /** An op that gets no answer. */
  silentOp: number | null = null;
  blockRefusalReason: number | null = null;
  endRefusalReason: number | null = null;
  silent = false;
  /** null = no VERSION reply at all. */
  versionText: string | null = DM32UV_VERSION_TEXT;
  versionStatus = 0;
  versionCommand = 0x82;
  storageStatus = 0;
  storageRegion = 2;
  storageClaimPending = 0;

  constructor(fill: number) {
    for (const addr of servedBlockAddresses()) {
      const block = new Uint8Array(BLOCK_SIZE);
      block.fill(fill);
      this.blocks.set(addr, block);
    }
  }

  block(addr: number): Uint8Array {
    const found = this.blocks.get(addr);
    if (found) return found;
    if (addr >= DMR_ID_DATABASE_AREA2_ADDRESS && addr + BLOCK_SIZE <= DMR_ID_DATABASE_IMAGE_END) {
      const block = new Uint8Array(BLOCK_SIZE);
      block.fill(0xff);
      this.blocks.set(addr, block);
      return block;
    }
    throw new Error(`no block ${addr.toString(16)}`);
  }

  async write(data: Uint8Array): Promise<void> {
    const copy = data.slice();
    this.writes.push(copy);
    if (this.silent) return;
    const request = decodeDebugFrame(copy);
    if (request.command === 0x02) {
      if (this.versionText === null) return;
      const text = this.versionStatus === 0 ? new TextEncoder().encode(this.versionText) : [];
      const payload = Uint8Array.from([this.versionStatus, ...text]);
      this.enqueue(encodeDebugFrame(this.versionCommand, request.seq, payload));
      return;
    }
    if (request.command === RADIOFOUNDRY_STORAGE_COMMAND) {
      let body = new Uint8Array(0);
      if (this.storageStatus === 0) {
        body = new Uint8Array(26);
        body[0] = this.storageRegion;
        body[1] = this.storageClaimPending;
      }
      const payload = new Uint8Array(1 + body.length);
      payload[0] = this.storageStatus;
      if (body.length > 0) payload.set(body, 1);
      this.enqueue(encodeDebugFrame(RADIOFOUNDRY_STORAGE_COMMAND | 0x80, request.seq, payload));
      return;
    }
    expect(request.command).toBe(CODEPLUG_COMMAND);
    const op = request.payload[0]!;
    if (op === this.silentOp) return;
    const args = request.payload.subarray(1);
    let status = op === OP_INFO ? this.infoStatus : 0;
    let body: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    if (status === 0) {
      if (op === OP_INFO) body = infoBody(this.infoFlags);
      else if (op === OP_BEGIN && this.beginRefusalReason != null) status = 7;
      else if (op === OP_BLOCK && this.blockRefusalReason != null) status = 7;
      else if (op === OP_END && this.endRefusalReason != null) status = 7;
      else if (op === OP_SUMS) body = this.sums(args);
      else if (op === OP_READ) body = this.read(args);
      else if (op === OP_BEGIN) {
        this.beginModes.push(args[0]!);
        body = Uint8Array.of(0, 0);
      } else if (op === OP_BLOCK) this.blockOpen(args);
      else if (op === OP_DATA) body = this.data(args);
      else if (op === OP_END) status = this.end();
      else if (op === OP_COMMIT) body = new Uint8Array(0);
      else status = 2;
    }
    const refuseReason =
      status === 7
        ? op === OP_BEGIN
          ? this.beginRefusalReason
          : op === OP_BLOCK
            ? this.blockRefusalReason
            : op === OP_END
              ? this.endRefusalReason
              : 7
        : null;
    const payload = new Uint8Array(1 + (status === 0 ? body.length : status === 7 ? 1 : 0));
    payload[0] = status;
    if (status === 0) payload.set(body, 1);
    if (status === 7 && refuseReason != null) payload[1] = refuseReason;
    this.enqueue(encodeDebugFrame(REPLY, request.seq, payload));
  }

  async readExact(n: number): Promise<Uint8Array> {
    if (this.pending.length < n) throw new RadioTimeoutError();
    const out = this.pending.slice(0, n);
    this.pending = this.pending.slice(n);
    return out;
  }

  async close(): Promise<void> {}

  private enqueue(frame: Uint8Array): void {
    const next = new Uint8Array(this.pending.length + frame.length);
    next.set(this.pending, 0);
    next.set(frame, this.pending.length);
    this.pending = next;
  }

  private sums(args: Uint8Array): Uint8Array {
    const start = u32(args, 0);
    const count = args[4]!;
    this.blockAddresses.push(start);
    const body = new Uint8Array(7 + count * 4);
    writeU32(body, 0, start);
    body[4] = count;
    let mask = 0;
    for (let j = 0; j < count; j += 1) {
      const block = this.block(start + j * BLOCK_SIZE);
      if (isBlank(block)) mask |= 1 << j;
      writeU32(body, 7 + j * 4, crc32Ieee(block));
    }
    body[5] = mask & 0xff;
    body[6] = (mask >> 8) & 0xff;
    return body;
  }

  private read(args: Uint8Array): Uint8Array {
    const addr = u32(args, 0);
    const offset = args[4]! | (args[5]! << 8);
    this.blockAddresses.push(addr);
    const block = this.block(addr);
    const blank = isBlank(block);
    const stream = blank ? new Uint8Array(0) : encodeBlock(block);
    const chunk = stream.subarray(offset, Math.min(stream.length, offset + 1000));
    // 13 field bytes, one unused pad, then the LZ4 stream. A parser that
    // starts the stream at byte 13 fails the non-blank round-trip below.
    const body = new Uint8Array(14 + chunk.length);
    writeU32(body, 0, addr);
    body[4] = blank ? FMT_BLANK : FMT_LZ4;
    body[5] = stream.length & 0xff;
    body[6] = (stream.length >> 8) & 0xff;
    writeU32(body, 7, crc32Ieee(block));
    body[11] = offset & 0xff;
    body[12] = (offset >> 8) & 0xff;
    body.set(chunk, 14);
    return body;
  }

  private blockOpen(args: Uint8Array): void {
    const addr = u32(args, 0);
    this.blockAddresses.push(addr);
    this.open = {
      addr,
      format: args[4]!,
      length: args[5]! | (args[6]! << 8),
      crc: u32(args, 7),
      stream: [],
    };
  }

  private data(args: Uint8Array): Uint8Array {
    if (!this.open) throw new Error('DATA without BLOCK');
    const offset = args[0]! | (args[1]! << 8);
    if (offset !== this.open.stream.length) throw new Error('DATA gap');
    for (let i = 2; i < args.length; i += 1) this.open.stream.push(args[i]!);
    const received = this.open.stream.length;
    return Uint8Array.of(received & 0xff, (received >> 8) & 0xff);
  }

  private end(): number {
    if (!this.open) return 7;
    const { addr, format, length, crc, stream } = this.open;
    this.open = null;
    if (format === FMT_BLANK) {
      const blank = new Uint8Array(BLOCK_SIZE);
      blank.fill(0xff);
      if (crc32Ieee(blank) !== crc) return 7;
      this.blocks.set(addr, blank);
      return 0;
    }
    if (stream.length !== length) return 7;
    const data = decodeBlock(Uint8Array.from(stream), BLOCK_SIZE);
    if (crc32Ieee(data) !== crc) return 7;
    this.blocks.set(addr, data);
    return 0;
  }
}

function infoBody(flags = 0x02): Uint8Array {
  const body = new Uint8Array(26);
  body[0] = 1;
  body[1] = flags;
  body[2] = 0x00;
  body[3] = 0x10;
  body[4] = 16;
  body[5] = 61;
  body[6] = 1000 & 0xff;
  body[7] = (1000 >> 8) & 0xff;
  writeU32(body, 8, 0x10000);
  writeU32(body, 12, 0x20000);
  writeU32(body, 16, 0x800000);
  writeU32(body, 20, PHYSICAL_CODEPLUG_BASE);
  return body;
}

function writeU32(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function u32(source: Uint8Array, offset: number): number {
  return (
    (source[offset]! |
      (source[offset + 1]! << 8) |
      (source[offset + 2]! << 16) |
      (source[offset + 3]! << 24)) >>>
    0
  );
}

function isBlank(block: Uint8Array): boolean {
  for (let i = 0; i < block.length; i += 1) if (block[i] !== 0xff) return false;
  return true;
}

function requestOps(pipe: ScriptedPipe): number[] {
  return pipe.writes
    .map((frame) => decodeDebugFrame(frame))
    .filter((frame) => frame.command !== 0x02)
    .map((frame) => frame.payload[0]!);
}

function requestCommands(pipe: ScriptedPipe): number[] {
  return pipe.writes
    .map((frame) => decodeDebugFrame(frame).command)
    .filter((command) => command !== 0x02);
}

describe('DM-32 RadioFoundry fast codeplug', () => {
  it('does not offer 0x700000 as a block address', () => {
    for (const addr of servedBlockAddresses()) {
      expect(addr).toBeLessThan(PHYSICAL_CODEPLUG_BASE);
      expect(addr).not.toBe(PHYSICAL_CODEPLUG_BASE);
    }
    expect(crc32Ieee(Uint8Array.from({ length: BLOCK_SIZE }, () => 0xff))).toBe(0xf154670a);
  });

  it('stops when INFO does not answer', async () => {
    const silent = new ScriptedPipe(0xff);
    silent.silent = true;
    const missing = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await expect(missing.connect(silent)).rejects.toThrow(HANDSHAKE_ERROR);

    const refused = new ScriptedPipe(0xff);
    refused.infoStatus = 4;
    const unavailable = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await expect(unavailable.connect(refused)).rejects.toThrow(
      /did not answer the RadioFoundry codeplug protocol/,
    );
    expect(requestCommands(refused).every((command) => command === CODEPLUG_COMMAND)).toBe(true);
  });

  it('writes changed blocks, keeps unowned bytes, and commits without rebooting', async () => {
    const pipe = new ScriptedPipe(0x5a);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);

    const bytes = new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE);
    bytes.fill(0xff);
    const owned = new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE);
    bytes[0x00e0] = 0x54;
    owned[0x00e0] = 1;
    bytes[0x00e8] = 0xff;
    owned[0x00e8] = 1;
    const tail = 0xae000;
    bytes[tail + 0x10] = 0x11;
    owned[tail + 0x10] = 1;
    proto.armWriteSource({ bytes, owned, warnings: [] });

    const rec = stageRecorder();
    await proto.download({ progressStage: 'Pre-write read', onProgress: rec.onProgress });
    await proto.upload(memoryMapFromBytes(bytes), { onProgress: rec.onProgress });

    expect(pipe.beginModes).toEqual([MODE_DIRECT]);
    const blockOps = pipe.writes
      .map((frame) => decodeDebugFrame(frame))
      .filter((frame) => frame.payload[0] === OP_BLOCK);
    expect(blockOps).toHaveLength(2);
    expect(blockOps.map((frame) => u32(frame.payload, 1)).sort((a, b) => a - b)).toEqual([0, tail]);
    const written = pipe.block(0);
    expect(written[0]).toBe(0x5a);
    expect(written[0x00e0]).toBe(0x54);
    expect(written[0x00e8]).toBe(0xff);
    expect(pipe.block(0x1000)[0]).toBe(0x5a);
    const tailBlock = pipe.block(tail);
    expect(tailBlock[0x10]).toBe(0x11);
    expect(tailBlock[0xaee60 - tail]).toBe(0x5a);

    const ops = requestOps(pipe);
    expect(ops).toContain(OP_COMMIT);
    expect(ops.indexOf(OP_BEGIN)).toBeLessThan(ops.indexOf(OP_BLOCK));
    expect(ops.indexOf(OP_BLOCK)).toBeLessThan(ops.indexOf(OP_END));
    expect(ops.indexOf(OP_END)).toBeLessThan(ops.indexOf(OP_COMMIT));
    expect(requestCommands(pipe).every((command) => command === CODEPLUG_COMMAND)).toBe(true);
    for (const addr of pipe.blockAddresses) {
      expect(addr).not.toBe(PHYSICAL_CODEPLUG_BASE);
      expect(addr).toBeLessThan(PHYSICAL_CODEPLUG_BASE);
      expect(addr).toBeLessThan(RADIOFOUNDRY_IMAGE_SIZE);
    }
    expect(requestCommands(pipe)).not.toContain(0x0d);

    expectEventsFollowPlan(planRadioFoundryStages('write', {}), rec.events);
    expect(rec.stages).toEqual([
      BLOCK_CHECKSUMS_STAGE,
      PRE_WRITE_STAGE,
      'Codeplug blocks',
      'Commit',
    ]);
  });
});

function cableAssembled(contactName?: string): AssembledBuild {
  const digitalContacts = contactName
    ? [
        {
          entity: {
            ...newDigitalContact('p', contactName, 1001, 'dmr'),
            callsign: 'M7ABC',
          },
          wireName: contactName,
        },
      ]
    : [];
  return {
    buildId: 'b',
    formatId: 'radiofoundry',
    profileId: 'radiofoundry-dm32uv',
    buildName: 'DM-32',
    channels: [],
    zones: [],
    scanLists: [],
    talkGroups: [],
    digitalContacts,
    analogContacts: [],
    rxGroupLists: [],
    ownDigitalIds: [{ ...newOwnDigitalId('p', 'dmr', 'MM9PDY', 2_351_234), isDefault: true }],
  };
}

const RFKV_SECTOR_VECTOR = (() => {
  // Upstream kv.test.mjs valid sector (MIT, Copyright (c) 2026 The RadioFoundry Authors).
  const sector = new Uint8Array(0x1000).fill(0xff);
  sector.set(
    [0x52, 0x46, 0x4b, 0x56, 0x01, 0x10, 0x0d, 0x00, 0x9c, 0x60, 0xfa, 0x04, 0, 0, 0, 0],
    0,
  );
  sector.set([0x01, 0x00, 0x04, 0x00, 0x39, 0x30, 0x00, 0x00, 0x01, 0x70, 0x01, 0x00, 0xaa], 16);
  return sector;
})();

describe('DM-32 RadioFoundry settings area', () => {
  function blankSource(): { bytes: Uint8Array; owned: Uint8Array } {
    return {
      bytes: new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE).fill(0xff),
      owned: new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE),
    };
  }

  it('never sends block 0xE000 and keeps the radio area byte for byte', async () => {
    const pipe = new ScriptedPipe(0x5a);
    pipe.block(0xe000).set(RFKV_SECTOR_VECTOR);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    const { bytes, owned } = blankSource();
    bytes[0x00e0] = 0x54;
    owned[0x00e0] = 1;
    proto.armWriteSource({ bytes, owned, warnings: [] });
    await proto.download({ progressStage: 'Pre-write read' });
    await proto.upload(memoryMapFromBytes(bytes), {});
    expect(writtenBlockAddresses(pipe)).toEqual([0]);
    expect(writtenBlockAddresses(pipe)).not.toContain(0xe000);
    expect([...pipe.block(0xe000)]).toEqual([...RFKV_SECTOR_VECTOR]);
  });

  it('refuses a source that owns a byte of the area before any frame is sent', async () => {
    const pipe = new ScriptedPipe(0x5a);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    const framesBefore = pipe.writes.length;
    const { bytes, owned } = blankSource();
    owned[0xe000 + 20] = 1;
    expect(() => proto.armWriteSource({ bytes, owned, warnings: [] })).toThrow(
      /would change the RadioFoundry settings area/,
    );
    expect(pipe.writes.length).toBe(framesBefore);
  });

  it('reports the area it read, checked', async () => {
    const pipe = new ScriptedPipe(0x5a);
    pipe.block(0xe000).set(RFKV_SECTOR_VECTOR);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    expect(proto.settingsArea()).toBeNull();
    const { bytes, owned } = blankSource();
    proto.armWriteSource({ bytes, owned, warnings: [] });
    await proto.download({ progressStage: 'Pre-write read' });
    const area = proto.settingsArea();
    expect(area?.state).toBe('valid');
    expect(area?.entries.map((e) => e.key)).toEqual([1, 0x7001]);

    const blank = new ScriptedPipe(0xff);
    const proto2 = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto2.connect(blank);
    proto2.armWriteSource({ bytes, owned, warnings: [] });
    await proto2.download({ progressStage: 'Pre-write read' });
    expect(proto2.settingsArea()?.state).toBe('empty');
  });
});

function writtenBlockAddresses(pipe: ScriptedPipe): number[] {
  return pipe.writes
    .map((frame) => decodeDebugFrame(frame))
    .filter((frame) => frame.payload[0] === OP_BLOCK)
    .map((frame) => u32(frame.payload, 1));
}

function covers(addr: number, target: number): boolean {
  return addr <= target && target < addr + BLOCK_SIZE;
}

async function uploadSource(
  pipe: ScriptedPipe,
  source: RadioFoundryWriteSource,
): Promise<ReturnType<typeof stageRecorder>> {
  const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
  await proto.connect(pipe);
  proto.armWriteSource(source);
  const rec = stageRecorder();
  await proto.download({ progressStage: 'Pre-write read', onProgress: rec.onProgress });
  await proto.upload(memoryMapFromBytes(source.bytes), { onProgress: rec.onProgress });
  return rec;
}

describe('RadioFoundry codeplug refusals', () => {
  it('storage backstop refuses with retry none, nothing sent and debug text', async () => {
    const pipe = new ScriptedPipe(0xff);
    pipe.infoFlags = 0x00;
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'), {
      includeLibraryContacts: true,
    });
    proto.armWriteSource(source);
    await proto.download({});
    const err = await proto.upload(memoryMapFromBytes(source.bytes), {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioInterlockError);
    expect((err as RadioInterlockError).retry).toBe('none');
    expect((err as RadioInterlockError).sent).toBe('nothing-sent');
    expect((err as RadioInterlockError).debugText).toContain('INFO flags:');
  });

  it('reads when INFO storage flag is clear but refuses a write before SUMS or READ', async () => {
    const pipe = new ScriptedPipe(0xff);
    pipe.infoFlags = 0x00;
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    expect(proto.storageWritable()).toBe(false);
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'), {
      includeLibraryContacts: true,
    });
    proto.armWriteSource(source);
    await proto.download({});
    expect(requestOps(pipe).some((op) => op === OP_SUMS)).toBe(true);
    const frameCountBeforeWrite = pipe.writes.length;
    const err = await proto.upload(memoryMapFromBytes(source.bytes), {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioInterlockError);
    expect((err as Error).message).toBe(RF_STORAGE_NOT_READY);
    const opsAfter = pipe.writes
      .slice(frameCountBeforeWrite)
      .map((frame) => decodeDebugFrame(frame).payload[0]!);
    expect(opsAfter).not.toContain(OP_SUMS);
    expect(opsAfter).not.toContain(OP_READ);
  });

  it('BEGIN refusal reason 2 is none and nothing sent', async () => {
    const pipe = new ScriptedPipe(0xff);
    pipe.beginRefusalReason = 2;
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Bob'), {
      includeLibraryContacts: true,
    });
    proto.armWriteSource(source);
    await proto.download({});
    const err = await proto.upload(memoryMapFromBytes(source.bytes), {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioInterlockError);
    expect((err as Error).message).toContain('reason 2, STORAGE');
    expect((err as RadioInterlockError).debugText).toContain('storage writable');
    expect((err as RadioInterlockError).retry).toBe('none');
    expect((err as RadioInterlockError).sent).toBe('nothing-sent');
  });

  // BEGIN writes no flash in the direct mode Studio uses; from BLOCK on, the driver can't tell.
  it.each([
    ['BEGIN', OP_BEGIN, 'nothing-saved'],
    ['BLOCK', OP_BLOCK, undefined],
  ])('no answer to %s: sent is %s', async (_name, op, sent) => {
    const pipe = new ScriptedPipe(0xff);
    pipe.silentOp = op;
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Bob'), {
      includeLibraryContacts: true,
    });
    const err = await uploadSource(pipe, source).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioIoError);
    expect((err as RadioIoError).sent).toBe(sent);
    if (op === OP_BEGIN) expect(pipe.beginModes).toEqual([]);
  });

  it('BLOCK refusal reason 7 (CRC) is rewrite and may hold part', async () => {
    const pipe = new ScriptedPipe(0xff);
    pipe.blockRefusalReason = 7;
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Carol'), {
      includeLibraryContacts: true,
    });
    const err = await uploadSource(pipe, source).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioProtocolError);
    expect((err as RadioProtocolError).retry).toBe('rewrite');
    expect((err as RadioProtocolError).sent).toBe('may-hold-part');
  });

  it('BLOCK refusal reason 1 is none and may hold part', async () => {
    const pipe = new ScriptedPipe(0xff);
    pipe.blockRefusalReason = 1;
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Dan'), {
      includeLibraryContacts: true,
    });
    const err = await uploadSource(pipe, source).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioInterlockError);
    expect((err as RadioInterlockError).retry).toBe('none');
    expect((err as RadioInterlockError).sent).toBe('may-hold-part');
  });

  it('names an END refusal with reason 7 as a protocol error', async () => {
    const pipe = new ScriptedPipe(0xff);
    pipe.endRefusalReason = 7;
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Carol'), {
      includeLibraryContacts: true,
    });
    const err = await uploadSource(pipe, source).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioProtocolError);
    expect((err as Error).message).toContain('reason 7, CRC');
  });
});

describe('DM-32 RadioFoundry contacts and DMR ID database', () => {
  it('writes a BLOCK covering the contact table when the radio slot is empty', async () => {
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'), {
      includeLibraryContacts: true,
    });
    const pipe = new ScriptedPipe(0xff);
    await uploadSource(pipe, source);
    const written = writtenBlockAddresses(pipe);
    expect(written.some((addr) => covers(addr, CONTACT_BASE))).toBe(true);
    const block = CONTACT_BASE & ~(BLOCK_SIZE - 1);
    expect(pipe.block(block)[CONTACT_BASE - block]).toBe('A'.charCodeAt(0));
    expect(written).not.toContain(PHYSICAL_CODEPLUG_BASE);
  });

  it('reports "No contact blocks changed" only when no owned contact block is written', async () => {
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'), {
      includeLibraryContacts: true,
    });
    const block = CONTACT_BASE & ~(BLOCK_SIZE - 1);
    for (let i = 0; i < BLOCK_SIZE && block + i < source.owned.length; i += 1) {
      source.owned[block + i] = 1;
    }
    const pipe = new ScriptedPipe(0xff);
    const rec = await uploadSource(pipe, source);
    expect(writtenBlockAddresses(pipe).some((addr) => covers(addr, CONTACT_BASE))).toBe(true);
    expect(rec.events.some((event) => event.msg === 'No contact blocks changed')).toBe(false);
  });

  it('reports "No contact blocks changed" when owned contact blocks already match the radio', async () => {
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'), {
      includeLibraryContacts: true,
    });
    const block = CONTACT_BASE & ~(BLOCK_SIZE - 1);
    for (let i = 0; i < BLOCK_SIZE && block + i < source.owned.length; i += 1) {
      source.owned[block + i] = 1;
    }
    const pipe = new ScriptedPipe(0xff);
    const radio = pipe.block(block);
    for (let i = 0; i < BLOCK_SIZE && block + i < source.bytes.length; i += 1) {
      radio[i] = source.bytes[block + i]!;
    }
    const rec = await uploadSource(pipe, source);
    expect(writtenBlockAddresses(pipe).some((addr) => covers(addr, CONTACT_BASE))).toBe(false);
    expect(rec.events.some((event) => event.msg === 'No contact blocks changed')).toBe(true);
  });

  it('says no contact blocks changed when the contact table already matches', async () => {
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'), {
      includeLibraryContacts: true,
    });
    const pipe = new ScriptedPipe(0xff);
    const block = CONTACT_BASE & ~(BLOCK_SIZE - 1);
    const radio = pipe.block(block);
    for (let i = 0; i < BLOCK_SIZE && block + i < source.bytes.length; i += 1) {
      if (source.owned[block + i]) radio[i] = source.bytes[block + i]!;
    }
    const rec = await uploadSource(pipe, source);
    expect(writtenBlockAddresses(pipe).some((addr) => covers(addr, CONTACT_BASE))).toBe(false);
    expect(rec.events.some((event) => event.msg === 'No contact blocks changed')).toBe(true);
  });

  it('says data was sent from the first BLOCK, not before (`dataSent`)', async () => {
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'), {
      includeLibraryContacts: true,
    });
    const pipe = new ScriptedPipe(0xff);
    const contacts = CONTACT_BASE & ~(BLOCK_SIZE - 1);
    const radio = pipe.block(contacts);
    for (let i = 0; i < BLOCK_SIZE && contacts + i < source.bytes.length; i += 1) {
      if (source.owned[contacts + i]) radio[i] = source.bytes[contacts + i]!;
    }
    // No download first: upload() does the pre-write read itself.
    const upload = async () => {
      const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
      await proto.connect(pipe);
      proto.armWriteSource(source);
      const events: { msg?: string; dataSent?: boolean }[] = [];
      await proto.upload(memoryMapFromBytes(source.bytes), { onProgress: (p) => events.push(p) });
      return events;
    };

    const events = await upload();
    expect(events.map((e) => e.msg)).toContain('No contact blocks changed');
    const first = events.findIndex((e) => e.dataSent !== false);
    expect(events[first]).toMatchObject({ msg: 'Writing codeplug', dataSent: true });
    expect(events.slice(first).some((e) => e.dataSent === false)).toBe(false);

    // The same write again changes no block. COMMIT still counts as sent.
    const written = writtenBlockAddresses(pipe).length;
    const again = await upload();
    expect(writtenBlockAddresses(pipe)).toHaveLength(written);
    expect(again.map((e) => e.msg)).toContain('No codeplug blocks changed');
    expect(again.slice(0, -1).every((e) => e.dataSent === false)).toBe(true);
    expect(again.at(-1)).toMatchObject({ msg: 'Committing codeplug', dataSent: true });
  });

  it('does not report the block stage complete before the last block is written', async () => {
    // Owner report (DM-1701, Codeplug + ID database): the contact note was a 1-of-1 event, and the
    // forward-only progress cursor held step 5 at 100% for the whole write.
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'), {
      includeLibraryContacts: true,
    });
    const pipe = new ScriptedPipe(0xff);
    const block = CONTACT_BASE & ~(BLOCK_SIZE - 1);
    const radio = pipe.block(block);
    for (let i = 0; i < BLOCK_SIZE && block + i < source.bytes.length; i += 1) {
      if (source.owned[block + i]) radio[i] = source.bytes[block + i]!;
    }
    const rec = await uploadSource(pipe, source);
    const blocks = rec.events.filter((event) => event.stage === 'Codeplug blocks');
    expect(writtenBlockAddresses(pipe).length).toBeGreaterThan(1);
    const firstFull = blocks.findIndex((event) => event.max > 0 && event.cur >= event.max);
    expect(firstFull).toBe(blocks.length - 1);
  });

  it('leaves a private contact slot as the radio had it when library contacts are off', async () => {
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'), {
      includeLibraryContacts: false,
    });
    const next = CONTACT_BASE + CONTACT_RECORD_SIZE;
    expect(source.owned[CONTACT_BASE]).toBe(0);
    expect(source.owned[next]).toBe(1);
    expect(source.bytes[next]).toBe(0xff);
    const pipe = new ScriptedPipe(0x5a);
    await uploadSource(pipe, source);
    const block = CONTACT_BASE & ~(BLOCK_SIZE - 1);
    const written = pipe.block(block);
    for (let i = 0; i < CONTACT_RECORD_SIZE; i += 1) {
      expect(written[CONTACT_BASE - block + i]).toBe(0x5a);
      expect(written[next - block + i]).toBe(0xff);
    }
  });

  it('owns and empties the contact slot after the last written contact', async () => {
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'), {
      includeLibraryContacts: true,
    });
    const next = CONTACT_BASE + CONTACT_RECORD_SIZE;
    for (let i = 0; i < CONTACT_RECORD_SIZE; i += 1) {
      expect(source.owned[next + i]).toBe(1);
      expect(source.bytes[next + i]).toBe(0xff);
    }
    const pipe = new ScriptedPipe(0x5a);
    await uploadSource(pipe, source);
    const block = CONTACT_BASE & ~(BLOCK_SIZE - 1);
    const written = pipe.block(block);
    expect(written[CONTACT_BASE - block]).toBe('A'.charCodeAt(0));
    expect(written[CONTACT_BASE - block - 1]).toBe(0x5a);
    for (let i = 0; i < CONTACT_RECORD_SIZE; i += 1) {
      expect(written[next - block + i]).toBe(0xff);
    }
  });

  it('writes one directory row at 0x50000 and leaves that address alone when the directory is off', async () => {
    const row = {
      wireName: 'Ada',
      digitalId: 123456,
      callsign: 'M7ABC',
      city: '',
      province: '',
      country: '',
      remark: '',
    };
    const on = radioFoundryWriteSourceFromAssembled(cableAssembled(), {
      includeLibraryContacts: false,
      directoryRows: [row],
    });
    expect(on.owned[DMR_ID_DATABASE_ADDRESS]).toBe(1);
    expect(on.owned[DMR_ID_DATABASE_ADDRESS + 12 + 27]).toBe(0);
    const pipe = new ScriptedPipe(0xff);
    await uploadSource(pipe, on);
    expect(writtenBlockAddresses(pipe)).toContain(DMR_ID_DATABASE_ADDRESS);
    const block = pipe.block(DMR_ID_DATABASE_ADDRESS);
    expect(block[0]).toBe(0x49);
    expect(block[1]).toBe(0x64);
    expect(block[2]).toBe(0x4e);
    expect(block[3]).toBe(0x65);
    expect(block[8]).toBe(1);
    expect([block[12], block[13], block[14]]).toEqual([0x40, 0xe2, 0x01]);

    const off = radioFoundryWriteSourceFromAssembled(cableAssembled(), {
      includeLibraryContacts: false,
    });
    expect(off.owned[DMR_ID_DATABASE_ADDRESS]).toBe(0);
    const quiet = new ScriptedPipe(0xff);
    await uploadSource(quiet, off);
    expect(writtenBlockAddresses(quiet)).not.toContain(DMR_ID_DATABASE_ADDRESS);
    expect(writtenBlockAddresses(quiet)).not.toContain(DMR_ID_DATABASE_AREA2_ADDRESS);
    expect(writtenBlockAddresses(quiet)).not.toContain(PHYSICAL_CODEPLUG_BASE);
  });

  it('writes the overflow at 0xD8000 and stops before the native codeplug', async () => {
    const rows = Array.from({ length: DMR_ID_DATABASE_AREA1_RECORDS + 1 }, (_, index) => ({
      wireName: 'N',
      digitalId: index + 1,
      callsign: 'N',
      city: '',
      province: '',
      country: '',
      remark: '',
    }));
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled(), {
      includeLibraryContacts: false,
      directoryRows: rows,
    });
    expect(source.area2?.length).toBe(DMR_ID_DATABASE_RECORD_BYTES);
    const pipe = new ScriptedPipe(0xff);
    await uploadSource(pipe, source);
    const written = writtenBlockAddresses(pipe);
    expect(written).toContain(DMR_ID_DATABASE_ADDRESS);
    expect(written).toContain(DMR_ID_DATABASE_AREA2_ADDRESS);
    expect(written.some((addr) => addr >= DMR_ID_DATABASE_IMAGE_END)).toBe(false);
    expect(
      written.some(
        (addr) => addr >= RADIOFOUNDRY_IMAGE_SIZE && addr < DMR_ID_DATABASE_AREA2_ADDRESS,
      ),
    ).toBe(false);
    const countBlock = pipe.block(DMR_ID_DATABASE_ADDRESS);
    const count =
      countBlock[8]! | (countBlock[9]! << 8) | (countBlock[10]! << 16) | (countBlock[11]! << 24);
    expect(count).toBe(DMR_ID_DATABASE_AREA1_RECORDS + 1);
    const spill = pipe.block(DMR_ID_DATABASE_AREA2_ADDRESS);
    const id = DMR_ID_DATABASE_AREA1_RECORDS + 1;
    expect([spill[0], spill[1], spill[2]]).toEqual([
      id & 0xff,
      (id >> 8) & 0xff,
      (id >> 16) & 0xff,
    ]);
  });

  it('replaces timeout, SFR, no-beep, and VOX when writing a channel', async () => {
    const entity = {
      ...newChannel('p', 'Local'),
      rxFrequency: 145_500_000,
      txFrequency: 145_500_000,
      forbidTransmit: 'forbid' as const,
      modeProfiles: [
        {
          mode: 'fm' as const,
          squelch: null,
          rxTone: 'none' as const,
          txTone: 'none' as const,
          bandwidthKHz: 12.5,
        },
      ],
    };
    const source = radioFoundryWriteSourceFromAssembled({
      ...cableAssembled(),
      channels: [{ entity, wireName: 'Local' }],
    });
    const record = channelSlotAddress(1).record;
    for (let i = 0; i < 56; i += 1) expect(source.owned[record + i]).toBe(1);
    expect(source.owned[channelSlotAddress(2).record]).toBe(0);
    const pipe = new ScriptedPipe(0x00);
    const blockAddr = record & ~(BLOCK_SIZE - 1);
    const prior = pipe.block(blockAddr);
    const at = (offset: number) => record - blockAddr + offset;
    prior[at(0x1b)] = 0x04;
    prior[at(0x25)] = 0xaa;
    prior[at(0x2a)] = 0x5a;
    prior[at(0x26)] = 0x73;
    prior[at(0x2d)] = 0x02;
    prior[at(0x30)] = 0xf5;
    prior[at(0x31)] = 0xbf;
    prior[at(0x32)] = 0xe0;
    prior[at(0x33)] = 0xc9;
    prior[at(0x34)] = 0x11;
    prior[at(0x35)] = 0x22;
    prior[at(0x36)] = 0x30;
    await uploadSource(pipe, source);
    const written = pipe.block(blockAddr);
    expect(written[at(0x1b)]).toBe(0);
    expect(written[at(0x25)]).toBe(0);
    expect(written[at(0x2a)]).toBe(0);
    expect(written[at(0x26)]! & 0x73).toBe(0);
    expect(written[at(0x2d)]).toBe(0);
    expect(written[at(0x30)]! & 0xf5).toBe(0);
    expect(written[at(0x31)]! & 0xbf).toBe(0);
    expect(written[at(0x32)]).toBe(0);
    expect(written[at(0x33)]! & 0xc9).toBe(0);
    expect(written[at(0x33)]! & 0x04).toBe(0x04);
    expect(written[at(0x34)]).toBe(0);
    expect(written[at(0x35)]).toBe(0);
    expect(written[at(0x36)]).toBe(0);
    const next = channelSlotAddress(2).record - blockAddr;
    expect(written[next]).toBe(0x00);
  });
});

const M17_CONTACTS_VERSION = 'proto=1\nboard=DM-32UV\nfeatures=M17,M17_CONTACTS\n';

function m17Assembled(): AssembledBuild {
  const base = cableAssembled('Alice');
  const paddy = { ...newDigitalContact('p', 'Paddy', 0, 'm17'), callsign: 'MM9PDY' };
  return {
    ...base,
    digitalContacts: [...base.digitalContacts, { entity: paddy, wireName: 'Paddy' }],
  };
}

function contactSlot(pipe: ScriptedPipe, slot: number): Uint8Array {
  const offset = CONTACT_BASE + (slot - 1) * CONTACT_RECORD_SIZE;
  const block = offset & ~(BLOCK_SIZE - 1);
  // Every slot these tests read sits inside one block.
  return pipe.block(block).subarray(offset - block, offset - block + CONTACT_RECORD_SIZE);
}

function radioContact(name: string, type: number): Uint8Array {
  const record = new Uint8Array(CONTACT_RECORD_SIZE).fill(0xff);
  record.set(new TextEncoder().encode(name), 0);
  record.set([1, 2, 3, 4, type, 5, 6, 0x01], 0x10);
  return record;
}

function slotName(record: Uint8Array): string {
  const end = record.indexOf(0xff);
  return new TextDecoder().decode(record.subarray(0, end < 0 || end > 16 ? 16 : end));
}

/** Bytes 0x10-0x17 of Paddy, MM9PDY (m17-codeplug.md 5.1). */
const PADDY_TAIL = [0x00, 0x00, 0x99, 0x43, 0x86, 0x43, 0x15, 0x01];

describe('RadioFoundry cable write: M17 contacts', () => {
  it('writes the 0x86 record to a radio that reports M17_CONTACTS', async () => {
    const source = radioFoundryWriteSourceFromAssembled(m17Assembled());
    expect(source.m17ContactCount).toBe(1);
    const pipe = new ScriptedPipe(0xff);
    pipe.versionText = M17_CONTACTS_VERSION;
    await uploadSource(pipe, source);
    expect(slotName(contactSlot(pipe, 1))).toBe('Alice');
    expect(slotName(contactSlot(pipe, 2))).toBe('Paddy');
    expect([...contactSlot(pipe, 2).subarray(0x10, 0x18)]).toEqual(PADDY_TAIL);
  });

  it.each([
    ['no M17_CONTACTS token', 'proto=1\nboard=DM-32UV\nfeatures=M17\n'],
    ['no VERSION reply', null],
  ])('leaves M17 contacts out with %s, and writes the slot empty', async (_label, versionText) => {
    const source = radioFoundryWriteSourceFromAssembled(m17Assembled());
    const pipe = new ScriptedPipe(0xff);
    pipe.versionText = versionText;
    // An older record in the slot must not survive either.
    contactSlot(pipe, 2).set(radioContact('Stale', 0x00));
    await uploadSource(pipe, source);
    expect(slotName(contactSlot(pipe, 1))).toBe('Alice');
    expect([...contactSlot(pipe, 2)]).toEqual(
      Array.from({ length: CONTACT_RECORD_SIZE }, () => 0xff),
    );
    // The prepared source is not changed: only the armed copy is gated.
    expect(source.bytes[CONTACT_BASE + CONTACT_RECORD_SIZE + 0x14]).toBe(0x86);
  });

  it('releases M17 contact slots with library contacts off', () => {
    const source = radioFoundryWriteSourceFromAssembled(m17Assembled(), {
      includeLibraryContacts: false,
    });
    expect(source.owned[CONTACT_BASE]).toBe(0);
    expect(source.owned[CONTACT_BASE + CONTACT_RECORD_SIZE]).toBe(0);
    expect(source.owned[CONTACT_BASE + 2 * CONTACT_RECORD_SIZE]).toBe(1);
    expect(source.m17ContactCount).toBe(0);
  });
});

describe('RadioFoundry cable write: contacts made on the radio', () => {
  it('keeps a contact of a kind Studio does not know, byte for byte', async () => {
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'));
    const pipe = new ScriptedPipe(0xff);
    const other = radioContact('Other', 0x85);
    contactSlot(pipe, 5).set(other);
    contactSlot(pipe, 6).set(radioContact('OldDmr', 0x01));
    await uploadSource(pipe, source);
    expect(slotName(contactSlot(pipe, 1))).toBe('Alice');
    expect([...contactSlot(pipe, 5)]).toEqual([...other]);
    // A numeric contact Studio did not write is still replaced: Studio owns those.
    expect(contactSlot(pipe, 6)[0]).toBe(0xff);
  });

  it('moves a kept contact out of a slot this write fills', async () => {
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'));
    const pipe = new ScriptedPipe(0xff);
    const other = radioContact('Other', 0x85);
    contactSlot(pipe, 1).set(other);
    await uploadSource(pipe, source);
    expect(slotName(contactSlot(pipe, 1))).toBe('Alice');
    expect([...contactSlot(pipe, 2)]).toEqual([...other]);
  });

  it("keeps the radio's M17 contacts when the codeplug has none", async () => {
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'));
    const pipe = new ScriptedPipe(0xff);
    pipe.versionText = M17_CONTACTS_VERSION;
    const onRadio = radioContact('OnRadio', 0x86);
    contactSlot(pipe, 9).set(onRadio);
    await uploadSource(pipe, source);
    expect([...contactSlot(pipe, 9)]).toEqual([...onRadio]);
  });

  it("replaces the radio's M17 contacts when the codeplug has its own", async () => {
    const source = radioFoundryWriteSourceFromAssembled(m17Assembled());
    expect(source.warnings.map(formatExportWarning)).toContain(
      RADIOFOUNDRY_CABLE_M17_CONTACTS_NOTE,
    );
    const pipe = new ScriptedPipe(0xff);
    pipe.versionText = M17_CONTACTS_VERSION;
    contactSlot(pipe, 9).set(radioContact('OnRadio', 0x86));
    const other = radioContact('Other', 0x85);
    contactSlot(pipe, 10).set(other);
    await uploadSource(pipe, source);
    expect(slotName(contactSlot(pipe, 2))).toBe('Paddy');
    expect(contactSlot(pipe, 9)[0]).toBe(0xff);
    expect([...contactSlot(pipe, 10)]).toEqual([...other]);
  });

  it('reads the contact table before the write even though it owns every slot', async () => {
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled('Alice'));
    const pipe = new ScriptedPipe(0x5a);
    contactSlot(pipe, 5).set(radioContact('Other', 0x85));
    await uploadSource(pipe, source);
    const inner = (CONTACT_BASE & ~(BLOCK_SIZE - 1)) + BLOCK_SIZE;
    expect(readWireAddresses(pipe)).toContain(inner);
  });
});

describe('DM-32 RadioFoundry APRS', () => {
  it('keeps the sender SSID when replacing a marked APRS record', async () => {
    const pipe = new ScriptedPipe(0xff);
    const prior = pipe.block(0x1000);
    prior[0x588] = 65;
    prior[0x590] = 7;
    prior.set([0x53, 0x41], 0x5c6);
    const source = radioFoundryWriteSourceFromAssembled({
      ...cableAssembled(),
      aprsConfiguration: newAprsConfiguration('p', 'Home'),
    });
    await uploadSource(pipe, source);
    expect(pipe.block(0x1000)[0x590]).toBe(7);
  });

  it('replaces a previous APRS record and does not keep a WIDE1-1 path', async () => {
    const source = radioFoundryWriteSourceFromAssembled({
      ...cableAssembled(),
      aprsConfiguration: { ...newAprsConfiguration('p', 'Home'), comment: 'On the hill' },
    });
    const span = APRS_RECORD_COUNT * APRS_RECORD_SIZE;
    for (let i = 0; i < span; i += 1) expect(source.owned[APRS_BASE + i]).toBe(1);

    const pipe = new ScriptedPipe(0x5a);
    const blockAddr = APRS_BASE & ~(BLOCK_SIZE - 1);
    const prior = pipe.block(blockAddr);
    const at = APRS_BASE - blockAddr;
    prior.set(new TextEncoder().encode('OLDNAME'), at);
    // Firmware path entry: callsign space-padded, then the SSID byte. WIDE1-1 is SSID 1.
    prior.set(new TextEncoder().encode('WIDE1 '), at + APRS_PATH1_OFFSET);
    prior[at + APRS_PATH1_OFFSET + 6] = 1;
    prior[at + 0x3e] = 0x53;
    prior[at + 0x3f] = 0x41;

    await uploadSource(pipe, source);
    const written = pipe.block(blockAddr);
    for (let i = 0; i < span; i += 1) {
      expect(written[at + i]).toBe(source.bytes[APRS_BASE + i]);
    }
    expect(written[at + APRS_PATH1_OFFSET]).toBe('X'.charCodeAt(0));
    expect(new TextDecoder().decode(written.subarray(at, at + APRS_RECORD_SIZE))).not.toContain(
      'WIDE1',
    );
    expect(written[at - 1]).toBe(0x5a);
  });
});

/** Answers INFO with the given body and nothing else. */
class InfoOnlyPipe implements BytePipe {
  private pending = new Uint8Array(0);
  constructor(
    private readonly info: Uint8Array,
    private readonly versionText: string = DM32UV_VERSION_TEXT,
  ) {}

  async write(data: Uint8Array): Promise<void> {
    const request = decodeDebugFrame(data.slice());
    let frame: Uint8Array;
    if (request.command === 0x02) {
      const payload = Uint8Array.from([0, ...new TextEncoder().encode(this.versionText)]);
      frame = encodeDebugFrame(0x82, request.seq, payload);
    } else {
      const payload = new Uint8Array(1 + this.info.length);
      payload.set(this.info, 1);
      frame = encodeDebugFrame(REPLY, request.seq, payload);
    }
    const next = new Uint8Array(this.pending.length + frame.length);
    next.set(this.pending, 0);
    next.set(frame, this.pending.length);
    this.pending = next;
  }

  async readExact(n: number): Promise<Uint8Array> {
    if (this.pending.length < n) throw new RadioTimeoutError();
    const out = this.pending.slice(0, n);
    this.pending = this.pending.slice(n);
    return out;
  }

  async close(): Promise<void> {}
}

/** The cps-fast spec's example INFO reply: EEPROM 0x10000, flash 0x20000, end 0xE00000, base 0. */
function specExampleInfo(): Uint8Array {
  const body = infoBody();
  writeU32(body, 16, 0xe00000);
  writeU32(body, 20, 0);
  return body;
}

const TEST_BOARD: RadioFoundryCableBoard = {
  ...DM32UV_RADIOFOUNDRY_CABLE_BOARD,
  limits: {
    ...DM32UV_RADIOFOUNDRY_CABLE_BOARD.limits,
    IMAGE_END: 0xe00000,
    PHYSICAL_CODEPLUG_BASE: 0,
  },
};

describe('RadioFoundry cable INFO and board', () => {
  it('refuses an EEPROM size the codec layout does not assume', async () => {
    const body = infoBody();
    writeU32(body, 8, 0x8000);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await expect(proto.connect(new InfoOnlyPipe(body))).rejects.toThrow(HANDSHAKE_ERROR);
  });

  it('connects a base-0 board on the spec example INFO and keeps the board ceiling', async () => {
    const proto = new RadioFoundryCableProtocol(TEST_BOARD);
    const ident = await proto.connect(new InfoOnlyPipe(specExampleInfo()));
    expect(ident.modelHints).toEqual([TEST_BOARD.modelHint]);
    const info = { imageEnd: 0xe00000, eepromEnd: 0x10000, flashStart: 0x20000 };
    // INFO says 0xE00000; the board's own image end (0x800000) is the ceiling.
    const capped: RadioFoundryCableBoard = {
      ...DM32UV_RADIOFOUNDRY_CABLE_BOARD,
      limits: { ...DM32UV_RADIOFOUNDRY_CABLE_BOARD.limits, PHYSICAL_CODEPLUG_BASE: 0 },
    };
    expect(() => assertImageBlock(0x7ff000, info, capped)).not.toThrow();
    expect(() => assertImageBlock(0x800000, info, capped)).toThrow(/outside the image/);
  });

  it('wrong codeplug base at connect is reconnect and nothing sent', async () => {
    const wrongBase = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    const error = await wrongBase
      .connect(new InfoOnlyPipe(specExampleInfo()))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
    expect((error as RadioWrongIdentError).retry).toBe('reconnect');
    expect((error as RadioWrongIdentError).sent).toBe('nothing-sent');
  });

  it('refuses another board by physical base', async () => {
    const wrongBase = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    const error = await wrongBase
      .connect(new InfoOnlyPipe(specExampleInfo()))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
    expect((error as Error).message).toContain('0x0');
    expect((error as Error).message).toContain('0x700000');
    await expect(wrongBase.download({})).rejects.toThrow();

    const pipe = new ScriptedPipe(0xff);
    const base0 = new RadioFoundryCableProtocol(TEST_BOARD);
    await expect(base0.connect(pipe)).rejects.toBeInstanceOf(RadioWrongIdentError);
    expect(pipe.writes.length).toBe(1);
  });

  it('refuses a block the write did not plan', () => {
    expect(() => assertPlannedWriteBlock(0x700000, new Set([0x0, 0x1000]))).toThrow(
      /did not plan it/,
    );
    expect(() => assertPlannedWriteBlock(0x1000, new Set([0x0, 0x1000]))).not.toThrow();
  });

  it('plans the long-directory blocks past 0x700000', () => {
    const planned = new Set([
      ...servedBlockAddresses(),
      ...dmrIdDatabaseArea2Blocks(0x700000 - 0xd8000 + 0x1000, 0x800000),
    ]);
    expect(() => assertPlannedWriteBlock(0x700000, planned)).not.toThrow();
    expect(() => assertPlannedWriteBlock(0x800000, planned)).toThrow();
  });

  it('writes no area-2 block without a directory', async () => {
    const source = radioFoundryWriteSourceFromAssembled(cableAssembled(), {
      includeLibraryContacts: false,
      directoryRows: [],
    });
    const pipe = new ScriptedPipe(0xff);
    await uploadSource(pipe, source);
    expect(writtenBlockAddresses(pipe).some((addr) => addr >= 0xd8000)).toBe(false);
  });

  it('takes the area-2 ceiling and base guard from the board', async () => {
    const proto = new RadioFoundryCableProtocol(TEST_BOARD);
    await proto.connect(new InfoOnlyPipe(specExampleInfo()));
    const info = { imageEnd: 0xe00000, eepromEnd: 0x10000, flashStart: 0x20000 };
    expect(() => assertImageBlock(0x700000, info, TEST_BOARD)).not.toThrow();
    expect(() => assertImageBlock(0xe00000, info, TEST_BOARD)).toThrow(/outside the image/);
  });

  it('accepts every ID-directory block below the DM-32UV ceiling and refuses the first past it', () => {
    const info = { imageEnd: 0x800000, eepromEnd: 0x10000, flashStart: 0x20000 };
    const board = DM32UV_RADIOFOUNDRY_CABLE_BOARD;
    // 0x700000 is the board's physical base and a valid area-2 image offset.
    expect(() => assertImageBlock(0x700000, info, board)).not.toThrow();
    expect(() => assertImageBlock(0x7ff000, info, board)).not.toThrow();
    expect(() => assertImageBlock(0x800000, info, board)).toThrow(/outside the image/);
  });

  it('still refuses a physical address that lands past the image', () => {
    const info = { imageEnd: 0x800000, eepromEnd: 0x10000, flashStart: 0x20000 };
    const board = DM32UV_RADIOFOUNDRY_CABLE_BOARD;
    const physical = board.limits.PHYSICAL_CODEPLUG_BASE + 0x120000;
    expect(() => assertImageBlock(physical, info, board)).toThrow(/image offsets/);
    expect(() => assertImageBlock(-0x1000, info, board)).toThrow(/image offsets/);
  });

  it('recognises a RadioFoundry cable radio by guard', () => {
    expect(
      isRadioFoundryCableRadio(new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD)),
    ).toBe(true);
    expect(isRadioFoundryCableRadio({})).toBe(false);
    expect(isRadioFoundryCableRadio(new ScriptedPipe(0xff))).toBe(false);
  });

  it('finds the board for a radio-io profile id', () => {
    expect(radioFoundryCableBoardForProfileId('radio-io-dm32uv-radiofoundry')).toBe(
      DM32UV_RADIOFOUNDRY_CABLE_BOARD,
    );
    expect(() => radioFoundryCableBoardForProfileId('radio-io-dm32uv')).toThrow();
  });
});

describe('RadioFoundry VERSION on connect', () => {
  it('sends INFO then VERSION and keeps the build', async () => {
    const pipe = new ScriptedPipe(0xff);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    const ident = await proto.connect(pipe);
    const frames = pipe.writes.slice(0, 2).map((frame) => decodeDebugFrame(frame));
    expect(frames[0]!.command).toBe(CODEPLUG_COMMAND);
    expect(frames[0]!.payload[0]).toBe(OP_INFO);
    expect(frames[1]!.command).toBe(0x02);
    expect(proto.firmwareVersion()?.board).toBe('DM-32UV');
    expect(ident.firmwareHint).toBe('RadioFoundry 454a5b76 (2026-11-22)');
  });

  it('accepts every DM-32UV board name', async () => {
    for (const board of ['dm32', 'DM-32']) {
      const pipe = new ScriptedPipe(0xff);
      pipe.versionText = `board=${board}\n`;
      const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
      await expect(proto.connect(pipe)).resolves.toBeDefined();
    }
  });

  it('refuses another board by name', async () => {
    const pipe = new ScriptedPipe(0xff);
    pipe.versionText = 'board=MD-9600\n';
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    const error = await proto.connect(pipe).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
    expect((error as Error).message).toContain('"MD-9600"');
    expect((error as Error).message).toContain('Baofeng DM-32UV (RadioFoundry)');
    await expect(proto.download({})).rejects.toThrow();
  });

  it('carries on without VERSION', async () => {
    const cases: ((pipe: ScriptedPipe) => void)[] = [
      (pipe) => (pipe.versionStatus = 1),
      (pipe) => (pipe.versionStatus = 4),
      (pipe) => (pipe.versionCommand = 0xff),
      (pipe) => (pipe.versionText = null),
    ];
    for (const setup of cases) {
      const pipe = new ScriptedPipe(0xff);
      setup(pipe);
      const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
      const ident = await proto.connect(pipe);
      expect(proto.firmwareVersion()).toBeNull();
      expect(ident.firmwareHint).toBeUndefined();
    }
  });

  it('pairs the next codeplug request with its own reply after a silent VERSION', async () => {
    const silent = new ScriptedPipe(0xff);
    silent.versionText = null;
    const a = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await a.connect(silent);
    const image = await a.download({});
    // Every served block is 0xff on the scripted radio: a misread reply would not give this.
    expect(image.bytes.subarray(0, BLOCK_SIZE).every((byte) => byte === 0xff)).toBe(true);
  });

  it('connects when VERSION has no board', async () => {
    const pipe = new ScriptedPipe(0xff);
    pipe.versionText = 'proto=1\ngit=454a5b76\n';
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    expect(proto.firmwareVersion()?.board).toBeUndefined();
  });
});

describe('Baofeng DM-1701 (RadioFoundry) cable board', () => {
  const board = DM1701_RADIOFOUNDRY_CABLE_BOARD;

  it('connects with each of its VERSION board names', async () => {
    for (const name of board.versionBoardNames) {
      const proto = new RadioFoundryCableProtocol(board);
      await proto.connect(
        new InfoOnlyPipe(specExampleInfo(), `proto=1\ngit=454a5b76\nboard=${name}\n`),
      );
      expect(proto.firmwareVersion()?.board).toBe(name);
    }
  });

  it('refuses the DM-32UV by base', async () => {
    const error = await new RadioFoundryCableProtocol(board)
      .connect(new InfoOnlyPipe(infoBody()))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
  });

  it('refuses a radio that reports another board', async () => {
    const error = await new RadioFoundryCableProtocol(board)
      .connect(new InfoOnlyPipe(specExampleInfo(), 'proto=1\ngit=454a5b76\nboard=MD-9600\n'))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
  });

  it('finds the board and its descriptor', () => {
    expect(radioFoundryCableBoardForProfileId('radio-io-dm1701-radiofoundry')).toBe(board);
    expect(listDescriptorsForProfile('radio-io', 'radio-io-dm1701-radiofoundry')).toEqual([
      DM1701_RADIOFOUNDRY_DESCRIPTOR,
    ]);
    expect(DM1701_RADIOFOUNDRY_DESCRIPTOR.group).toBe('Baofeng');
    expect(DM1701_RADIOFOUNDRY_DESCRIPTOR.baudRate).toBe(115200);
    expect(DM1701_RADIOFOUNDRY_DESCRIPTOR.prodWriteDisabled).toBeUndefined();
    expect(isRadioFoundryCableRadio(DM1701_RADIOFOUNDRY_DESCRIPTOR.protocolFactory())).toBe(true);
  });

  it('plans area-2 blocks only below the image end', () => {
    const area2Bytes = 0xe0_0000 - 0xd_8000;
    expect(dmrIdDatabaseArea2Blocks(area2Bytes, board.limits.IMAGE_END).at(-1)).toBe(0xdff000);
    expect(() => dmrIdDatabaseArea2Blocks(area2Bytes + 1, 0xe0_0000)).toThrow();
  });
});

describe('TYT MD-9600 (RadioFoundry) cable board', () => {
  const board = MD9600_RADIOFOUNDRY_CABLE_BOARD;

  it('connects with each of its VERSION board names', async () => {
    for (const name of board.versionBoardNames) {
      const proto = new RadioFoundryCableProtocol(board);
      await proto.connect(
        new InfoOnlyPipe(specExampleInfo(), `proto=1\ngit=454a5b76\nboard=${name}\n`),
      );
      expect(proto.firmwareVersion()?.board).toBe(name);
    }
  });

  it('refuses the DM-32UV by base', async () => {
    const error = await new RadioFoundryCableProtocol(board)
      .connect(new InfoOnlyPipe(infoBody()))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
  });

  it('refuses a radio that reports another board', async () => {
    const error = await new RadioFoundryCableProtocol(board)
      .connect(new InfoOnlyPipe(specExampleInfo(), 'proto=1\ngit=454a5b76\nboard=DM-1701\n'))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
  });

  it('finds the board and its descriptor', () => {
    expect(radioFoundryCableBoardForProfileId('radio-io-md9600-radiofoundry')).toBe(board);
    expect(listDescriptorsForProfile('radio-io', 'radio-io-md9600-radiofoundry')).toEqual([
      MD9600_RADIOFOUNDRY_DESCRIPTOR,
    ]);
    expect(MD9600_RADIOFOUNDRY_DESCRIPTOR.group).toBe('TYT');
    expect(MD9600_RADIOFOUNDRY_DESCRIPTOR.baudRate).toBe(115200);
    expect(MD9600_RADIOFOUNDRY_DESCRIPTOR.prodWriteDisabled).toBe(true);
    expect(isRadioFoundryCableRadio(MD9600_RADIOFOUNDRY_DESCRIPTOR.protocolFactory())).toBe(true);
  });

  it('plans area-2 blocks only below the image end', () => {
    const area2Bytes = 0xe0_0000 - 0xd_8000;
    expect(dmrIdDatabaseArea2Blocks(area2Bytes, board.limits.IMAGE_END).at(-1)).toBe(0xdff000);
    expect(() => dmrIdDatabaseArea2Blocks(area2Bytes + 1, 0xe0_0000)).toThrow();
  });
});

describe('Anytone AT-D890UV (RadioFoundry) cable board', () => {
  const board = AT_D890UV_RADIOFOUNDRY_CABLE_BOARD;

  it('connects with each of its VERSION board names', async () => {
    for (const name of board.versionBoardNames) {
      const proto = new RadioFoundryCableProtocol(board);
      await proto.connect(
        new InfoOnlyPipe(specExampleInfo(), `proto=1\ngit=d9ce371b\nboard=${name}\n`),
      );
      expect(proto.firmwareVersion()?.board).toBe(name);
    }
  });

  it('refuses the DM-32UV by base', async () => {
    const error = await new RadioFoundryCableProtocol(board)
      .connect(new InfoOnlyPipe(infoBody()))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
  });

  it.each(['DM-1701', 'MD-9600'])('refuses a radio that reports board %s', async (other) => {
    const error = await new RadioFoundryCableProtocol(board)
      .connect(new InfoOnlyPipe(specExampleInfo(), `proto=1\ngit=d9ce371b\nboard=${other}\n`))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
  });

  it('finds the board and its descriptor', () => {
    expect(radioFoundryCableBoardForProfileId('radio-io-at-d890uv-radiofoundry')).toBe(board);
    expect(listDescriptorsForProfile('radio-io', 'radio-io-at-d890uv-radiofoundry')).toEqual([
      AT_D890UV_RADIOFOUNDRY_DESCRIPTOR,
    ]);
    expect(AT_D890UV_RADIOFOUNDRY_DESCRIPTOR.group).toBe('Anytone');
    expect(AT_D890UV_RADIOFOUNDRY_DESCRIPTOR.baudRate).toBe(115200);
    expect(AT_D890UV_RADIOFOUNDRY_DESCRIPTOR.prodWriteDisabled).toBeUndefined();
    expect(isRadioFoundryCableRadio(AT_D890UV_RADIOFOUNDRY_DESCRIPTOR.protocolFactory())).toBe(
      true,
    );
  });

  it('pins the ID database cap to the layout up to the image end', () => {
    expect(dmrIdDatabaseLayoutRecords(board.limits.IMAGE_END)).toBe(board.limits.ID_DATABASE_MAX);
  });

  it('plans area-2 blocks only below the image end', () => {
    const area2Bytes = 0x192_0000 - 0xd_8000;
    expect(dmrIdDatabaseArea2Blocks(area2Bytes, board.limits.IMAGE_END).at(-1)).toBe(0x191f000);
    expect(() => dmrIdDatabaseArea2Blocks(area2Bytes + 1, 0x192_0000)).toThrow();
  });
});

describe('Retevis RT90 (RadioFoundry) cable board', () => {
  const board = RT90_RADIOFOUNDRY_CABLE_BOARD;

  it('connects with each of its VERSION board names', async () => {
    for (const name of board.versionBoardNames) {
      const proto = new RadioFoundryCableProtocol(board);
      await proto.connect(
        new InfoOnlyPipe(specExampleInfo(), `proto=1\ngit=454a5b76\nboard=${name}\n`),
      );
      expect(proto.firmwareVersion()?.board).toBe(name);
    }
  });

  it('refuses the DM-32UV by base', async () => {
    const error = await new RadioFoundryCableProtocol(board)
      .connect(new InfoOnlyPipe(infoBody()))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
  });

  it('refuses a radio that reports another board', async () => {
    const error = await new RadioFoundryCableProtocol(board)
      .connect(new InfoOnlyPipe(specExampleInfo(), 'proto=1\ngit=454a5b76\nboard=DM-1701\n'))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
  });

  it('finds the board and its descriptor', () => {
    expect(radioFoundryCableBoardForProfileId('radio-io-rt90-radiofoundry')).toBe(board);
    expect(listDescriptorsForProfile('radio-io', 'radio-io-rt90-radiofoundry')).toEqual([
      RT90_RADIOFOUNDRY_DESCRIPTOR,
    ]);
    expect(RT90_RADIOFOUNDRY_DESCRIPTOR.group).toBe('Retevis');
    expect(RT90_RADIOFOUNDRY_DESCRIPTOR.baudRate).toBe(115200);
    expect(RT90_RADIOFOUNDRY_DESCRIPTOR.prodWriteDisabled).toBe(true);
    expect(isRadioFoundryCableRadio(RT90_RADIOFOUNDRY_DESCRIPTOR.protocolFactory())).toBe(true);
  });

  it('plans area-2 blocks only below the image end', () => {
    const area2Bytes = 0xe0_0000 - 0xd_8000;
    expect(dmrIdDatabaseArea2Blocks(area2Bytes, board.limits.IMAGE_END).at(-1)).toBe(0xdff000);
    expect(() => dmrIdDatabaseArea2Blocks(area2Bytes + 1, 0xe0_0000)).toThrow();
  });
});

describe('Retevis RT84 (RadioFoundry) cable board', () => {
  const board = RT84_RADIOFOUNDRY_CABLE_BOARD;

  it('connects with each of its VERSION board names', async () => {
    for (const name of board.versionBoardNames) {
      const proto = new RadioFoundryCableProtocol(board);
      await proto.connect(
        new InfoOnlyPipe(specExampleInfo(), `proto=1\ngit=454a5b76\nboard=${name}\n`),
      );
      expect(proto.firmwareVersion()?.board).toBe(name);
    }
  });

  it('refuses the DM-32UV by base', async () => {
    const error = await new RadioFoundryCableProtocol(board)
      .connect(new InfoOnlyPipe(infoBody()))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
  });

  it('refuses a radio that reports another board', async () => {
    const error = await new RadioFoundryCableProtocol(board)
      .connect(new InfoOnlyPipe(specExampleInfo(), 'proto=1\ngit=454a5b76\nboard=MD-9600\n'))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RadioWrongIdentError);
  });

  it('finds the board and its descriptor', () => {
    expect(radioFoundryCableBoardForProfileId('radio-io-rt84-radiofoundry')).toBe(board);
    expect(listDescriptorsForProfile('radio-io', 'radio-io-rt84-radiofoundry')).toEqual([
      RT84_RADIOFOUNDRY_DESCRIPTOR,
    ]);
    expect(RT84_RADIOFOUNDRY_DESCRIPTOR.group).toBe('Retevis');
    expect(RT84_RADIOFOUNDRY_DESCRIPTOR.baudRate).toBe(115200);
    expect(RT84_RADIOFOUNDRY_DESCRIPTOR.prodWriteDisabled).toBe(true);
    expect(isRadioFoundryCableRadio(RT84_RADIOFOUNDRY_DESCRIPTOR.protocolFactory())).toBe(true);
  });

  it('plans area-2 blocks only below the image end', () => {
    const area2Bytes = 0xe0_0000 - 0xd_8000;
    expect(dmrIdDatabaseArea2Blocks(area2Bytes, board.limits.IMAGE_END).at(-1)).toBe(0xdff000);
    expect(() => dmrIdDatabaseArea2Blocks(area2Bytes + 1, 0xe0_0000)).toThrow();
  });
});

class SumsOrderPipe extends ScriptedPipe {
  readonly order: Array<'sums' | 'pause'> = [];

  async write(data: Uint8Array): Promise<void> {
    const request = decodeDebugFrame(data.slice());
    if (request.command === CODEPLUG_COMMAND && request.payload[0] === OP_SUMS) {
      this.order.push('sums');
    }
    await super.write(data);
  }
}

function threeSumsRunAddresses(): number[] {
  return [
    ...Array.from({ length: 16 }, (_, index) => index * BLOCK_SIZE),
    0x20_0000,
    DMR_ID_DATABASE_AREA2_ADDRESS,
  ];
}

function sumsProgressAddresses(): number[] {
  return servedBlockAddresses().slice(0, 48);
}

function wantedArea2Block(source: RadioFoundryWriteSource, addr: number): Uint8Array {
  const want = new Uint8Array(BLOCK_SIZE).fill(0xff);
  const base = addr - DMR_ID_DATABASE_AREA2_ADDRESS;
  for (let i = 0; i < BLOCK_SIZE; i += 1) {
    const at = base + i;
    if (source.area2Owned![at]) want[i] = source.area2![at]!;
  }
  return want;
}

function readWireAddresses(pipe: ScriptedPipe): number[] {
  return pipe.writes
    .map((frame) => decodeDebugFrame(frame))
    .filter((frame) => frame.payload[0] === OP_READ)
    .map((frame) => u32(frame.payload, 1));
}

function area2ArmedSource(blockCount: number, byte = 0x5a): RadioFoundryWriteSource {
  const bytes = new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE).fill(0xff);
  const owned = new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE);
  const area2Len = blockCount * BLOCK_SIZE;
  const area2 = new Uint8Array(area2Len).fill(byte);
  const area2Owned = new Uint8Array(area2Len).fill(1);
  return { bytes, owned, warnings: [], area2, area2Owned };
}

describe('RadioFoundry write progress plan', () => {
  const SERVED_BLOCKS = servedBlockAddresses().length;
  const READ_BYTES = SERVED_BLOCKS * BLOCK_SIZE;
  const CHECKSUM_BYTES_PER_BLOCK = 760;

  it('orders write stages with codeplug-only fallbacks when there is no session', () => {
    expect(planRadioFoundryStages('write', {}).map((stage) => stage.label)).toEqual([
      BLOCK_CHECKSUMS_STAGE,
      PRE_WRITE_STAGE,
      'Codeplug blocks',
      'Commit',
    ]);
    const plan = planRadioFoundryStages('write', {});
    expect(plan[0]!.weight).toBe(SERVED_BLOCKS * CHECKSUM_BYTES_PER_BLOCK);
    expect(plan[1]!.weight).toBe(READ_BYTES);
    expect(plan[2]!.weight).toBe(8 * BLOCK_SIZE);
    expect(plan[3]!.weight).toBe(32);
  });

  it('sizes checksum, read and write when area 2 is armed', async () => {
    const pipe = new ScriptedPipe(0xff);
    const source = area2ArmedSource(4);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    proto.armWriteSource(source);
    const plan = planRadioFoundryStages('write', {
      session: { radio: proto, pipe } as unknown as RadioSession,
    });
    const checksumBlocks = SERVED_BLOCKS + 4;
    expect(plan[0]!.weight).toBe(checksumBlocks * CHECKSUM_BYTES_PER_BLOCK);
    expect(plan[1]!.weight).toBe(SERVED_BLOCKS * BLOCK_SIZE);
    expect(plan[2]!.weight).toBe((8 + 4) * BLOCK_SIZE);
  });
});

describe('RadioFoundry SUMS pacing', () => {
  it('reports block-count progress during checksums', async () => {
    const pipe = new ScriptedPipe(0xff);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD, {
      pause: async () => {},
    });
    await proto.connect(pipe);
    const addresses = sumsProgressAddresses();
    const progress: Array<{ cur: number; max: number; stage: string }> = [];
    await (
      proto as unknown as {
        readSums: (
          addresses: number[],
          signal?: AbortSignal,
          progress?: {
            onProgress?: (p: { cur: number; max: number; stage: string }) => void;
            stage?: string;
          },
        ) => Promise<unknown>;
      }
    ).readSums(addresses, undefined, {
      stage: BLOCK_CHECKSUMS_STAGE,
      onProgress: (p) => progress.push({ cur: p.cur, max: p.max, stage: p.stage }),
    });
    const max = addresses.length;
    expect(max).toBe(48);
    expect(progress.map((row) => row.cur)).toEqual([16, 32, 48]);
    expect(progress.every((row) => row.max === max && row.stage === BLOCK_CHECKSUMS_STAGE)).toBe(
      true,
    );
  });

  it('pauses between SUMS runs but not after the last', async () => {
    const pipe = new SumsOrderPipe(0xff);
    const pauseCalls: number[] = [];
    const pause = async (ms: number): Promise<void> => {
      pauseCalls.push(ms);
      pipe.order.push('pause');
    };
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD, { pause });
    await proto.connect(pipe);
    await (
      proto as unknown as {
        readSums: (addresses: number[], signal?: AbortSignal) => Promise<Map<number, unknown>>;
      }
    ).readSums(threeSumsRunAddresses());
    expect(pauseCalls).toEqual([RADIOFOUNDRY_SUMS_PAUSE_MS, RADIOFOUNDRY_SUMS_PAUSE_MS]);
    expect(pipe.order).toEqual(['sums', 'pause', 'sums', 'pause', 'sums']);
  });

  it('stops when aborted during the pause', async () => {
    const pipe = new ScriptedPipe(0xff);
    const controller = new AbortController();
    let pauseCount = 0;
    const pause = async (_ms: number, signal?: AbortSignal): Promise<void> => {
      void signal;
      pauseCount += 1;
      controller.abort();
    };
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD, { pause });
    await proto.connect(pipe);
    const sumsBefore = requestOps(pipe).filter((op) => op === OP_SUMS).length;
    await expect(
      (
        proto as unknown as {
          readSums: (addresses: number[], signal?: AbortSignal) => Promise<unknown>;
        }
      ).readSums(threeSumsRunAddresses(), controller.signal),
    ).rejects.toThrow('Radio I/O operation was aborted.');
    expect(pauseCount).toBe(1);
    const sumsAfter = requestOps(pipe).filter((op) => op === OP_SUMS).length;
    expect(sumsAfter).toBe(sumsBefore + 1);
  });

  it('one SUMS run needs no pause', async () => {
    const pipe = new ScriptedPipe(0xff);
    const pauseCalls: number[] = [];
    const pause = async (ms: number): Promise<void> => {
      pauseCalls.push(ms);
    };
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD, { pause });
    await proto.connect(pipe);
    const addresses = Array.from({ length: 16 }, (_, index) => index * BLOCK_SIZE);
    await (
      proto as unknown as {
        readSums: (addresses: number[], signal?: AbortSignal) => Promise<unknown>;
      }
    ).readSums(addresses);
    expect(pauseCalls).toHaveLength(0);
    expect(requestOps(pipe).filter((op) => op === OP_SUMS)).toHaveLength(1);
  });
});

describe('RadioFoundry pre-write read without whole-block READ', () => {
  it('sends no READ frames for fully owned area-2 blocks', async () => {
    const pipe = new ScriptedPipe(0xff);
    const source = area2ArmedSource(3, 0x11);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    proto.armWriteSource(source);
    const area2Addrs = new Set(
      dmrIdDatabaseArea2Blocks(
        source.area2!.length,
        DM32UV_RADIOFOUNDRY_CABLE_BOARD.limits.IMAGE_END,
      ),
    );
    for (const addr of area2Addrs) pipe.block(addr).fill(0x5a);
    const framesBefore = pipe.writes.length;
    await proto.download({ progressStage: PRE_WRITE_STAGE });
    const reads = pipe.writes
      .slice(framesBefore)
      .map((frame) => decodeDebugFrame(frame))
      .filter((frame) => frame.payload[0] === OP_READ)
      .map((frame) => u32(frame.payload, 1));
    expect(reads.some((addr) => area2Addrs.has(addr))).toBe(false);
  });

  it('does not write an area-2 block whose CRC already matches', async () => {
    const source = area2ArmedSource(1, 0x22);
    const want = wantedArea2Block(source, DMR_ID_DATABASE_AREA2_ADDRESS);
    const pipe = new ScriptedPipe(0xff);
    pipe.block(DMR_ID_DATABASE_AREA2_ADDRESS).set(want);
    await uploadSource(pipe, source);
    expect(writtenBlockAddresses(pipe)).not.toContain(DMR_ID_DATABASE_AREA2_ADDRESS);
  });

  it('writes an area-2 block when the wanted CRC differs', async () => {
    const source = area2ArmedSource(1, 0x33);
    const pipe = new ScriptedPipe(0x00);
    pipe.block(DMR_ID_DATABASE_AREA2_ADDRESS).fill(0x00);
    await uploadSource(pipe, source);
    expect(writtenBlockAddresses(pipe)).toContain(DMR_ID_DATABASE_AREA2_ADDRESS);
    expect(pipe.block(DMR_ID_DATABASE_AREA2_ADDRESS)[0]).toBe(0x33);
  });

  it('still READs a partly-owned codeplug block', async () => {
    const bytes = new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE).fill(0xff);
    const owned = new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE);
    bytes[0x10] = 0xaa;
    owned[0x10] = 1;
    const source: RadioFoundryWriteSource = { bytes, owned, warnings: [] };
    const pipe = new ScriptedPipe(0x5b);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    proto.armWriteSource(source);
    await proto.download({ progressStage: PRE_WRITE_STAGE });
    expect(readWireAddresses(pipe)).toContain(0);
  });

  it('READs every non-blank block on a plain connect read', async () => {
    const pipe = new ScriptedPipe(0x5c);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    await proto.download({});
    const reads = new Set(readWireAddresses(pipe));
    for (const addr of servedBlockAddresses()) {
      if (!isBlank(pipe.block(addr))) expect(reads).toContain(addr);
    }
  });
});

describe('RadioFoundry read helpers', () => {
  it('readImageBlocks skips READ for blank blocks and leaves hasReadImage false', async () => {
    const pipe = new ScriptedPipe(0xff);
    pipe.block(0).fill(0x5a);
    const pause = async (): Promise<void> => {};
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD, { pause });
    await proto.connect(pipe);
    const opsBefore = requestOps(pipe).length;
    const blocks = await proto.readImageBlocks([0, BLOCK_SIZE], { stage: 'Debug' });
    expect(blocks.get(0)?.blank).toBe(false);
    expect(blocks.get(BLOCK_SIZE)?.blank).toBe(true);
    expect([...blocks.get(0)!.bytes.subarray(0, 4)]).toEqual([0x5a, 0x5a, 0x5a, 0x5a]);
    const downloadOps = requestOps(pipe).slice(opsBefore);
    expect(downloadOps.filter((op) => op === OP_READ).length).toBeGreaterThan(0);
    expect(downloadOps.some((op) => op === OP_READ)).toBe(true);
    expect(proto.hasReadImage()).toBe(false);
  });

  it('readImageBlocks fails when a block checksum does not match', async () => {
    const pipe = new ScriptedPipe(0x5a);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD, {
      pause: async () => {},
    });
    await proto.connect(pipe);
    const inner = proto as unknown as {
      readSums: (addresses: number[]) => Promise<Map<number, { crc: number; blank: boolean }>>;
    };
    const realReadSums = inner.readSums.bind(proto);
    inner.readSums = async (addresses) => {
      const sums = await realReadSums(addresses);
      const entry = sums.get(0)!;
      sums.set(0, { ...entry, crc: entry.crc ^ 0xfffffff });
      return sums;
    };
    await expect(proto.readImageBlocks([0])).rejects.toThrow(
      /checksum does not match the radio|did not decode to the radio's checksum|checksum changed while it was being read/,
    );
  });

  it('readImageBlocks paces SUMS like other callers', async () => {
    const pipe = new ScriptedPipe(0xff);
    const pauseCalls: number[] = [];
    const pause = async (ms: number): Promise<void> => {
      pauseCalls.push(ms);
    };
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD, { pause });
    await proto.connect(pipe);
    await proto.readImageBlocks(threeSumsRunAddresses(), { stage: 'Debug' });
    expect(pauseCalls).toEqual([RADIOFOUNDRY_SUMS_PAUSE_MS, RADIOFOUNDRY_SUMS_PAUSE_MS]);
  });

  it('download sends the same request ops as before readImageBlocks', async () => {
    const captureOps = async (): Promise<number[]> => {
      const pipe = new ScriptedPipe(0x5a);
      const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD, {
        pause: async () => {},
      });
      await proto.connect(pipe);
      const start = requestOps(pipe).length;
      await proto.download({});
      return requestOps(pipe).slice(start);
    };
    expect(await captureOps()).toEqual(await captureOps());
  });

  it('connectReplies exposes INFO and VERSION then clears on disconnect', async () => {
    const pipe = new ScriptedPipe(0xff);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    expect(proto.connectReplies()).toBeNull();
    expect(pipe.writes).toHaveLength(0);
    await proto.connect(pipe);
    expect(pipe.writes).toHaveLength(2);
    const replies = proto.connectReplies();
    expect(replies?.info).toEqual(infoBody());
    expect(replies?.versionText).toBe(DM32UV_VERSION_TEXT);
    await proto.disconnect();
    expect(proto.connectReplies()).toBeNull();
  });
});

describe('RadioFoundry APRS sender across cable writes', () => {
  it('clears twice without creating a live record and recovers the old sender on recreation', async () => {
    const pipe = new ScriptedPipe(0xff);
    const prior = pipe.block(0x1000);
    prior[0x588] = 65;
    prior[0x590] = 15;
    prior.set([0x52, 0x41], 0x5c6);
    const clear = radioFoundryWriteSourceFromAssembled(cableAssembled());
    await uploadSource(pipe, clear);
    const empty = new Uint8Array(64).fill(0xff);
    empty[8] = 15;
    empty.set([0x52, 0x41], 62);
    expect(pipe.block(0x1000).slice(0x588, 0x5c8)).toEqual(empty);
    await uploadSource(pipe, clear);
    expect(pipe.block(0x1000).slice(0x588, 0x5c8)).toEqual(empty);
    const source = radioFoundryWriteSourceFromAssembled({
      ...cableAssembled(),
      aprsConfiguration: newAprsConfiguration('p', 'Home'),
    });
    // Exercise the full ownership shortcut as well as the ordinary partial block.
    source.owned.fill(1, 0x1000, 0x2000);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    proto.armWriteSource(source);
    pipe.writes.length = 0;
    await proto.download({ progressStage: PRE_WRITE_STAGE });
    expect(readWireAddresses(pipe)).toContain(0x1000);
    const preview = proto.overlayWriteImage();
    expect(preview.get(0x1590, 1)[0]).toBe(15);
    expect(proto.aprsWriteFindings()).toEqual([]);
    await proto.upload(preview, {});
    expect(pipe.block(0x1000)).toEqual(preview.get(0x1000, BLOCK_SIZE));
    expect(pipe.block(0x1000)[0x588]).toBe(72);
    expect(pipe.block(0x1000).slice(0x5bf, 0x5c3)).toEqual(new Uint8Array(4));
  }, 15000);
});

describe('RadioFoundry APRS read cache', () => {
  async function armedSession() {
    const pipe = new ScriptedPipe(0xff);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD, {
      pause: async () => {},
    });
    await proto.connect(pipe);
    proto.armAssembled({
      ...cableAssembled(),
      aprsConfiguration: newAprsConfiguration('p', 'Home'),
    });
    return { pipe, proto };
  }

  it('refuses upload after a failed second read even after a settings refresh', async () => {
    const { pipe, proto } = await armedSession();
    const record = pipe.block(0x1000);
    record[0x588] = 65;
    record[0x590] = 7;
    record.set([0x53, 0x41], 0x5c6);
    const first = await proto.download({});
    expect(proto.overlayWriteImage().bytes[0x1590]).toBe(7);
    record[0x590] = 11;
    // Change the READ reply after SUMS, then restore the radio for the settings refresh.
    const write = pipe.write.bind(pipe);
    pipe.write = async (data) => {
      const { payload } = decodeDebugFrame(data);
      if (payload[0] !== OP_READ || u32(payload, 1) !== 0x1000) return write(data);
      record[0x590] = 12;
      try {
        await write(data);
      } finally {
        record[0x590] = 11;
      }
    };
    await expect(proto.download({})).rejects.toThrow(/checksum/);
    pipe.write = write;
    await proto.refreshSettingsForWrite();
    const refusal =
      'Read this radio in the current session before Write. RadioFoundry write will not start from a blank image.';
    await expect(proto.upload(first, {})).rejects.toThrow(refusal);
    expect(proto.hasReadImage()).toBe(false);
    expect(() => proto.overlayWriteImage()).toThrow(refusal);
    expect(pipe.beginModes).toEqual([]);
    expect(pipe.block(0x1000)[0x590]).toBe(11);
    await proto.download({});
    expect(proto.overlayWriteImage().bytes[0x1590]).toBe(11);
  });

  it('refuses a missing sender block in findings, preview and upload before BEGIN', async () => {
    const { pipe, proto } = await armedSession();
    const image = await proto.download({});
    // Simulate an incomplete map that a normal successful download cannot produce.
    proto['readBlocks']!.delete(0x1000);
    const refusal = 'Block 0x1000 was not read.';
    expect(() => proto.aprsWriteFindings()).toThrow(refusal);
    expect(() => proto.overlayWriteImage()).toThrow(refusal);
    await expect(proto.upload(image, {})).rejects.toThrow(refusal);
    expect(pipe.beginModes).toEqual([]);
  });

  it('accepts a checksum-confirmed blank sender block without a READ', async () => {
    const { pipe, proto } = await armedSession();
    await proto.download({ progressStage: PRE_WRITE_STAGE });
    expect(readWireAddresses(pipe)).not.toContain(0x1000);
    expect(proto.aprsWriteFindings()).toEqual([
      expect.objectContaining({
        severity: 'info',
        message: expect.stringContaining('Check the SSID'),
      }),
    ]);
    const preview = proto.overlayWriteImage();
    expect(preview.bytes[0x1590]).toBe(0);
    await proto.upload(preview, {});
    expect(pipe.block(0x1000)).toEqual(preview.get(0x1000, BLOCK_SIZE));
  });
});
