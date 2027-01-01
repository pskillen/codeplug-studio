import { describe, expect, it } from 'vitest';
import { Dm32uvProtocol } from '@integrations/radio-io/radios/dm32uv/protocol.ts';
import type { BytePipe } from '@integrations/radio-io/types.ts';
import {
  changedRegions,
  descriptorFor,
  includesText,
  LIB_A,
  LIB_B,
  memoryCrc,
  snapshot,
  write,
  type Region,
} from './__fixtures__/singlePartWrite.ts';

const TAGS: [number, string][] = [
  [0x12, 'channels'],
  [0x5c, 'zones'],
  [0x11, 'scan lists'],
  [0x10, 'emergency / keys'],
  [0x04, 'settings (0x04)'],
  [0x41, 'VFO bank'],
  [0x0a, 'quick messages'],
  [0x0b, 'talk-group quick access'],
  [0x67, 'radio IDs'],
  [0x0f, 'RX groups'],
  [0x44, 'talk groups'],
  [0x06, 'analogue contacts'],
  [0x42, 'channel TX contacts'],
  [0x43, 'channel TX contacts 2048+'],
  [0x02, 'calibration'],
  [0xff, 'free 1'],
  [0xff, 'free 2'],
];
const START = 0x1000;
const END = START + TAGS.length * 0x1000 - 1;
const BOOK = 0x100000;
const BOOK_END = 0x13ffff;

/** A DM-32UV that remembers what it is sent. */
class StatefulDm32 implements BytePipe {
  readonly mem = new Map<number, Uint8Array>();
  readonly written: number[] = [];
  reportsBook = true;
  private q: number[] = [];
  constructor() {
    TAGS.forEach(([tag], i) => {
      const b = new Uint8Array(4096).fill(0xff);
      if (tag === 0x12) b.fill(0, 0, 16);
      b[0xfff] = tag;
      this.mem.set(START + i * 0x1000, b);
    });
  }
  page(a: number) {
    const k = a & ~0xfff;
    let p = this.mem.get(k);
    if (!p) this.mem.set(k, (p = new Uint8Array(4096).fill(0xff)));
    return p;
  }
  async write(d: Uint8Array) {
    const t = new TextDecoder('latin1').decode(d).split(/[\0\xff]/)[0];
    const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
    if (t === 'PSEARCH') this.q.push(6, ...new TextEncoder().encode('DP570UV'));
    else if (t === 'PASSSTA') this.q.push(0x50, 0, 0);
    else if (t === 'SYSINFO') this.q.push(6);
    else if (d[0] === 0x56) {
      const id = d[4]!;
      const body =
        id === 0x0a
          ? [...u32(START), ...u32(END)]
          : id === 0x0f && this.reportsBook
            ? [...u32(BOOK), ...u32(BOOK_END)]
            : id === 1
              ? [...new TextEncoder().encode('DM32.TEST.001\0')]
              : [];
      this.q.push(0x56, id, body.length, ...body);
    } else if (d[0] === 0xff) this.q.push(6);
    else if (d.length === 1 && d[0] === 2) this.q.push(...Array<number>(8).fill(0xff));
    else if (d.length === 1 && d[0] === 6) this.q.push(6);
    else if (d[0] === 0x52) {
      const a = d[1]! | (d[2]! << 8) | (d[3]! << 16);
      const n = d[4]! | (d[5]! << 8);
      this.q.push(0x57, ...d.subarray(1));
      for (let i = 0; i < n; i += 1) this.q.push(this.page(a + i)[(a + i) & 0xfff]!);
    } else if (d[0] === 0x57) {
      const a = d[1]! | (d[2]! << 8) | (d[3]! << 16);
      this.mem.set(a, d.slice(6));
      this.written.push(a);
      this.q.push(6);
    } else throw new Error(`unexpected frame ${d.slice(0, 8)}`);
  }
  async readExact(n: number): Promise<Uint8Array> {
    if (this.q.length < n) throw new Error(`no reply for ${n}`);
    return Uint8Array.from(this.q.splice(0, n));
  }
  async close() {}
}

