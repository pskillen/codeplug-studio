/** An AT-D890UV with memory, for Write tests that compare what is on the radio before and after. */
import {
  AtD890ScriptedPipe,
  localInfoWithSerial,
  scriptAtD890Connect,
  scriptAtD890MinimalDownload,
} from '@integrations/radio-io/radios/at-d890uv/__fixtures__/scriptedPipe.ts';
import { AT_D890_LIMITS, D890_MAP } from '@integrations/radio-io/radios/at-d890uv/constants.ts';
import { talkgroupAddress } from '@integrations/radio-io/radios/at-d890uv/memory.ts';
import {
  MM9PDY_SETTINGS_STORE_LENGTH,
  MM9PDY_SETTINGS_STORE_VERSION,
  MM9PDY_STORE_NXDN_ENABLED_OFFSET,
} from '@integrations/radio-io/radios/at-d890uv/mm9pdySettingsStore.ts';
import { AtD890uvProtocol } from '@integrations/radio-io/radios/at-d890uv/protocol.ts';
import { AT_D890_SENTINEL_EXTENTS } from '@integrations/radio-io/radios/at-d890uv/writableExtents.ts';
import { closeRadioSession } from '../radioIoSession.ts';
import { descriptorFor, LIB_A, write, type Lib, type Region } from './singlePartWrite.ts';

export const REGIONS: readonly Region[] = [
  ['channels', 0x1000000, 0x2000000],
  ['zone channel lists', 0x2000000, 0x2100000],
  ['scan lists', 0x2100000, 0x2200000],
  ['channel bitmap', 0x3482a00, 0x3482c00],
  ['zone bitmap', 0x3482c00, 0x3482c40],
  ['radio-ID bitmap', 0x3482c40, 0x3482c60],
  ['scan-list bitmap', 0x3482c60, 0x3482c80],
  ['zone A/B channel', 0x3500400, 0x3500800],
  ['optional settings', 0x3500000, 0x3501000],
  ['APRS', 0x3501000, 0x3502000],
  ['zone names', 0x3600000, 0x3680000],
  ['radio IDs', 0x3680000, 0x3684000],
  ['master ID', 0x3684000, 0x3685000],
  ['RX-group bitmap', 0x3701510, 0x3701540],
  ['RX groups', 0x3780000, 0x3800000],
  ['AM air', 0x3880000, 0x3900000],
  ['Contacts list position', 0x3900000, 0x3980000],
  ['Contacts list bitmap', 0x3980000, 0x3a00000],
  ['Contacts list', 0x3a00000, 0x3f00000],
  ['Contacts list order', 0x3f00000, 0x4000000],
  ['ID database', 0x7000000, 0x9000000],
];

/** An AT-D890UV that remembers the W frames it is sent. */
export class StatefulD890 extends AtD890ScriptedPipe {
  readonly cells = new Map<number, Uint8Array>();
  readonly written: number[] = [];
  /** Every read and write frame since {@link watch}, in the order the radio saw them. */
  readonly frames: { kind: 'R' | 'W'; address: number }[] = [];
  /** Blank a whole 256 KiB unit at the first W into it, as the radio's flash does. */
  erases = false;
  private entered = new Set<number>();
  private base: (a: number, n: number) => Uint8Array | null;
  constructor() {
    super();
    scriptAtD890MinimalDownload(this);
    this.base = this.readResponder!;
    const plant = (a: number, d: Uint8Array) => {
      for (let i = 0; i < d.length; i += 16) this.cells.set(a + i, d.slice(i, i + 16));
    };
    for (const e of AT_D890_SENTINEL_EXTENTS) {
      const cell = new Uint8Array(16).fill(0xff);
      cell[0] = 0;
      this.cells.set(e.start & ~15, cell);
    }
    plant(D890_MAP.LocalInfo, localInfoWithSerial('SN-TEST-0001'));
    this.readResponder = (a, n) => (a === D890_MAP.LocalInfo && n > 0xf0 ? null : this.peek(a, n));
    this.autoAckWrites = true;
  }
  peek(a: number, n: number): Uint8Array {
    const out = this.base(a, n)!.slice();
    for (let i = 0; i < n; i += 1) {
      const cell = this.cells.get((a + i) & ~15);
      if (cell) out[i] = cell[(a + i) & 15] ?? 0xff;
    }
    return out;
  }
  /** Forget what was sent so far: the next frames belong to the Write under test. */
  watch() {
    this.written.length = 0;
    this.frames.length = 0;
    this.entered.clear();
  }
  override async write(d: Uint8Array) {
    const address = ((d[1]! << 24) | (d[2]! << 16) | (d[3]! << 8) | d[4]!) >>> 0;
    if (d[0] === 0x52 && d.length >= 6) this.frames.push({ kind: 'R', address });
    if (d[0] === 0x57 && d.length > 20) {
      const unit = address & ~0x3ffff;
      if (this.erases && !this.entered.has(unit)) {
        for (const at of this.cells.keys()) {
          if ((at & ~0x3ffff) === unit) this.cells.set(at, new Uint8Array(16).fill(0xff));
        }
      }
      this.entered.add(unit);
      this.cells.set(address, d.slice(6, 22));
      this.written.push(address);
      this.frames.push({ kind: 'W', address });
    }
    await super.write(d);
  }
}

