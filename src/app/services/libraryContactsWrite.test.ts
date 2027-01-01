/**
 * Digital contacts from the library with Codeplug not ticked, on the radios whose contacts share a
 * table with talk groups: contacts are added and updated, and nothing else of the codeplug moves.
 */
import { describe, expect, it } from 'vitest';
import { radios } from './__fixtures__/openFirmwareRadios.ts';
import {
  byteReader,
  channelView,
  channelViews,
  contactRecord,
  contactTable,
  VFO_A,
} from './__fixtures__/openFirmwareTables.ts';
import {
  changedRegions,
  LIB_A,
  LIB_B,
  snapshot,
  write,
  type Lib,
  type Region,
} from './__fixtures__/singlePartWrite.ts';

const REGIONS: readonly Region[] = [
  ['contacts', 0xa7620, 0xa7620 + 1024 * 24],
  ['ID directory', 0x50000, 0x58000],
  ['ID directory', 0xd8000, 0x1000000],
];
/** B's library, with one of A's contacts renamed in it. */
const LIBRARY: Lib = { ...LIB_B, contacts: [['PRIV-A2 NEW', 5000002], ...LIB_B.contacts] };
const CONTACTS_ONLY = { codeplug: false, contacts: true };

describe.each(radios)('$profileId', ({ profileId, holding }) => {
  it.each(['library', 'both'] as const)('%s: adds and updates contacts only', async (source) => {
    const { open, memory, sent } = await holding(LIB_A);
    const before = snapshot(memory());
    const channels = channelViews(before);
    const run = await write(await open(), profileId, LIBRARY, CONTACTS_ONLY, source);

    expect(changedRegions(before, memory(), REGIONS)).toEqual(
      source === 'both' ? ['ID directory', 'contacts'] : ['contacts'],
    );
    expect(channelViews(memory())).toEqual(channels);
    expect(contactTable(memory()).map((c) => [c.slot, c.name, c.type, c.id])).toEqual([
      [1, 'TG-A1 TS2', 0, 9001],
      [2, 'TG-A3 TS1', 0, 9003],
      [3, 'TG-A3 TS2', 0, 9003],
      [4, 'TG-A2 TS1', 0, 9002],
      [5, 'PRIV-A2 NEW', 1, 5000002],
      [6, 'PRIV-A1', 1, 5000001],
      // The build lists the contacts its channels call first.
      [7, 'PRIV-B3', 1, 6000003],
      [8, 'PRIV-B1', 1, 6000001],
      [9, 'PRIV-B2', 1, 6000002],
    ]);
    const counted = { added: 3, updated: 1, leftOut: [], removed: [] };
    expect(run.review?.contactList).toEqual(counted);
    expect(run.result.contactList).toEqual(counted);

    const planned = run.review?.plan?.map((s) => s.label);
    expect(planned).toContain('Contacts');
    for (const name of ['FLASH sectors', 'Codeplug blocks']) {
      expect(planned).not.toContain(name);
      expect(run.progress.map((p) => p.stage)).not.toContain(name);
    }
    expect(run.progress.map((p) => p.stage)).toContain('Contacts');
    expect(sent().length).toBeGreaterThan(0);
  });

  it('a new contact goes past the empty slots a VFO, a channel and an RX list name', async () => {
    const { open, memory, poke } = await holding(LIB_A);
    poke(VFO_A + 0x2e, [7, 0]);
    // The first channel's contact, and the first member of its RX list.
    poke(0x3790 + 0x2e, [8, 0]);
    poke(0xad6a0 + 16, [9, 0]);
    const calls = () => [channelView(memory(), VFO_A), ...channelViews(memory())];
    const before = calls();
    expect(before.slice(0, 2).join()).toMatch(/calls EMPTY SLOT.*calls EMPTY SLOT, hears \[EMPTY/);
    await write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library');
    expect(calls()).toEqual(before);
    expect(
      contactTable(memory())
        .slice(6)
        .map((c) => c.slot),
    ).toEqual([10, 11, 12]);
  });

  it('counts the contact that shares its number with another one', async () => {
    const { open, memory } = await holding(LIB_A);
    const contacts: Lib['contacts'] = [...LIBRARY.contacts, ['PRIV-B2 OLD', 6000002]];
    const run = await write(
      await open(),
      profileId,
      { ...LIBRARY, contacts },
      CONTACTS_ONLY,
      'library',
    );
    expect(run.result.contactList).toEqual({
      added: 3,
      updated: 1,
      leftOut: [],
      removed: [],
      skipped: { 'same-number': 1 },
    });
    expect(
      contactTable(memory())
        .filter((c) => c.id === 6000002)
        .map((c) => c.name),
    ).toEqual(['PRIV-B2']);
  });

  it('a second Write of the same library sends nothing', async () => {
    const { open, sent } = await holding(LIB_A);
    await write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library');
    const again = await write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library');
    expect(again.review?.contactList).toEqual({ added: 0, updated: 0, leftOut: [], removed: [] });
    expect(sent()).toEqual([]);
  });

  it('a full list leaves the rest out, says so before sending, and Cancel sends nothing', async () => {
    const { open, memory, poke, sent } = await holding(LIB_A);
    for (let slot = 7; slot <= 1023; slot += 1) {
      poke(0xa7620 + (slot - 1) * 24, contactRecord(`OWN ${slot}`, 1_000_000 + slot));
    }
    const before = snapshot(memory());
    await expect(
      write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library', {
        beforeTransmit: async (ctx) => {
          expect(ctx.contactList).toEqual({
            added: 1,
            updated: 1,
            leftOut: [6000001, 6000002],
            removed: [],
          });
          expect(sent()).toEqual([]);
          throw new Error('cancelled at Review');
        },
      }),
    ).rejects.toThrow('cancelled at Review');
    expect(changedRegions(before, memory(), REGIONS)).toEqual([]);
  });

  it('after a cancelled Write of everything, contacts alone go by the channels really on the radio', async () => {
    const { open, memory, poke } = await holding(LIB_A);
    // Channel 60 names an empty slot.
    const byteAt = byteReader(memory());
    poke(
      0x4478,
      Array.from({ length: 56 }, (_, i) => byteAt(0x3790 + i)),
    );
    poke(0x4478 + 0x2e, [7, 0]);
    poke(0x3780 + 7, [0x08]);
    // So many channels that a Write of everything doesn't have to read channel 60's block.
    const many: Lib = { ...LIB_B, calls: Array.from({ length: 120 }, () => 'TG-B1') };
    const session = await open();
    await expect(
      write(session, profileId, many, { codeplug: true, contacts: true }, 'library', {
        beforeTransmit: () => Promise.reject(new Error('cancelled')),
      }),
    ).rejects.toThrow('cancelled');
    await write(session, profileId, LIBRARY, CONTACTS_ONLY, 'library');
    expect(contactTable(memory()).map((c) => c.slot)).toEqual([1, 2, 3, 4, 5, 6, 8, 9, 10]);
  });

  it('a failed read sends nothing', async () => {
    const { open, memory } = await holding(LIB_A);
    const before = snapshot(memory());
    const session = await open();
    session.radio.download = () => Promise.reject(new Error('read failed'));
    await expect(write(session, profileId, LIBRARY, CONTACTS_ONLY, 'library')).rejects.toThrow(
      'read failed',
    );
    expect(changedRegions(before, memory(), REGIONS)).toEqual([]);
  });

  it('stops when the radio no longer matches what Review counted', async () => {
    const { open, memory, poke } = await holding(LIB_A);
    let changed = snapshot(memory());
    await expect(
      write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library', {
        beforeTransmit: async () => {
          poke(0xa7620 + 6 * 24, contactRecord('ADDED', 6_000_001));
          changed = snapshot(memory());
        },
      }),
    ).rejects.toMatchObject({
      sent: 'nothing-sent',
      message: expect.stringContaining('contacts changed after Studio read them'),
    });
    expect(changedRegions(changed, memory(), REGIONS)).toEqual([]);
  });

  it('a contact added on the radio while Review is open stays, and the new ones go elsewhere', async () => {
    const { open, memory, poke } = await holding(LIB_A);
    await write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library', {
      beforeTransmit: async () => poke(0xa7620 + 6 * 24, contactRecord('LATE', 1_999_999)),
    });
    expect(
      contactTable(memory())
        .slice(6)
        .map((c) => [c.slot, c.name]),
    ).toEqual([
      [7, 'LATE'],
      [8, 'PRIV-B3'],
      [9, 'PRIV-B1'],
      [10, 'PRIV-B2'],
    ]);
  });

  it('a contact renamed on the radio while Review is open keeps its new name', async () => {
    const { open, memory, poke } = await holding(LIB_A);
    await write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library', {
      // Library B does not have this one.
      beforeTransmit: async () => poke(0xa7620 + 5 * 24, contactRecord('NEW NAME', 5000001)),
    });
    const names = contactTable(memory()).map((c) => c.name);
    expect(names).toContain('NEW NAME');
    expect(names).toContain('PRIV-B3');
  });
});
