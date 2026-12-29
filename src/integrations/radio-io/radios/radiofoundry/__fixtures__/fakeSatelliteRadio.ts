/** A RadioFoundry radio that answers the debug-link SATELLITE command (synthetic, no radio data). */
import { crc32Ieee } from '../../../kit/checksums.ts';
import { decodeDebugFrame, encodeDebugFrame } from '../../../kit/codecs/radioFoundryDebugLink.ts';
import { RadioTimeoutError } from '../../../kit/errors.ts';
import type { BytePipe } from '../../../types.ts';
import type { RadioFoundrySatelliteProfile } from '@core/radios/radiofoundry/satelliteCapability.ts';
import { CODEPLUG_COMMAND, OP_INFO, PHYSICAL_CODEPLUG_BASE } from '../constants.ts';
import {
  radioFoundryTleEpochSeconds,
  SAT_OP_ABORT,
  SAT_OP_COMMIT,
  SAT_OP_DATA,
  SAT_OP_INFO,
  SAT_OP_LIST,
  SAT_OP_PROFILE_STAGE_CHUNK,
  SAT_OP_PROFILE_VALUES_GET,
  SAT_OP_REPLACE_BEGIN,
  SATELLITE_COMMAND,
  type RadioFoundrySatelliteRecord,
} from '../satellite.ts';

const CODEPLUG_REPLY = CODEPLUG_COMMAND | 0x80;
const SAT_REPLY = SATELLITE_COMMAND | 0x80;

const DM32UV_VERSION_TEXT =
  'proto=1\ngit=454a5b76\ngit_time=1795365604\nsource=official\nboard=DM-32UV\nfeatures=\n';

