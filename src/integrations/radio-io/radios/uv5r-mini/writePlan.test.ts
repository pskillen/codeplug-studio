import { describe, expect, it } from 'vitest';
import type { BytePipe, RadioLink } from '../../types.ts';
import {
  RADIO_BACKUP_FORMAT,
  RADIO_BACKUP_VERSION,
  type RadioBackupManifestV1,
  type RadioBackupRegionV1,
} from '../../backup/types.ts';
import { fakeMagicReply } from '../uv17pro-family/magicReplyTestKit.ts';
import { PROGRAM_RW_ACK } from '../../kit/codecs/programRw.ts';
import { createMemoryMap } from '../../kit/memoryMap.ts';
import { UV5R_MINI_LAYOUT as layout } from '../uv17pro-family/layout.ts';
import { Uv17ProProtocol, type Uv17ProExtraUploadFrames } from '../uv17pro-family/protocol.ts';
import { Uv5rMiniProtocol } from './protocol.ts';
import { uv17ProBackupMemSpans } from '../uv17pro-family/backupRestoreRoles.ts';
import { UV5R_MINI_FFE0_LINK } from './bleLinks.ts';
import { Uv5rMiniWriteRefusedError } from './writeInterlock.ts';

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Fake pipe: acks ident, magics and `W` frames; records every frame. */
class FakePipe implements BytePipe {
  readonly writes: Uint8Array[] = [];
  private buf = new Uint8Array(0);

  constructor(readonly link?: RadioLink) {}

  private enqueue(chunk: Uint8Array): void {
    const next = new Uint8Array(this.buf.length + chunk.length);
    next.set(this.buf);
    next.set(chunk, this.buf.length);
    this.buf = next;
  }

  async write(data: Uint8Array): Promise<void> {
    this.writes.push(data.slice());
    if (bytesEqual(data, layout.ident)) return this.enqueue(new Uint8Array([PROGRAM_RW_ACK]));
    for (const m of [...layout.magics.read, ...layout.magics.upload]) {
      if (bytesEqual(data, m.send))
        return this.enqueue(fakeMagicReply(m.send, m.responseLen, layout.modelReplyPrefix));
    }
    if (data[0] === 0x57) this.enqueue(new Uint8Array([PROGRAM_RW_ACK]));
  }

  async readExact(n: number): Promise<Uint8Array> {
    if (this.buf.length < n) throw new Error(`FakePipe: needed ${n}, have ${this.buf.length}`);
    const out = this.buf.slice(0, n);
    this.buf = this.buf.slice(n);
    return out;
  }

  async flush(): Promise<void> {
    this.buf = new Uint8Array(0);
  }

  async close(): Promise<void> {
    /* no-op */
  }

  wFrames(): Uint8Array[] {
    return this.writes.filter((w) => w[0] === 0x57);
  }

  wAddresses(): number[] {
    return this.wFrames().map((w) => (w[1]! << 8) | w[2]!);
  }
}

function range(start: number, size: number): number[] {
  const out: number[] = [];
  for (let a = start; a < start + size; a += 0x40) out.push(a);
  return out;
}

const MEM0 = range(0x0000, 0x8040);
const MEM1 = range(0x9000, 0x40);
const MEM2 = range(0xa000, 0x1c0);

function region(id: string, address: number, byteLength: number): RadioBackupRegionV1 {
  return {
    id,
    label: id,
    address,
    byteLength,
    path: `regions/${id}.bin`,
    restoreRole: 'restorable',
  };
}

function archive(extra: RadioBackupRegionV1[] = []) {
  const regions = [
    ...uv17ProBackupMemSpans(layout).map((s) => region(s.id, s.packedOffset, s.size)),
    ...extra,
  ];
  const manifest: RadioBackupManifestV1 = {
    format: RADIO_BACKUP_FORMAT,
    version: RADIO_BACKUP_VERSION,
    capturedAt: '2026-08-13T12:00:00.000Z',
    capturedVia: 'web-serial',
    app: { buildEnv: 'test', buildVersion: '0' },
    radioModelId: layout.radioModelId,
    descriptorLabel: layout.protocolLabel,
    coverage: 'full-clone',
    imageByteLength: layout.memTotal,
    regions,
  };
  return { manifest, image: createMemoryMap(layout.memTotal) };
}

