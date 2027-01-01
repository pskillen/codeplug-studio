import { describe, expect, it } from 'vitest';
import { allowLeakedD890MarkersInThisFile } from '../../test/leakedD890Marker.ts';
import { AtD890uvProtocol } from '@integrations/radio-io/radios/at-d890uv/protocol.ts';
import {
  AtD890ScriptedPipe,
  localInfoWithSerial,
  scriptAtD890Connect,
  scriptAtD890MinimalDownload,
} from '@integrations/radio-io/radios/at-d890uv/__fixtures__/scriptedPipe.ts';
import { D890_MAP } from '@integrations/radio-io/radios/at-d890uv/constants.ts';
import {
  AtD890PendingUnitsError,
  recordAtD890PendingUnits,
} from '@integrations/radio-io/radios/at-d890uv/pendingUnits.ts';
import { AT_D890_SENTINEL_EXTENTS } from '@integrations/radio-io/radios/at-d890uv/writableExtents.ts';
import { closeRadioSession } from './radioIoSession.ts';
import {
  changedRegions,
  descriptorFor,
  LIB_A,
  LIB_B,
  memoryCrc,
  snapshot,
  write,
  type Region,
} from './__fixtures__/singlePartWrite.ts';

allowLeakedD890MarkersInThisFile();

const REGIONS: readonly Region[] = [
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
class StatefulD890 extends AtD890ScriptedPipe {
  readonly cells = new Map<number, Uint8Array>();
  readonly written: number[] = [];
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
  override async write(d: Uint8Array) {
    if (d[0] === 0x57 && d.length > 20) {
      const a = ((d[1]! << 24) | (d[2]! << 16) | (d[3]! << 8) | d[4]!) >>> 0;
      this.cells.set(a, d.slice(6, 22));
      this.written.push(a);
    }
    await super.write(d);
  }
}
async function radioHoldingA(profileId: string) {
  const pipe = new StatefulD890();
  const connect = async () => {
    const radio = new AtD890uvProtocol();
    await radio.connect(pipe);
    return { descriptor: descriptorFor(profileId), pipe, radio };
  };
  const first = await connect();
  await write(first, profileId, LIB_A, { codeplug: true, contacts: true }, 'library');
  await closeRadioSession(first);
  await pipe.flush();
  pipe.written.length = 0;
  const open = () => {
    scriptAtD890Connect(pipe);
    return connect();
  };
  return { pipe, open };
}

const inIdDatabase = (address: number) => address >= 0x7000000 && address < 0x9000000;

describe.each([
  ['radio-io-at-d890uv', { library: '5058f6a8', both: '3876c394' }],
  ['radio-io-at-d890uv-mm9pdy', { library: '98f58c77', both: '4a0b48c4' }],
] as const)('%s: one part ticked', (profileId, crc) => {
  it('ID directory alone sends only the ID database', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const before = snapshot(pipe.cells);
    const run = await write(
      await open(),
      profileId,
      LIB_B,
      { codeplug: false, contacts: true },
      'directory',
    );
    expect(changedRegions(before, pipe.cells, REGIONS)).toEqual(['ID database']);
    expect(pipe.written.length).toBeGreaterThan(0);
    expect(pipe.written.every(inIdDatabase)).toBe(true);

    expect(run.review?.plan?.map((s) => s.label)).toEqual(['Digital contacts']);
    const sending = run.progress.map((p) => p.stage);
    expect(sending).toContain('Digital contacts');
    expect(sending).not.toContain('Upload');
    expect(sending).not.toContain('Preserving untouched settings');
    // Check write still compares the regions Studio never writes.
    expect(run.result.writeVerifyPending?.kept).toBeDefined();
  });

  it('ID directory and settings send the ID database and the changed setting', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const before = snapshot(pipe.cells);
    const run = await write(
      await open(),
      profileId,
      LIB_B,
      { codeplug: false, contacts: true, settings: true },
      'directory',
      {
        settingsOverrides: [{ fieldId: 'language', value: 2 }],
        beforeTransmit: async () => 'apply' as const,
      },
    );
    const settings = pipe.written.filter((a) => !inIdDatabase(a));
    expect(settings.length).toBeGreaterThan(0);
    expect(settings.every((a) => a >= 0x3500000 && a < 0x3540000)).toBe(true);
    expect(
      changedRegions(before, pipe.cells, REGIONS).filter((r) => r !== 'ID database'),
    ).toHaveLength(1);
    expect(run.review?.plan?.map((s) => s.label)).toEqual([
      'Preserving untouched settings',
      'Upload',
      'Digital contacts',
    ]);
  });

  it('ID directory alone is refused while codeplug units are pending from a stopped Write', async () => {
    const { pipe: first } = await radioHoldingA(profileId);
    // A reconnect is a new pipe: the pending check runs once per pipe.
    const pipe = new StatefulD890();
    for (const [address, cell] of first.cells) pipe.cells.set(address, cell);
    const radio = new AtD890uvProtocol();
    await radio.connect(pipe);
    recordAtD890PendingUnits('SN-TEST-0001', [0x1000000]);
    await expect(
      write(
        { descriptor: descriptorFor(profileId), pipe, radio },
        profileId,
        LIB_B,
        { codeplug: false, contacts: true },
        'directory',
      ),
    ).rejects.toThrow(AtD890PendingUnitsError);
    expect(pipe.written).toEqual([]);
  });

  it('ID directory alone sends nothing when the read fails', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const session = await open();
    session.radio.download = () => Promise.reject(new Error('read failed'));
    await expect(
      write(session, profileId, LIB_B, { codeplug: false, contacts: true }, 'directory'),
    ).rejects.toThrow('read failed');
    expect(pipe.written).toEqual([]);
  });

  it.each(['library', 'both'] as const)(
    'codeplug and contacts (%s) leave the same bytes as before the single-part fix',
    async (source) => {
      const { pipe, open } = await radioHoldingA(profileId);
      await write(await open(), profileId, LIB_B, { codeplug: true, contacts: true }, source);
      expect(memoryCrc(pipe.cells)).toBe(crc[source]);
    },
  );

  it.each([
    ['none', false],
    ['directory', true],
  ] as const)(
    'codeplug without library contacts (%s) still sends the contacts its channels call',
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
      // Channels, RX groups and the Contacts list are the same as with the library ticked.
      expect(
        changedRegions(full.pipe.cells, pipe.cells, REGIONS).filter((r) => r !== 'ID database'),
      ).toEqual([]);
    },
    30_000,
  );
});
