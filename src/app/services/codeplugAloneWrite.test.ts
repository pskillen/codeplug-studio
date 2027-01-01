/**
 * A Write with Codeplug ticked and the library's contacts not in it: no Digital contacts, or Digital
 * contacts from the ID directory. Every channel and RX list must still reach what the build says.
 */
import { describe, expect, it } from 'vitest';
import {
  settingsIn,
  settingsSectorWith,
} from '@integrations/radio-io/radios/radiofoundry/__fixtures__/settingsSector.ts';
import { radios } from './__fixtures__/openFirmwareRadios.ts';
import {
  byteReader,
  channelView,
  channelViews,
  contactAddress,
  contactAt,
  contactRecord,
  contactTable,
  VFO_A,
  VFO_B,
} from './__fixtures__/openFirmwareTables.ts';
import {
  LIB_A,
  LIB_B,
  LIB_NXDN_ONLY,
  snapshot,
  write,
  type Chunks,
  type Lib,
} from './__fixtures__/singlePartWrite.ts';

const WITHOUT_LIBRARY_CONTACTS = [
  ['Codeplug alone', false],
  ['Codeplug and the ID directory', true],
] as const;

/**
 * Library A on a radio: 1 TG 9001 TS2, 2 TG 9003 TS1, 3 TG 9003 TS2, 4 TG 9002 TS1, 5 and 6 private.
 * A talk group has a record for each timeslot it is used on.
 */
const ALONE = { codeplug: true, contacts: false };
/** VFO A on talk group 9002 with the radio's RX list, VFO B on private contact 5000001. */
const VFOS: [number, string, number, number][] = [
  [VFO_A, 'VFO-A', 4, 1],
  [VFO_B, 'VFO-B', 6, 0],
];
const same = (a: Chunks, b: Chunks) =>
  [...b].every(([at, data]) => data.every((v, i) => v === (a.get(at)?.[i] ?? 0xff)));