async function connected(link?: RadioLink, proto = new Uv17ProProtocol(layout)) {
  const pipe = new FakePipe(link);
  await proto.connect(pipe, { handshake: 'none' });
  pipe.writes.length = 0;
  return { pipe, proto };
}

describe('UV-5R Mini write plan', () => {
  it('Write sends exactly 521 blocks, in order, to the three allowed spans', async () => {
    const { pipe, proto } = await connected();
    await proto.upload(createMemoryMap(layout.memTotal), {});
    const addrs = pipe.wAddresses();
    expect(addrs).toHaveLength(521);
    expect(addrs).toEqual([...MEM0, ...MEM1, ...MEM2]);
    expect(addrs[0]).toBe(0x0000);
    expect(addrs[512]).toBe(0x8000);
    expect(addrs[513]).toBe(0x9000);
    expect(addrs[514]).toBe(0xa000);
    expect(addrs[520]).toBe(0xa180);
  });

  it.each([
    ['mem-0', MEM0],
    ['mem-1', MEM1],
    ['mem-2', MEM2],
    ['all', [...MEM0, ...MEM1, ...MEM2]],
  ] as const)('Restore of %s sends exactly its blocks', async (id, expected) => {
    const { pipe, proto } = await connected();
    const ids = id === 'all' ? ['mem-0', 'mem-1', 'mem-2'] : [id];
    await proto.restoreFromBackup(archive(), { regionIds: ids });
    expect(pipe.wAddresses()).toEqual(expected);
  });

  it('Restore from a manifest naming an extra region is refused before the first frame', async () => {
    const { pipe, proto } = await connected();
    const extra = [region('mem-3', 0xd000, 0x40)];
    await expect(
      proto.restoreFromBackup(archive(extra), {
        regionIds: ['mem-0', 'mem-1', 'mem-2', 'mem-3'],
      }),
    ).rejects.toThrow(/outside the write set/);
    expect(pipe.writes).toHaveLength(0);
  });

  it('a layout whose plan reaches a refused address sends no frame at all', async () => {
    const pipe = new FakePipe();
    const bad = {
      ...layout,
      memStarts: [0x0000, 0x9000, 0xd000],
      memSizes: [0x8040, 0x40, 0x40],
      memTotal: 0x80c0,
      cloneBlockCount: 515,
    };
    const proto = new Uv17ProProtocol(bad);
    await proto.connect(pipe, { handshake: 'none' });
    pipe.writes.length = 0;
    await expect(proto.upload(createMemoryMap(bad.memTotal), {})).rejects.toThrow(
      Uv5rMiniWriteRefusedError,
    );
    expect(pipe.writes).toHaveLength(0);
  });
});

const BLE: RadioLink = { kind: 'ble', spec: UV5R_MINI_FFE0_LINK };

/** Packed offset of the Wireless Cps settings byte (radio 0x9022). */
const WIRELESS_CPS_PACKED = 0x8040 + 0x22;

function steps(start: number, end: number, step: number): number[] {
  const out: number[] = [];
  for (let a = start; a < end; a += step) out.push(a);
  return out;
}

const MEM0_80 = steps(0x0000, 0x8040, 0x80);
const MEM1_80 = [0x9000];
const MEM2_80 = steps(0xa000, 0xa1c0, 0x80);

/** A synthetic image a Bluetooth Write accepts: Wireless Cps on. */
function bleImage(wirelessCps = 1) {
  const image = createMemoryMap(layout.memTotal);
  for (let i = 0; i < layout.memTotal; i++) image.bytes[i] = (i * 13 + 5) & 0xff;
  image.bytes[WIRELESS_CPS_PACKED] = wirelessCps;
  return image;
}

