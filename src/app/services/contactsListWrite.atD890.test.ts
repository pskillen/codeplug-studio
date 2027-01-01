import { describe, expect, it } from 'vitest';
import { allowLeakedD890MarkersInThisFile } from '../../test/leakedD890Marker.ts';
import { D890_MAP } from '@integrations/radio-io/radios/at-d890uv/constants.ts';
import { closeRadioSession } from './radioIoSession.ts';
import {
  channelPrimaryAddress,
  talkgroupAddress,
} from '@integrations/radio-io/radios/at-d890uv/memory.ts';
import { encodeAtD890PrivateContactRecord } from '@integrations/radio-io/radios/at-d890uv/talkGroupCodec.ts';
import {
  changedRegions,
  LIB_A,
  LIB_B,
  LIB_NO_CONTACTS,
  LIB_NXDN_ONLY,
  snapshot,
  write,
  type Lib,
} from './__fixtures__/singlePartWrite.ts';
import {
  contactList,
  freeSlots,
  orderTable,
  enableNxdn,
  poke,
  radioHolding,
  radioHoldingA,
  REGIONS,
  setPositionTable,
  shownSlots,
  type StatefulD890,
} from './__fixtures__/statefulD890.ts';

allowLeakedD890MarkersInThisFile();

const PROFILES = ['radio-io-at-d890uv', 'radio-io-at-d890uv-mm9pdy'] as const;
const SLOW = 60_000;

const people = (count: number, firstId = 4_000_000): [string, number][] =>
  Array.from({ length: count }, (_, i) => [`P${i}`, firstId + i]);

const withContacts = (lib: Lib, count: number): Lib => ({
  ...lib,
  contacts: [...lib.contacts, ...people(count)],
});

describe.each(PROFILES)('%s: the Contacts list order table', (profileId) => {
  it(
    'has an entry for every record of a list over 512, in one erase unit',
    async () => {
      const { pipe, open } = await radioHolding(profileId, LIB_A);
      const lib = withContacts(LIB_B, 600);
      await write(await open(), profileId, lib, { codeplug: true, contacts: true }, 'library');
      const order = orderTable(pipe);
      const records = lib.tgs.length + lib.contacts.length;
      expect(order).toHaveLength(records);
      expect(new Set(order.map(([, slot]) => slot)).size).toBe(records);
      expect(order.map(([key]) => key)).toEqual(order.map(([key]) => key).sort((a, b) => a - b));
      const sent = pipe.written.filter((a) => a >= D890_MAP.TalkgroupOrder && a < 0x4000000);
      expect(sent.every((a) => a < 0x3f40000)).toBe(true);
    },
    SLOW,
  );

  it(
    'keeps nothing of a longer list after a shorter one',
    async () => {
      const { pipe, open } = await radioHolding(profileId, withContacts(LIB_A, 600));
      pipe.erases = true;
      await write(await open(), profileId, LIB_B, { codeplug: true, contacts: true }, 'library');
      const order = orderTable(pipe);
      expect(order).toHaveLength(LIB_B.tgs.length + LIB_B.contacts.length);
      const tail = pipe.peek(D890_MAP.TalkgroupOrder + 0x40, 0x3000);
      expect(tail.every((b) => b === 0xff)).toBe(true);
    },
    SLOW,
  );
});

/** B's library, with one of A's contacts renamed in it. */
const LIBRARY: Lib = { ...LIB_B, contacts: [['PRIV-A2 NEW', 5000002], ...LIB_B.contacts] };
const CONTACTS_ONLY = { codeplug: false, contacts: true };
const LIST_REGIONS = [
  'Contacts list',
  'Contacts list bitmap',
  'Contacts list order',
  'Contacts list position',
];
const PRIVATE = 0;

function plantContact(pipe: StatefulD890, slot: number, name: string, digitalId: number) {
  const text = { callsign: '', city: '', province: '', country: '', remark: '' };
  poke(
    pipe,
    talkgroupAddress(slot),
    encodeAtD890PrivateContactRecord({ wireName: name, digitalId, ...text }),
  );
  const at = D890_MAP.TalkgroupSet + (slot >> 3);
  poke(
    pipe,
    at,
    pipe.peek(at, 1).map((b) => b & ~(1 << (slot & 7))),
  );
}