describe.each(radios)('$profileId', ({ profileId, holding }) => {
  /** A radio with library A on it, whose VFOs call two of its contacts. */
  async function withVfos() {
    const radio = await holding(LIB_A);
    for (const [at, name, call, list] of VFOS) {
      radio.poke(
        at,
        [...name.padEnd(16, '\0')].map((c) => c.charCodeAt(0)),
      );
      radio.poke(at + 0x2e, [call, 0]);
      radio.poke(at + 0x2b, [list]);
    }
    return radio;
  }

  it("keeps the radio's contacts, and the VFOs call what they did", async () => {
    const { open, memory } = await withVfos();
    const vfos = VFOS.map(([at]) => channelView(memory(), at));
    expect(vfos).toEqual([
      'VFO-A calls TG 9002, hears [TG 9002, TG 9003]',
      'VFO-B calls private 5000001, hears []',
    ]);
    const run = await write(await open(), profileId, LIB_B, ALONE, 'none');
    expect(VFOS.map(([at]) => channelView(memory(), at))).toEqual(vfos);
    expect(contactAt(memory(), 6)?.id).toBe(5000001);
    expect(contactAt(memory(), 5)?.id).toBe(5000002);
    expect(channelViews(memory())).toEqual([
      'CH-B1 calls TG 7001, hears [TG 7001]',
      'CH-B2 calls private 6000003, hears [TG 7001]',
    ]);
    // A library contact that nothing calls isn't sent: Digital contacts wasn't ticked.
    expect(contactTable(memory()).some((c) => c.id === 6000001)).toBe(false);
    expect(run.review?.contactList).toEqual({
      added: 0,
      updated: 0,
      leftOut: [],
      removed: [],
      kept: 2,
      keptOtherNames: 0,
      reordered: false,
    });
  });

  it('counts the kept contacts that the library has under another name, called or not', async () => {
    const { open, memory } = await withVfos();
    const lib: Lib = {
      ...LIB_A,
      contacts: [
        ['PRIV-A1 NEW', 5000001],
        ['PRIV-A2', 5000002],
      ],
    };
    const run = await write(await open(), profileId, lib, ALONE, 'none');
    expect(run.review?.contactList).toMatchObject({ kept: 2, keptOtherNames: 1, removed: [] });
    expect(contactAt(memory(), 6)?.name).toBe('PRIV-A1');
  });

  it('counts the contacts a full radio must give up, and Cancel sends nothing', async () => {
    const { open, memory, poke } = await withVfos();
    for (let slot = 7; slot <= 1024; slot += 1) {
      poke(contactAddress(slot), contactRecord(`OWN ${slot}`, 1_000_000 + slot));
    }
    // Slots 1 and 3 come free; the VFO's list holds 2 and 4. Five new records leave three to find.
    const lib: Lib = {
      ...LIB_B,
      tgs: [
        ['TG-B1', 7001],
        ['TG-B2', 7002],
        ['TG-B3', 7003],
      ],
    };
    const before = snapshot(memory());
    const removed = [1_001_024, 1_001_023, 1_001_022];
    await expect(
      write(await open(), profileId, lib, ALONE, 'none', {
        beforeTransmit: async (ctx) => {
          expect(ctx.contactList?.removed).toEqual(removed);
          throw new Error('cancelled at Review');
        },
      }),
    ).rejects.toThrow('cancelled at Review');
    expect(same(before, memory())).toBe(true);

    const run = await write(await open(), profileId, lib, ALONE, 'none');
    expect(run.result.contactList?.removed).toEqual(removed);
    const ids = new Set(contactTable(memory()).map((c) => c.id));
    const gone = contactTable(before).filter((c) => c.type === 1 && !ids.has(c.id));
    expect(gone.map((c) => c.id).sort()).toEqual([...removed].sort());
    expect(channelViews(memory())[1]).toBe('CH-B2 calls private 6000003, hears [TG 7001]');
  });

  it('refuses, with nothing sent, when the radio has no slot it may use', async () => {
    const { open, memory, poke } = await withVfos();
    // Contacts of a kind Studio doesn't know are never given up.
    for (let slot = 1; slot <= 1024; slot += 1) {
      poke(contactAddress(slot), contactRecord(`KIND ${slot}`, slot, 0x85));
    }
    const before = snapshot(memory());
    await expect(write(await open(), profileId, LIB_B, ALONE, 'none')).rejects.toMatchObject({
      sent: 'nothing-sent',
      message: expect.stringContaining('needs more contact slots than the radio has free'),
    });
    expect(same(before, memory())).toBe(true);
  });

  it('a Write cancelled at Review does not affect the next one in the same session', async () => {
    const { open, memory } = await withVfos();
    const session = await open();
    const cancel = { beforeTransmit: () => Promise.reject(new Error('cancelled')) };
    await expect(
      write(session, profileId, LIB_B, { codeplug: true, contacts: true }, 'library', cancel),
    ).rejects.toThrow('cancelled');
    await write(session, profileId, LIB_B, ALONE, 'none');
    expect(channelView(memory(), VFO_A)).toBe('VFO-A calls TG 9002, hears [TG 9002, TG 9003]');
    expect(contactAt(memory(), 6)?.id).toBe(5000001);
  });

  it('stops when a contact Review did not count would go', async () => {
    const { open, memory, poke } = await withVfos();
    for (let slot = 7; slot <= 1022; slot += 1) {
      poke(contactAddress(slot), contactRecord(`OWN ${slot}`, 1_000_000 + slot));
    }
    let changed = snapshot(memory());
    const lib: Lib = {
      ...LIB_B,
      tgs: [
        ['TG-B1', 7001],
        ['TG-B2', 7002],
      ],
    };
    await expect(
      write(await open(), profileId, lib, ALONE, 'none', {
        beforeTransmit: async (ctx) => {
          expect(ctx.contactList?.removed).toEqual([]);
          poke(contactAddress(1024), contactRecord('LATE 1', 1_999_999));
          poke(contactAddress(1), contactRecord('LATE 2', 1_999_998));
          changed = snapshot(memory());
        },
      }),
    ).rejects.toMatchObject({ sent: 'nothing-sent' });
    expect(same(changed, memory())).toBe(true);
  });

  it.each([
    ['Codeplug alone', ALONE, 'none'],
    ['Codeplug and Contacts', { codeplug: true, contacts: true }, 'library'],
  ] as const)(
    '%s: RX lists of private contacts only hear those people',
    async (_, parts, source) => {
      const { open, memory } = await withVfos();
      // Numbered like contact slots, so a slot taken for a number finds the wrong person.
      const lib: Lib = {
        ...LIB_B,
        tgs: [],
        contacts: [
          ['P1', 1],
          ['P2', 2],
          ['P3', 3],
        ],
        calls: ['P1'],
        rx: ['P3', 'P2'],
      };
      await write(await open(), profileId, lib, parts, source);
      expect(channelViews(memory())).toEqual([
        'CH-B1 calls private 1, hears [private 3, private 2]',
      ]);
      const far: Lib = {
        ...lib,
        contacts: LIB_B.contacts,
        calls: ['PRIV-B1'],
        rx: ['PRIV-B2', 'PRIV-B3'],
      };
      await write(await open(), profileId, far, parts, source);
      expect(channelViews(memory())).toEqual([
        'CH-B1 calls private 6000001, hears [private 6000002, private 6000003]',
      ]);
    },
  );

  it('a contact added on the radio while Review is open stays', async () => {
    const { open, memory, poke } = await withVfos();
    let changed = snapshot(memory());
    // The radio keeps one contact more than Review said.
    await expect(
      write(await open(), profileId, LIB_B, ALONE, 'none', {
        beforeTransmit: async () => {
          poke(contactAddress(20), contactRecord('LATE', 1_999_999));
          changed = snapshot(memory());
        },
      }),
    ).rejects.toMatchObject({
      sent: 'nothing-sent',
      message: expect.stringContaining('contacts changed after Studio read them'),
    });
    expect(same(changed, memory())).toBe(true);
    expect(contactAt(memory(), 20)).toMatchObject({ name: 'LATE', id: 1_999_999 });
  });

  it('a contact renamed on the radio while Review is open keeps its new name', async () => {
    const { open, memory, poke } = await withVfos();
    await write(await open(), profileId, LIB_B, ALONE, 'none', {
      beforeTransmit: async () => poke(contactAddress(5), contactRecord('NEW NAME', 5000002)),
    });
    expect(contactAt(memory(), 5)).toMatchObject({ name: 'NEW NAME', id: 5000002 });
    expect(channelViews(memory())[0]).toBe('CH-B1 calls TG 7001, hears [TG 7001]');
  });

  it('a VFO moved to another talk group while Review is open calls that one', async () => {
    const { open, memory, poke } = await withVfos();
    await write(await open(), profileId, LIB_B, ALONE, 'none', {
      // Slot 1, which the plan made before Review gives up.
      beforeTransmit: async () => poke(VFO_A + 0x2e, [1, 0]),
    });
    expect(channelView(memory(), VFO_A)).toBe('VFO-A calls TG 9001, hears [TG 9002, TG 9003]');
  });

  it('a channel renamed on the radio while Review is open is replaced by the build', async () => {
    const { open, memory, poke } = await holding(LIB_A);
    // Into a third bank of 128 channels: channel 199's block is then the build's from end to end, and
    // RadioFoundry only compares its checksum.
    const lib: Lib = { ...LIB_B, calls: Array.from({ length: 300 }, () => 'TG-B1') };
    await write(await open(), profileId, lib, ALONE, 'none');
    const channel199 = 0x9b1b0 + 16 + 70 * 56;
    const built = channelView(memory(), channel199);
    expect(built).toBe('CH-B199 calls TG 7001, hears [TG 7001]');
    await write(await open(), profileId, lib, ALONE, 'none', {
      beforeTransmit: async () =>
        poke(
          channel199,
          [...'RENAMED'].map((c) => c.charCodeAt(0)),
        ),
    });
    expect(channelView(memory(), channel199)).toBe(built);
  });

  it.each(WITHOUT_LIBRARY_CONTACTS)(
    '%s: channels call what the build says',
    async (_, contacts) => {
      const { open, memory } = await holding(LIB_A);
      await write(await open(), profileId, LIB_B, { codeplug: true, contacts }, 'directory');
      expect(channelViews(memory())).toEqual([
        'CH-B1 calls TG 7001, hears [TG 7001]',
        'CH-B2 calls private 6000003, hears [TG 7001]',
      ]);
    },
  );
});

describe.each(radios.filter((radio) => radio.kind === 'radiofoundry'))(
  '$profileId settings',
  ({ profileId, holding }) => {
    it('a setting changed on the radio while Review is open stays, beside the ID the Write stores', async () => {
      const { open, memory, poke } = await holding(LIB_A);
      // A key Studio doesn't know, and keeps.
      const KEY = 0x77;
      const set = (value: number) => {
        const { address, sector } = settingsSectorWith(KEY, value);
        poke(address, sector);
      };
      set(1);
      const lib: Lib = { ...LIB_NXDN_ONLY, nxdn: { ...LIB_NXDN_ONLY.nxdn!, ownId: 77 } };
      await write(await open(), profileId, lib, ALONE, 'none', {
        beforeTransmit: async () => set(2),
      });
      const settings = settingsIn(byteReader(memory()));
      expect(settings.filter(([key]) => key === KEY)).toEqual([[KEY, [2]]]);
      // The NXDN ID: this Write did send the settings.
      expect(settings.length).toBeGreaterThan(1);
    });
  },
);
