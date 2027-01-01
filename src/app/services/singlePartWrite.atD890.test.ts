import { describe, expect, it } from 'vitest';
import { allowLeakedD890MarkersInThisFile } from '../../test/leakedD890Marker.ts';
import { AtD890uvProtocol } from '@integrations/radio-io/radios/at-d890uv/protocol.ts';
import {
  AtD890PendingUnitsError,
  recordAtD890PendingUnits,
} from '@integrations/radio-io/radios/at-d890uv/pendingUnits.ts';
import {
  changedRegions,
  descriptorFor,
  LIB_B,
  memoryCrc,
  snapshot,
  write,
} from './__fixtures__/singlePartWrite.ts';
import { radioHoldingA, REGIONS, StatefulD890 } from './__fixtures__/statefulD890.ts';

allowLeakedD890MarkersInThisFile();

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