const readsAfterFirstWrite = (pipe: StatefulD890) => {
  const first = pipe.frames.findIndex((f) => f.kind === 'W');
  return first < 0 ? [] : pipe.frames.slice(first).filter((f) => f.kind === 'R');
};

describe.each([
  ...PROFILES.map((p) => [p, 'no talk groups and no contacts', LIB_NO_CONTACTS, false] as const),
  ...PROFILES.map((p) => [p, 'only NXDN ones', LIB_NXDN_ONLY, false] as const),
  [PROFILES[1], 'only NXDN ones, NXDN on in the radio', LIB_NXDN_ONLY, true] as const,
])('%s: a codeplug with %s', (profileId, _, lib, nxdnOn) => {
  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    'leaves every byte of the Contacts list (erases %s, contacts ticked %s)',
    async (erases, contacts) => {
      const { pipe, open } = await radioHolding(profileId, LIB_A);
      pipe.erases = erases;
      if (nxdnOn) enableNxdn(pipe);
      const before = snapshot(pipe.cells);
      const source = contacts ? 'library' : 'none';
      await write(await open(), profileId, lib, { codeplug: true, contacts }, source);
      const changed = changedRegions(before, pipe.cells, REGIONS);
      expect(changed).toContain('channels');
      expect(changed.filter((name) => name.startsWith('Contacts list'))).toEqual([]);
      expect(pipe.written.filter((a) => a >= 0x3900000 && a < 0x4000000)).toEqual([]);
      // The radio's NXDN list is another one, and is written only when NXDN is on.
      expect(pipe.written.some((a) => a >= 0x18000000 && a < 0x181c0000)).toBe(nxdnOn);
    },
    SLOW,
  );
});