describe('UV-5R Mini write plan over the Bluetooth link', () => {
  it('Write sends 262 frames of 132 bytes and no 68-byte W', async () => {
    const { pipe, proto } = await connected(BLE);
    await proto.upload(bleImage(), {});
    expect(pipe.wAddresses()).toEqual([...MEM0_80, ...MEM1_80, ...MEM2_80]);
    expect(pipe.wFrames()).toHaveLength(262);
    expect(pipe.wFrames().every((w) => w.length === 132 && w[3] === 0x80)).toBe(true);
    expect(pipe.wFrames().some((w) => w.length === 68)).toBe(false);
  });

  it('without a link Write still sends 521 frames of 68 bytes', async () => {
    const { pipe, proto } = await connected();
    await proto.upload(bleImage(), {});
    expect(pipe.wAddresses()).toEqual([...MEM0, ...MEM1, ...MEM2]);
    expect(pipe.wFrames().every((w) => w.length === 68 && w[3] === 0x40)).toBe(true);
  });

  it('stages the same 521 64-byte chunks as a cable Write of the same image', async () => {
    const ble = await connected(BLE);
    await ble.proto.upload(bleImage(), {});
    const cable = await connected();
    await cable.proto.upload(bleImage(), {});
    const bleChunks = ble.proto.takeUploadStagingSnapshot()!.chunks;
    expect(bleChunks).toHaveLength(521);
    expect(bleChunks).toEqual(cable.proto.takeUploadStagingSnapshot()!.chunks);
  });

  it.each([
    ['mem-0', MEM0_80, 257],
    ['mem-1', MEM1_80, 1],
    ['mem-2', MEM2_80, 4],
  ] as const)('Restore of %s sends its 0x80 frames', async (id, expected, count) => {
    const { pipe, proto } = await connected(BLE);
    const a = archive();
    a.image.bytes[WIRELESS_CPS_PACKED] = 1;
    await proto.restoreFromBackup(a, { regionIds: [id] });
    expect(pipe.wAddresses()).toEqual(expected);
    expect(expected).toHaveLength(count);
    expect(pipe.wFrames().every((w) => w.length === 132)).toBe(true);
  });

  it('a Write that turns Wireless Cps off is refused with no frame sent (W1)', async () => {
    const { pipe, proto } = await connected(BLE);
    await expect(proto.upload(bleImage(0), {})).rejects.toThrow(/W1:/);
    expect(pipe.writes).toHaveLength(0);
  });

  it('a Restore that turns Wireless Cps off is refused with no frame sent (W1)', async () => {
    const { pipe, proto } = await connected(BLE);
    await expect(proto.restoreFromBackup(archive(), { regionIds: ['mem-1'] })).rejects.toThrow(
      /W1:/,
    );
    expect(pipe.writes).toHaveLength(0);
  });

  it('an overhang frame whose tail is not FF is refused with no frame sent (L6)', async () => {
    class HandBuilt extends Uv17ProProtocol {
      constructor() {
        super(layout);
      }
      protected override extraUploadFrames(frameBytes: number): Uv17ProExtraUploadFrames {
        const bytes = new Uint8Array(frameBytes).fill(0xff);
        bytes[0x40] = 0x00;
        return { stage: 'Hand built', frames: [{ address: 0xa180, bytes }] };
      }
    }
    const { pipe, proto } = await connected(BLE, new HandBuilt());
    await expect(proto.upload(bleImage(), {})).rejects.toThrow(/L6:/);
    expect(pipe.writes).toHaveLength(0);
  });

  it("the Mini's zone table follows the clone in 0x80 frames, header first", async () => {
    const proto = new Uv5rMiniProtocol();
    proto.setZoneIntent({ zones: [{ name: 'Zone', slotIndexes: [0] }] });
    const { pipe, proto: p } = await connected(BLE, proto);
    await p.upload(bleImage(), {});
    const addrs = pipe.wAddresses();
    const table = addrs.slice(262);
    expect(addrs.slice(0, 262)).toEqual([...MEM0_80, ...MEM1_80, ...MEM2_80]);
    expect(table[0]).toBe(0xc000);
    expect(table.every((a) => a >= 0xc000 && a < 0xd000 && a % 0x80 === 0)).toBe(true);
    expect(new Set(table).size).toBe(table.length);
    expect(pipe.wFrames().every((w) => w.length === 132)).toBe(true);
  });
});