const REGIONS: readonly Region[] = [
  ...TAGS.map(([, name], i): Region => [name, START + i * 0x1000, START + (i + 1) * 0x1000]),
  ['address book', BOOK, BOOK_END + 1],
];

async function radioHoldingA(profileId: string) {
  const pipe = new StatefulDm32();
  const open = async () => {
    const radio = new Dm32uvProtocol();
    await radio.connect(pipe, { settleScale: 0 });
    return { descriptor: descriptorFor(profileId), pipe, radio };
  };
  await write(await open(), profileId, LIB_A, { codeplug: true, contacts: true }, 'library');
  pipe.written.length = 0;
  return { pipe, open };
}

describe.each([
  ['radio-io-dm32uv', { library: '02c41735', both: '402d2087' }],
  ['radio-io-dm32uv-mm9pdy', { library: 'f9ed5c77', both: 'bb046bc5' }],
] as const)('%s: one part ticked', (profileId, crc) => {
  it.each([
    ['library', 3, 'PRIV-B1'],
    ['directory', 2, 'D1R'],
    ['both', 5, 'D1R'],
  ] as const)('contacts alone (%s) change only the address book', async (source, count, name) => {
    const { pipe, open } = await radioHoldingA(profileId);
    const before = snapshot(pipe.mem);
    const run = await write(
      await open(),
      profileId,
      LIB_B,
      { codeplug: false, contacts: true },
      source,
    );
    expect(changedRegions(before, pipe.mem, REGIONS)).toEqual(['address book']);
    expect(pipe.written.every((a) => a >= BOOK && a <= BOOK_END)).toBe(true);
    expect(pipe.page(BOOK)[0]).toBe(count);
    expect(includesText(new Map([[BOOK, pipe.page(BOOK)]]), name)).toBe(true);

    const read = ['Discover memory map', 'Pre-write read', 'Discover memory map'];
    expect(run.review?.plan?.map((s) => s.label)).toEqual([...read, 'Digital contacts']);
    expect(new Set(run.progress.map((p) => p.stage))).toEqual(
      new Set([...read, 'Digital contacts']),
    );
    expect(run.result.writeVerifyPending?.staging.chunks.map((c) => c.address)).toEqual(
      pipe.written,
    );
  });

  it('refuses contacts alone, having sent nothing, when the radio reports no address book', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    pipe.reportsBook = false;
    await expect(
      open().then((s) =>
        write(s, profileId, LIB_B, { codeplug: false, contacts: true }, 'library'),
      ),
    ).rejects.toThrow(/did not report where its address book is/);
    expect(pipe.written).toEqual([]);
  });

  it('contacts alone send nothing when the read fails', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const session = await open();
    session.radio.download = () => Promise.reject(new Error('read failed'));
    await expect(
      write(session, profileId, LIB_B, { codeplug: false, contacts: true }, 'library'),
    ).rejects.toThrow('read failed');
    expect(pipe.written).toEqual([]);
  });

  it.each(['library', 'both'] as const)(
    'codeplug and contacts (%s) leave the same bytes as before the single-part fix',
    async (source) => {
      const { pipe, open } = await radioHoldingA(profileId);
      await write(await open(), profileId, LIB_B, { codeplug: true, contacts: true }, source);
      expect(includesText(pipe.mem, 'PRIV-B1')).toBe(true);
      expect(memoryCrc(pipe.mem)).toBe(crc[source]);
    },
  );

  it.each([
    ['none', false],
    ['directory', true],
  ] as const)(
    'codeplug without library contacts (%s) differs from a full Write only in the address book',
    async (_, contacts) => {
      const full = await radioHoldingA(profileId);
      await write(
        await full.open(),
        profileId,
        LIB_B,
        { codeplug: true, contacts: true },
        'library',
      );
      const { pipe, open } = await radioHoldingA(profileId);
      await write(await open(), profileId, LIB_B, { codeplug: true, contacts }, 'directory');
      expect(
        changedRegions(full.pipe.mem, pipe.mem, REGIONS).filter((r) => r !== 'address book'),
      ).toEqual([]);
    },
  );
});