describe.each(PROFILES)('%s: library contacts alone', (profileId) => {
  it.each(['library', 'both'] as const)('%s: adds and updates contacts only', async (source) => {
    const { pipe, open } = await radioHoldingA(profileId);
    const before = snapshot(pipe.cells);
    const old = contactList(pipe);
    pipe.erases = true;
    const run = await write(await open(), profileId, LIBRARY, CONTACTS_ONLY, source);

    expect(changedRegions(before, pipe.cells, REGIONS)).toEqual(
      source === 'both' ? [...LIST_REGIONS, 'ID database'] : LIST_REGIONS,
    );
    const now = contactList(pipe);
    expect(now.slice(0, old.length)).toEqual(
      old.map(([slot, name, type, id]) => [slot, id === 5000002 ? 'PRIV-A2 NEW' : name, type, id]),
    );
    expect(
      now
        .slice(old.length)
        .map(([, , type, id]) => [type, id])
        .sort(),
    ).toEqual([
      [PRIVATE, 6000001],
      [PRIVATE, 6000002],
      [PRIVATE, 6000003],
    ]);
    expect(orderTable(pipe)).toHaveLength(now.length);
    const counted = { added: 3, updated: 1, leftOut: [], removed: [] };
    expect(run.review?.contactList).toEqual(counted);
    expect(run.result.contactList).toEqual(counted);

    const stages = ['Preserving untouched settings', 'Contacts'];
    if (source === 'both') stages.push('Digital contacts');
    expect(run.review?.plan?.map((s) => s.label)).toEqual(stages);
    const sending = run.progress.map((p) => p.stage);
    expect(sending).toContain('Contacts');
    expect(sending).not.toContain('Upload');
    expect(run.prepared.warnings.join()).not.toMatch(/talk groups go first/i);
    // F275: a read after the first write of a session loses the unit being written.
    expect(readsAfterFirstWrite(pipe)).toEqual([]);
  });

  it('with settings, also sends the changed setting', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const before = snapshot(pipe.cells);
    await write(await open(), profileId, LIBRARY, { ...CONTACTS_ONLY, settings: true }, 'library', {
      settingsOverrides: [{ fieldId: 'language', value: 2 }],
      beforeTransmit: async () => 'apply' as const,
    });
    const changed = changedRegions(before, pipe.cells, REGIONS);
    expect(changed).toEqual(expect.arrayContaining(LIST_REGIONS));
    expect(changed).toHaveLength(LIST_REGIONS.length + 1);
  });

  it('a second Write of the same library sends nothing', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const first = await open();
    await write(first, profileId, LIBRARY, CONTACTS_ONLY, 'library');
    await closeRadioSession(first);
    await pipe.flush();
    pipe.watch();
    const again = await write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library');
    expect(again.review?.contactList).toEqual({ added: 0, updated: 0, leftOut: [], removed: [] });
    expect(pipe.written).toEqual([]);
  });

  it('counts the contact that shares its number with another one', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const contacts: Lib['contacts'] = [...LIBRARY.contacts, ['PRIV-B2 OLD', 6000002]];
    const lib = { ...LIBRARY, contacts };
    const run = await write(await open(), profileId, lib, CONTACTS_ONLY, 'library');
    expect(run.result.contactList).toEqual({
      added: 3,
      updated: 1,
      leftOut: [],
      removed: [],
      skipped: { 'same-number': 1 },
    });
    expect(contactList(pipe).filter(([, , , id]) => id === 6000002)).toHaveLength(1);
  });

  it('keeps every other byte of a contact it renames, and updates both records of one ID', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    plantContact(pipe, 7, 'TWIN', 5000002);
    poke(pipe, talkgroupAddress(7) + 1, Uint8Array.of(1));
    plantContact(pipe, 20, 'OWN', 1234567);
    await write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library');
    const list = contactList(pipe);
    expect(list.filter(([, , , id]) => id === 5000002).map(([, name]) => name)).toEqual([
      'PRIV-A2 NEW',
      'PRIV-A2 NEW',
    ]);
    expect(pipe.peek(talkgroupAddress(7) + 1, 1)[0]).toBe(1);
    expect(list).toContainEqual([20, 'OWN', PRIVATE, 1234567]);
    expect(list.map(([slot]) => slot)).toEqual([0, 1, 2, 3, 4, 7, 20, 21, 22, 23]);
  });

  it('a channel that names a deleted contact does not get a new one', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const channelCalls = () =>
      [0, 1, 2, 3].map((i) =>
        new DataView(pipe.peek(channelPrimaryAddress(i) + 0x14, 4).slice().buffer).getUint32(
          0,
          true,
        ),
      );
    const calls = channelCalls();
    expect(calls).toContain(0);
    freeSlots(pipe, [0]);
    await write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library');
    expect(channelCalls()).toEqual(calls);
    expect(contactList(pipe).map(([slot]) => slot)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it.each([
    ['the end is full', [9999], [1, 5, 6]],
    ['the end has room for one', [9998], [1, 5, 9999]],
  ])('new contacts fill gaps, lowest first, when %s', async (_, own, added) => {
    const { pipe, open } = await radioHoldingA(profileId);
    for (const slot of own) plantContact(pipe, slot, 'OWN', 1_000_000 + slot);
    freeSlots(pipe, [1]);
    setPositionTable(pipe, [0, 2, 3, 4, ...own]);
    const old = contactList(pipe).map(([slot]) => slot);
    pipe.erases = true;
    const run = await write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library');
    const inSlotOrder = [...old, ...added].sort((a, b) => a - b);
    const list = contactList(pipe);
    expect(list.map(([slot]) => slot)).toEqual(inSlotOrder);
    expect(
      list
        .filter(([slot]) => added.includes(slot))
        .map(([, , , id]) => id)
        .sort(),
    ).toEqual([6000001, 6000002, 6000003]);
    expect(
      orderTable(pipe)
        .map(([, slot]) => slot)
        .sort((a, b) => a - b),
    ).toEqual(inSlotOrder);
    const shown = shownSlots(pipe);
    expect(shown.slice(0, old.length)).toEqual(old);
    expect(shown.slice(old.length).sort((a, b) => a - b)).toEqual(added);
    expect(run.result.contactList).toEqual({ added: 3, updated: 1, leftOut: [], removed: [] });
    expect(readsAfterFirstWrite(pipe)).toEqual([]);
  });

  const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);
  it.each([
    // The radio's list order, its rows compact after the deletes.
    ['in its own order', [9, 3, 0, 1, 8, 2, 4, 3000], [9, 3, 0, 1, 8, 2, 4, 3000]],
    // Rows for deleted records, a row twice, and one of a slot that gets a new contact.
    ['with rows that show nothing', [4, 5, 3, 3, 3001, 9999, 0], [4, 3, 0, 1, 2, 8, 9, 3000]],
    // One row per slot up to the highest, longer than the list itself.
    ['with a row for every gap', upTo(3001), [0, 1, 2, 3, 4, 8, 9, 3000]],
    ['with a blank table', [], [0, 1, 2, 3, 4, 8, 9, 3000]],
  ] as const)('a list with gaps %s shows every contact once', async (_, before, kept) => {
    const { pipe, open } = await radioHoldingA(profileId);
    for (const slot of [5, 6, 7, 8, 9, 3000]) plantContact(pipe, slot, 'OWN', 1_000_000 + slot);
    freeSlots(pipe, [5, 6, 7]);
    setPositionTable(pipe, before);
    pipe.erases = true;
    await write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library');
    expect(shownSlots(pipe)).toEqual([...kept, 3001, 3002, 3003]);
    const list = contactList(pipe);
    expect([...shownSlots(pipe)].sort((a, b) => a - b)).toEqual(list.map(([slot]) => slot));
    expect(
      list
        .slice(-3)
        .map(([, , , id]) => id)
        .sort(),
    ).toEqual([6000001, 6000002, 6000003]);
    expect(readsAfterFirstWrite(pipe)).toEqual([]);
  });

  it(
    'a list over 512 gets an order entry for every record, in one erase unit',
    async () => {
      const { pipe, open } = await radioHolding(profileId, LIB_A);
      const lib = withContacts(LIB_B, 1_100);
      await write(await open(), profileId, lib, CONTACTS_ONLY, 'library');
      const records = LIB_A.tgs.length + LIB_A.contacts.length + lib.contacts.length;
      expect(contactList(pipe)).toHaveLength(records);
      expect(new Set(orderTable(pipe).map(([, slot]) => slot)).size).toBe(records);
      const sent = pipe.written.filter((a) => a >= D890_MAP.TalkgroupOrder);
      expect(sent.every((a) => a < 0x3f40000)).toBe(true);
      expect(readsAfterFirstWrite(pipe)).toEqual([]);
    },
    SLOW,
  );

  it(
    'a full list leaves the rest out, says so before sending, and Cancel sends nothing',
    async () => {
      const { pipe, open } = await radioHoldingA(profileId);
      for (let slot = contactList(pipe).length + 1; slot < 10_000; slot += 1) {
        plantContact(pipe, slot, 'OWN', 1_000_000 + slot);
      }
      const before = snapshot(pipe.cells);
      await expect(
        write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library', {
          beforeTransmit: async (ctx) => {
            expect(ctx.contactList).toMatchObject({ added: 1, updated: 1, removed: [] });
            expect(ctx.contactList?.leftOut).toHaveLength(2);
            expect(pipe.written).toEqual([]);
            throw new Error('cancelled at Review');
          },
        }),
      ).rejects.toThrow('cancelled at Review');
      expect(pipe.written).toEqual([]);
      expect(changedRegions(before, pipe.cells, REGIONS)).toEqual([]);
    },
    SLOW,
  );

  it('a failed read sends nothing', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    const session = await open();
    session.radio.download = () => Promise.reject(new Error('read failed'));
    await expect(write(session, profileId, LIBRARY, CONTACTS_ONLY, 'library')).rejects.toThrow(
      'read failed',
    );
    expect(pipe.written).toEqual([]);
  });

  it('stops when the radio no longer matches what Review counted', async () => {
    const { pipe, open } = await radioHoldingA(profileId);
    await expect(
      write(await open(), profileId, LIBRARY, CONTACTS_ONLY, 'library', {
        beforeTransmit: async () => plantContact(pipe, 9, 'ADDED', 6_000_001),
      }),
    ).rejects.toMatchObject({
      sent: 'nothing-sent',
      message: expect.stringContaining('contacts changed after Studio read them'),
    });
    expect(pipe.written).toEqual([]);
  });
});