function writeU32(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function infoBody(): Uint8Array {
  const body = new Uint8Array(26);
  body[0] = 1;
  body[1] = 0x02;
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

function u32(buf: Uint8Array, off: number): number {
  return (buf[off]! | (buf[off + 1]! << 8) | (buf[off + 2]! << 16) | (buf[off + 3]! << 24)) >>> 0;
}

function u16(buf: Uint8Array, off: number): number {
  return buf[off]! | (buf[off + 1]! << 8);
}

export class FakeSatelliteRadio implements BytePipe {
  readonly ops: { command: number; op: number }[] = [];
  private pending = new Uint8Array(0);
  private silent = false;

  protocol = 7;
  capacity = 10;
  installed = 0;
  versionText = DM32UV_VERSION_TEXT;

  fixedStatus = new Map<number, number>();
  busyCounts = new Map<number, number>();
  dataBadOffset = false;
  profileStageStatus = 0;
  commitStatus = 0;
  listWrongEpoch = false;
  /** This op is carried out, but its answer never arrives. */
  silentOp: number | null = null;
  /** Called with each SATELLITE op before the radio acts on it. */
  onOp: ((op: number) => void) | null = null;
  private committed = false;

  inventory: RadioFoundrySatelliteRecord[] = [];
  private profiles = new Map<number, RadioFoundrySatelliteProfile>();
  private txnId: number | null = null;
  private stream = new Uint8Array(0);
  private streamOffset = 0;
  private stagedProfiles: RadioFoundrySatelliteProfile[] = [];

  async write(data: Uint8Array): Promise<void> {
    const frame = decodeDebugFrame(data);
    if (frame.command === 0x02) {
      const text = new TextEncoder().encode(this.versionText);
      this.enqueue(encodeDebugFrame(0x82, frame.seq, Uint8Array.from([0, ...text])));
      return;
    }
    if (frame.command === CODEPLUG_COMMAND) {
      const op = frame.payload[0]!;
      this.ops.push({ command: CODEPLUG_COMMAND, op });
      if (op === OP_INFO) {
        this.enqueue(satPayload(0, infoBody(), frame.seq, CODEPLUG_REPLY));
      }
      return;
    }
    if (frame.command !== SATELLITE_COMMAND) return;
    const op = frame.payload[0]!;
    const args = frame.payload.subarray(1);
    this.ops.push({ command: SATELLITE_COMMAND, op });
    this.onOp?.(op);
    this.silent = op === this.silentOp;

    const busy = this.busyCounts.get(op) ?? 0;
    if (busy > 0) {
      this.busyCounts.set(op, busy - 1);
      this.enqueue(satPayload(3, new Uint8Array(0), frame.seq, SAT_REPLY));
      return;
    }

    const fixed = this.fixedStatus.get(op);
    if (fixed !== undefined) {
      this.enqueue(satPayload(fixed, new Uint8Array(0), frame.seq, SAT_REPLY));
      return;
    }

    if (op === SAT_OP_INFO) {
      const body = new Uint8Array(5);
      body[0] = this.protocol;
      body[1] = this.capacity & 0xff;
      body[2] = (this.capacity >> 8) & 0xff;
      body[3] = this.installed & 0xff;
      body[4] = (this.installed >> 8) & 0xff;
      this.enqueue(satPayload(0, body, frame.seq, SAT_REPLY));
      return;
    }

    if (op === SAT_OP_LIST) {
      const start = u16(args, 0);
      const slice = this.inventory.slice(start, start + 10);
      const body = new Uint8Array(1 + slice.length * 8);
      body[0] = slice.length;
      for (let i = 0; i < slice.length; i += 1) {
        const rec = slice[i]!;
        const off = 1 + i * 8;
        body[off] = rec.catalogId & 0xff;
        body[off + 1] = (rec.catalogId >>> 8) & 0xff;
        body[off + 2] = (rec.catalogId >>> 16) & 0xff;
        body[off + 3] = (rec.catalogId >>> 24) & 0xff;
        let epoch = radioFoundryTleEpochSeconds(rec.line1) ?? 0;
        if (this.listWrongEpoch && this.committed) epoch += 1;
        body[off + 4] = epoch & 0xff;
        body[off + 5] = (epoch >>> 8) & 0xff;
        body[off + 6] = (epoch >>> 16) & 0xff;
        body[off + 7] = (epoch >>> 24) & 0xff;
      }
      this.enqueue(satPayload(0, body, frame.seq, SAT_REPLY));
      return;
    }

    if (op === SAT_OP_REPLACE_BEGIN) {
      this.stream = new Uint8Array(0);
      this.streamOffset = 0;
      this.stagedProfiles = [];
      this.txnId = 0x0102;
      this.enqueue(
        satPayload(
          0,
          new Uint8Array([this.txnId & 0xff, (this.txnId >> 8) & 0xff]),
          frame.seq,
          SAT_REPLY,
        ),
      );
      return;
    }

    if (op === SAT_OP_DATA) {
      const off = u16(args, 2);
      const chunk = args.subarray(4);
      if (off !== this.streamOffset) {
        this.enqueue(satPayload(2, new Uint8Array(0), frame.seq, SAT_REPLY));
        return;
      }
      const next = new Uint8Array(this.stream.length + chunk.length);
      next.set(this.stream, 0);
      next.set(chunk, this.stream.length);
      this.stream = next;
      this.streamOffset = off + chunk.length;
      let nextOff = this.streamOffset;
      if (this.dataBadOffset) nextOff -= 1;
      const body = new Uint8Array(2);
      body[0] = nextOff & 0xff;
      body[1] = (nextOff >> 8) & 0xff;
      this.enqueue(satPayload(0, body, frame.seq, SAT_REPLY));
      return;
    }

    if (op === SAT_OP_PROFILE_STAGE_CHUNK) {
      if (this.profileStageStatus !== 0) {
        this.enqueue(satPayload(this.profileStageStatus, new Uint8Array(0), frame.seq, SAT_REPLY));
        return;
      }
      const count = args[4]!;
      let o = 5;
      for (let i = 0; i < count; i += 1) {
        this.stagedProfiles.push({
          catalogId: u32(args, o),
          rxHz: u32(args, o + 4),
          txHz: u32(args, o + 8),
          toneTenths: u16(args, o + 12),
        });
        o += 14;
      }
      this.enqueue(satPayload(0, new Uint8Array(0), frame.seq, SAT_REPLY));
      return;
    }

    if (op === SAT_OP_COMMIT) {
      if (this.commitStatus !== 0) {
        this.enqueue(satPayload(this.commitStatus, new Uint8Array(0), frame.seq, SAT_REPLY));
        return;
      }
      const crc = u32(args, 2);
      if (crc !== crc32Ieee(this.stream)) {
        this.enqueue(satPayload(2, new Uint8Array(0), frame.seq, SAT_REPLY));
        return;
      }
      this.inventory = parseRecordsFromStream(this.stream);
      this.installed = this.inventory.length;
      this.profiles = new Map(this.stagedProfiles.map((p) => [p.catalogId, p]));
      this.committed = true;
      this.enqueue(satPayload(0, new Uint8Array(0), frame.seq, SAT_REPLY));
      return;
    }

    if (op === SAT_OP_ABORT) {
      this.txnId = null;
      this.stream = new Uint8Array(0);
      this.enqueue(satPayload(0, new Uint8Array(0), frame.seq, SAT_REPLY));
      return;
    }

    if (op === SAT_OP_PROFILE_VALUES_GET) {
      const sorted = [...this.profiles.values()].sort((a, b) => a.catalogId - b.catalogId);
      const body = new Uint8Array(1 + sorted.length * 14);
      body[0] = sorted.length;
      let off = 1;
      for (const p of sorted) {
        body[off] = p.catalogId & 0xff;
        body[off + 1] = (p.catalogId >>> 8) & 0xff;
        body[off + 2] = (p.catalogId >>> 16) & 0xff;
        body[off + 3] = (p.catalogId >>> 24) & 0xff;
        body[off + 4] = p.rxHz & 0xff;
        body[off + 5] = (p.rxHz >>> 8) & 0xff;
        body[off + 6] = (p.rxHz >>> 16) & 0xff;
        body[off + 7] = (p.rxHz >>> 24) & 0xff;
        body[off + 8] = p.txHz & 0xff;
        body[off + 9] = (p.txHz >>> 8) & 0xff;
        body[off + 10] = (p.txHz >>> 16) & 0xff;
        body[off + 11] = (p.txHz >>> 24) & 0xff;
        body[off + 12] = p.toneTenths & 0xff;
        body[off + 13] = (p.toneTenths >> 8) & 0xff;
        off += 14;
      }
      this.enqueue(satPayload(0, body, frame.seq, SAT_REPLY));
      return;
    }

    this.enqueue(satPayload(1, new Uint8Array(0), frame.seq, SAT_REPLY));
  }

  async readExact(n: number): Promise<Uint8Array> {
    if (this.pending.length < n) throw new RadioTimeoutError();
    const out = this.pending.slice(0, n);
    this.pending = this.pending.slice(n);
    return out;
  }

  async close(): Promise<void> {}

  private enqueue(frame: Uint8Array): void {
    if (this.silent) return;
    const next = new Uint8Array(this.pending.length + frame.length);
    next.set(this.pending, 0);
    next.set(frame, this.pending.length);
    this.pending = next;
  }
}

function satPayload(status: number, body: Uint8Array, seq: number, replyCmd: number): Uint8Array {
  const payload = new Uint8Array(1 + body.length);
  payload[0] = status;
  payload.set(body, 1);
  return encodeDebugFrame(replyCmd, seq, payload);
}

function parseRecordsFromStream(stream: Uint8Array): RadioFoundrySatelliteRecord[] {
  const out: RadioFoundrySatelliteRecord[] = [];
  let o = 0;
  while (o < stream.length) {
    const catalogId = u32(stream, o);
    const nameLen = stream[o + 4]!;
    const name = new TextDecoder().decode(stream.subarray(o + 5, o + 5 + nameLen));
    const l1 = new TextDecoder().decode(stream.subarray(o + 5 + nameLen, o + 5 + nameLen + 69));
    const l2 = new TextDecoder().decode(
      stream.subarray(o + 5 + nameLen + 69, o + 5 + nameLen + 138),
    );
    out.push({ catalogId, name, line1: l1, line2: l2 });
    o += 5 + nameLen + 138;
  }
  return out;
}