export async function radioHoldingA(profileId: string) {
  return radioHolding(profileId, LIB_A);
}

/** A radio written from `lib`, and a way to open the next session with it. */
export async function radioHolding(profileId: string, lib: Lib) {
  const pipe = new StatefulD890();
  const connect = async () => {
    const radio = new AtD890uvProtocol();
    await radio.connect(pipe);
    return { descriptor: descriptorFor(profileId), pipe, radio };
  };
  const first = await connect();
  await write(first, profileId, lib, { codeplug: true, contacts: true }, 'library');
  await closeRadioSession(first);
  await pipe.flush();
  pipe.watch();
  const open = () => {
    scriptAtD890Connect(pipe);
    return connect();
  };
  return { pipe, open };
}

const u32 = (b: Uint8Array, at: number) =>
  (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;

/** The whole order table up to its first empty entry, as [key, slot]. */
export function orderTable(pipe: StatefulD890): [number, number][] {
  const bytes = pipe.peek(D890_MAP.TalkgroupOrder, 0x40000);
  const out: [number, number][] = [];
  for (let at = 0; u32(bytes, at) !== 0xffffffff; at += 8)
    out.push([u32(bytes, at), u32(bytes, at + 4)]);
  return out;
}

/** Change bytes on the radio behind the app's back. */
export function poke(pipe: StatefulD890, address: number, bytes: Uint8Array) {
  bytes.forEach((byte, i) => {
    const at = address + i;
    const cell = pipe.peek(at & ~15, 16);
    cell[at & 15] = byte;
    pipe.cells.set(at & ~15, cell);
  });
}

/** Turn NXDN on in an MM9PDY radio's settings record. */
export function enableNxdn(pipe: StatefulD890) {
  const record = new Uint8Array(MM9PDY_SETTINGS_STORE_LENGTH);
  record.set([0x4d, 0x36, MM9PDY_SETTINGS_STORE_VERSION]);
  record[MM9PDY_STORE_NXDN_ENABLED_OFFSET] = 1;
  record[31] = record.reduce((sum, b) => sum + b, 0);
  poke(pipe, D890_MAP.SettingsStore, record);
}

/** Delete records the way a radio does: the bitmap bit goes, the record's bytes stay. */
export function freeSlots(pipe: StatefulD890, slots: readonly number[]) {
  for (const slot of slots) {
    const at = D890_MAP.TalkgroupSet + (slot >> 3);
    poke(
      pipe,
      at,
      pipe.peek(at, 1).map((b) => b | (1 << (slot & 7))),
    );
  }
}

/** The position table with one row per entry of `rows`, blank after. */
export function setPositionTable(pipe: StatefulD890, rows: readonly number[]) {
  const table = new Uint8Array(10_000 * 4).fill(0xff);
  new Uint32Array(table.buffer).set(rows);
  for (let at = 0; at < table.length; at += 16)
    pipe.cells.set(D890_MAP.TalkgroupPosition + at, table.slice(at, at + 16));
}

/**
 * The rows the radio shows under Contacts, by slot: it counts the entries before the first blank one
 * in the position table, and row `n` is the record that entry `n` names, used or not.
 */
export function shownSlots(pipe: StatefulD890): number[] {
  const table = pipe.peek(D890_MAP.TalkgroupPosition, 10_000 * 4);
  const rows: number[] = [];
  for (let at = 0; at < table.length && u32(table, at) !== 0xffffffff; at += 4)
    rows.push(u32(table, at));
  return rows;
}

/** [slot, name, call type, ID] of every record the bitmap marks as used. */
export function contactList(pipe: StatefulD890): [number, string, number, number][] {
  const set = pipe.peek(D890_MAP.TalkgroupSet, 0x4f0);
  const out: [number, string, number, number][] = [];
  for (let slot = 0; slot < 10_000; slot += 1) {
    if ((set[slot >> 3]! >> (slot & 7)) & 1) continue;
    const r = pipe.peek(talkgroupAddress(slot), AT_D890_LIMITS.TALKGROUP_RECORD_SIZE);
    const name = new TextDecoder('utf-16le').decode(r.slice(6, 0x26)).split('\0')[0]!;
    const id = [...r.slice(2, 6)].map((b) => b.toString(16).padStart(2, '0')).join('');
    out.push([slot, name, r[0]!, Number(id)]);
  }
  return out;
}
