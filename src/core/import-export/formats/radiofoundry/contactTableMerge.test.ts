import { describe, expect, it } from 'vitest';
import {
  ContactTableRefusal,
  mergeLibraryContacts,
  planCodeplugContacts,
  remapChannelContacts,
  type ContactTables,
} from './contactTableMerge.ts';

const SLOTS = 1024;
const LISTS = 76;

interface Contact {
  name: string;
  type: number;
  id: number;
  /** Forced timeslot. */
  ts?: 1 | 2;
}
interface List {
  name: string;
  members: number[];
}

const tg = (id: number, name = `TG ${id}`, ts?: 1 | 2): Contact => ({ name, type: 0, id, ts });
const person = (id: number, name = `P ${id}`): Contact => ({ name, type: 1, id });

function contactBytes(contact: Contact): Uint8Array {
  const out = new Uint8Array(24).fill(0xff);
  [...contact.name.slice(0, 16)].forEach((c, i) => (out[i] = c.charCodeAt(0)));
  const digits = String(contact.id).padStart(8, '0');
  for (let i = 0; i < 4; i += 1) out[16 + i] = Number.parseInt(digits.slice(i * 2, i * 2 + 2), 16);
  out[20] = contact.type;
  out[23] = contact.ts ? (contact.ts - 1) << 1 : 1;
  return out;
}

/** Slot number to contact; the rest of the table is empty. */
function tables(
  contacts: Record<number, Contact>,
  lists: Record<number, List> = {},
): ContactTables {
  const out: ContactTables = {
    contacts: new Uint8Array(SLOTS * 24).fill(0xff),
    rxLengths: new Uint8Array(0x80),
    rxLists: new Uint8Array(LISTS * 80).fill(0xff),
  };
  for (const [slot, contact] of Object.entries(contacts))
    out.contacts.set(contactBytes(contact), (Number(slot) - 1) * 24);
  for (const [slot, list] of Object.entries(lists)) {
    const record = out.rxLists.subarray((Number(slot) - 1) * 80, Number(slot) * 80).fill(0);
    record.fill(0xff, 0, 16);
    [...list.name].forEach((c, i) => (record[i] = c.charCodeAt(0)));
    list.members.forEach((m, i) => {
      record[16 + i * 2] = m & 0xff;
      record[17 + i * 2] = m >> 8;
    });
    out.rxLengths[Number(slot) - 1] = list.members.length + 1;
  }
  return out;
}

function channel(contact: number, list = 0): Uint8Array {
  const out = new Uint8Array(56);
  out[0x2b] = list;
  out[0x2e] = contact & 0xff;
  out[0x2f] = contact >> 8;
  return out;
}

const inOrder = <T>(rows: readonly T[]): Record<number, T> =>
  Object.fromEntries(rows.map((row, i) => [i + 1, row]));

/** `kind number timeslot` of what a slot dials, or null. Written apart from the code under test. */
function dials(contacts: Uint8Array, slot: number): string | null {
  const r = contacts.subarray((slot - 1) * 24, slot * 24);
  if (slot < 1 || slot > SLOTS || r[0] === 0xff) return null;
  const id = [...r.subarray(16, 20)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${r[20]} ${id} ${r[20]! > 2 ? [...r.subarray(21, 24)].join() : r[23]! & 1 ? '-' : r[23]! & 2 ? 'TS2' : 'TS1'}`;
}
const nameOf = (contacts: Uint8Array, slot: number) =>
  String.fromCharCode(...contacts.subarray((slot - 1) * 24, (slot - 1) * 24 + 16)).replace(
    /[\xff\0].*$/s,
    '',
  );
const show = (contacts: Uint8Array, upTo: number) =>
  Array.from({ length: upTo }, (_, i) => nameOf(contacts, i + 1) || '-');
const hears = (t: ContactTables, list: number) => {
  const count = t.rxLengths[list - 1]!;
  if (list === 0 || count === 0 || count === 0xff) return [];
  const r = t.rxLists.subarray((list - 1) * 80, list * 80);
  const out: (string | null)[] = [];
  for (let m = 0; m < count - 1; m += 1) {
    const slot = r[16 + m * 2]! | (r[17 + m * 2]! << 8);
    out.push(slot === 0 ? 'nobody' : dials(t.contacts, slot));
  }
  return out;
};

describe('planCodeplugContacts', () => {
  const RADIO = {
    1: tg(91),
    2: tg(2350, 'Old UK'),
    3: person(2341111, 'Ann'),
    4: tg(9),
  };
  const vfoOn4 = channel(4);

  it('places the build around the radio’s own contacts and what a VFO uses', () => {
    const build = tables(inOrder([tg(2350), tg(235), tg(3100)]));
    const plan = planCodeplugContacts({
      radio: tables(RADIO),
      build,
      channels: [channel(1), channel(3)],
      vfos: [vfoOn4, channel(0)],
    });
    expect(show(plan.tables.contacts, 7)).toEqual([
      '-',
      'TG 2350',
      'Ann',
      'TG 9',
      'TG 235',
      'TG 3100',
      '-',
    ]);
    expect([1, 2, 3].map((slot) => plan.contactSlots.get(slot))).toEqual([2, 5, 6]);
    expect(plan.outcome.removed).toEqual([]);
  });

  it('counts kept contacts the library names differently, not the ones that must go', () => {
    const library = [
      contactBytes(person(2341111, 'Ann M')),
      contactBytes(person(2342222, 'Bob')),
      contactBytes(person(2341111, 'Ann')),
      contactBytes(tg(9, 'Local')),
    ];
    const plan = (contacts: Record<number, Contact>, groups: number) =>
      planCodeplugContacts({
        radio: tables(contacts),
        build: tables(inOrder(Array.from({ length: groups }, (_, i) => tg(7000 + i)))),
        channels: [],
        vfos: [],
        library,
      }).outcome;
    const two = { 1: person(2341111, 'Ann'), 2: person(2342222, 'Bob'), 3: tg(9) };
    expect(plan(two, 1)).toMatchObject({ kept: 2, keptOtherNames: 1, removed: [] });
    expect(plan(two, SLOTS)).toMatchObject({
      kept: 0,
      keptOtherNames: 0,
      removed: [2342222, 2341111],
    });
  });

  it('adds only the library contacts in use, and leaves the radio’s name on one it has', () => {
    const build = tables(
      inOrder([tg(2350), person(2341111, 'Ann M'), person(2342222, 'Bob'), person(2343333, 'Cat')]),
    );
    const plan = planCodeplugContacts({
      radio: tables(RADIO),
      build,
      channels: [channel(2), channel(3)],
      vfos: [vfoOn4],
    });
    expect(show(plan.tables.contacts, 6)).toEqual(['-', 'TG 2350', 'Ann', 'TG 9', 'Bob', '-']);
    expect(plan.contactSlots.get(2)).toBe(3);
    expect(plan.contactSlots.has(4)).toBe(false);
  });

  it('gives a blank radio, or one holding this build, the slots the build has', () => {
    const build = tables(inOrder([tg(1), tg(2), tg(2, 'two', 2), person(7)]), {
      1: { name: 'A', members: [1, 4] },
      2: { name: 'B', members: [3] },
    });
    const channels = [channel(4, 1), channel(3, 2)];
    for (const radio of [tables({}), build]) {
      const plan = planCodeplugContacts({ radio, build, channels, vfos: [] });
      expect(plan.tables.contacts).toEqual(build.contacts);
      expect(plan.tables.rxLengths).toEqual(build.rxLengths);
      expect(hears(plan.tables, 1)).toEqual(hears(build, 1));
    }
  });

  it('removes the radio’s highest private contacts only when nothing else has room, and counts them', () => {
    const radio = tables(
      inOrder([
        ...Array.from({ length: 24 }, (_, i) => tg(100 + i)),
        ...Array.from({ length: 1000 }, (_, i) => person(2000 + i)),
      ]),
    );
    const build = tables(inOrder(Array.from({ length: 30 }, (_, i) => tg(500 + i))));
    const plan = planCodeplugContacts({ radio, build, channels: [], vfos: [channel(1024)] });
    // Slot 1024 is a VFO's, so the six below it go.
    expect(plan.outcome.removed).toEqual([2998, 2997, 2996, 2995, 2994, 2993]);
    expect(plan.outcome.kept).toBe(994);
    expect(nameOf(plan.tables.contacts, 1024)).toBe('P 2999');
  });

  it('counts the contacts that stay, and says when the talk groups change order', () => {
    const radio = tables({
      1: tg(9),
      2: tg(91),
      3: person(1),
      4: { ...person(2), type: 0x86 },
      5: tg(9, 'All', 2),
    });
    const plan = (...groups: Contact[]) =>
      planCodeplugContacts({ radio, build: tables(inOrder(groups)), channels: [], vfos: [] })
        .outcome;
    expect(plan(tg(9), tg(91))).toMatchObject({ kept: 2, reordered: false });
    expect(plan(tg(91), tg(9))).toMatchObject({ kept: 2, reordered: true });
    // A talk group the radio lacks goes after those it has.
    expect(plan(tg(3), tg(91))).toMatchObject({ kept: 2, reordered: true });
    expect(plan(tg(91), tg(3))).toMatchObject({ kept: 2, reordered: false });
  });

  it('refuses when VFOs and contacts of other kinds leave too little room', () => {
    const radio = tables(
      inOrder(Array.from({ length: SLOTS }, (_, i) => ({ ...person(i + 1), type: 0x86 }))),
    );
    expect(() =>
      planCodeplugContacts({ radio, build: tables({ 1: tg(1) }), channels: [], vfos: [] }),
    ).toThrow(ContactTableRefusal);
  });

  it('keeps a VFO’s RX list in its slot, with the contacts in it', () => {
    const radio = tables(
      { 1: tg(91), 2: tg(92), 3: tg(93) },
      {
        1: { name: 'Gone', members: [1] },
        2: { name: 'Vfo', members: [2, 3] },
      },
    );
    const build = tables(
      { 1: tg(5) },
      {
        1: { name: 'X', members: [1] },
        2: { name: 'Y', members: [1] },
      },
    );
    const plan = planCodeplugContacts({
      radio,
      build,
      channels: [channel(1, 2)],
      vfos: [channel(0, 2)],
    });
    expect([...plan.rxListSlots]).toEqual([
      [1, 1],
      [2, 3],
    ]);
    expect(hears(plan.tables, 2)).toEqual(['0 00000092 -', '0 00000093 -']);
  });

  it('puts the build’s list of the same name where the VFO looks', () => {
    const radio = tables({ 1: tg(91) }, { 2: { name: 'Vfo', members: [1] } });
    const build = tables(
      { 1: tg(5) },
      {
        1: { name: 'X', members: [1] },
        2: { name: 'Y', members: [1] },
        3: { name: 'Vfo', members: [1] },
      },
    );
    const plan = planCodeplugContacts({ radio, build, channels: [], vfos: [channel(0, 2)] });
    expect([...plan.rxListSlots].sort()).toEqual([
      [1, 1],
      [2, 3],
      [3, 2],
    ]);
    expect(hears(plan.tables, 2)).toEqual(['0 00000005 -']);
  });

  it('refuses when all 76 lists are needed and a VFO holds another', () => {
    const all = (prefix: string) =>
      inOrder(Array.from({ length: LISTS }, (_, i) => ({ name: `${prefix}${i}`, members: [1] })));
    expect(() =>
      planCodeplugContacts({
        radio: tables({ 1: tg(1) }, all('r')),
        build: tables({ 1: tg(1) }, all('b')),
        channels: [],
        vfos: [channel(0, 5)],
      }),
    ).toThrow(ContactTableRefusal);
  });

  it('stops on a channel whose slot has no place, and never writes 0 for it', () => {
    expect(() =>
      remapChannelContacts(channel(9), { contactSlots: new Map(), rxListSlots: new Map() }),
    ).toThrow();
  });
});

describe('mergeLibraryContacts', () => {
  it('adds and renames without moving anything', () => {
    const radio = tables({ 1: tg(91), 2: person(2341111, 'Ann'), 4: person(2343333, 'Old') });
    const { contacts, outcome } = mergeLibraryContacts(radio.contacts, [
      contactBytes(person(2341111, 'Ann M')),
      contactBytes(person(2342222, 'Bob')),
      contactBytes(person(2342222, 'Bob again')),
    ]);
    expect(show(contacts, 5)).toEqual(['TG 91', 'Ann M', 'Bob', 'Old', '-']);
    expect(outcome).toEqual({
      added: 1,
      updated: 1,
      leftOut: [],
      removed: [],
      skipped: { 'same-number': 1 },
    });
  });

  it('counts an all-call contact, and not a second one with the same number and name', () => {
    const { contacts, outcome } = mergeLibraryContacts(tables({}).contacts, [
      contactBytes(person(7, 'Ann')),
      contactBytes(person(7, 'Ann')),
      contactBytes({ ...tg(16777215, 'Everyone'), type: 2 }),
    ]);
    expect(show(contacts, 2)).toEqual(['Ann', '-']);
    expect(outcome).toMatchObject({ added: 1, leftOut: [], skipped: { 'all-call': 1 } });
  });

  it('never takes a talk group or all call with the same number for the contact', () => {
    const radio = tables({ 1: tg(77, 'Group'), 2: { ...tg(77, 'All'), type: 2 } });
    const { contacts } = mergeLibraryContacts(radio.contacts, [contactBytes(person(77, 'Person'))]);
    expect(show(contacts, 3)).toEqual(['Group', 'All', 'Person']);
  });

  it('changes nothing the second time', () => {
    const library = [contactBytes(person(1)), contactBytes(person(2))];
    const once = mergeLibraryContacts(tables({}).contacts, library).contacts;
    const twice = mergeLibraryContacts(once, library);
    expect(twice.contacts).toEqual(once);
    expect(twice.outcome).toEqual({ added: 0, updated: 0, leftOut: [], removed: [] });
  });

  it('fills an empty slot that something names only when no other is left', () => {
    const radio = tables({ 1: tg(91) });
    const merge = (people: number) =>
      mergeLibraryContacts(
        radio.contacts,
        Array.from({ length: people }, (_, i) => contactBytes(person(i + 1))),
        new Set([2, 4]),
      );
    expect(show(merge(2).contacts, 5)).toEqual(['TG 91', '-', 'P 1', '-', 'P 2']);
    const full = merge(1023);
    expect(full.outcome).toMatchObject({ added: 1023, leftOut: [] });
    expect([nameOf(full.contacts, 2), nameOf(full.contacts, 4)]).toEqual(['P 1022', 'P 1023']);
  });

  it('leaves out and counts what doesn’t fit', () => {
    const radio = tables(inOrder(Array.from({ length: 1023 }, (_, i) => tg(i + 1))));
    const { outcome } = mergeLibraryContacts(
      radio.contacts,
      [7, 8, 9].map((id) => contactBytes(person(id))),
    );
    expect(outcome).toMatchObject({ added: 1, leftOut: [8, 9] });
  });
});

/** The inputs as one number, to see that planning leaves them alone. */
function fingerprint(radio: ContactTables, build: ContactTables, channels: Uint8Array[]): number {
  let hash = 0;
  for (const bytes of [...Object.values(radio), ...Object.values(build), ...channels])
    for (const byte of bytes as Uint8Array) hash = (Math.imul(hash, 31) + byte) | 0;
  return hash;
}

/** Seeded, so a failing case comes back. */
const SEED = 20270101;
const CASES = 1500;
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe(`random radios and builds (seed ${SEED}, ${CASES} cases)`, () => {
  const random = mulberry32(SEED);
  const below = (n: number) => Math.floor(random() * n);
  const chance = (p: number) => random() < p;
  const pick = <T>(rows: readonly T[]): T => rows[below(rows.length)]!;
  /** IDs come from a small range, so the radio and the build share many and repeat some. */
  const anyContact = (range: number, kinds: readonly number[]): Contact => {
    const type = pick(kinds);
    const id = type === 2 ? 16777215 : 1 + below(range);
    return {
      name: `${pick(['a', 'b', 'c'])}${id}`,
      type,
      id,
      ...(type === 0 && chance(0.4) ? { ts: pick([1, 2] as const) } : {}),
    };
  };

  function anyRadio(): ContactTables {
    const fill = pick([0, 0.02, 0.5, 0.97, 1]);
    const range = pick([40, 400, 5000]);
    const kinds = pick([
      [0, 1],
      [0, 1, 1, 1, 1, 1, 1, 2, 0x86, 0x83],
      [1, 1, 1, 0x86],
    ]);
    const contacts: Record<number, Contact> = {};
    for (let slot = 1; slot <= SLOTS; slot += 1)
      if (chance(fill)) contacts[slot] = anyContact(range, kinds);
    const lists: Record<number, List> = {};
    const listFill = pick([0, 0.1, 1]);
    for (let list = 1; list <= LISTS; list += 1)
      if (chance(listFill))
        lists[list] = {
          name: `L${below(90)}`,
          members: Array.from({ length: below(33) }, () => 1 + below(SLOTS)),
        };
    return tables(contacts, lists);
  }

  function anyBuild(): { build: ContactTables; channels: Uint8Array[]; count: number } {
    const range = pick([40, 400, 5000]);
    const groups = pick([0, 3, 60, 400, 1000]);
    const people = pick([0, 2, 30, 200]);
    const contacts = [
      ...Array.from({ length: groups }, () => anyContact(range, [0, 0, 0, 0, 0, 0, 2])),
      ...Array.from({ length: people }, () => anyContact(range, [1])),
    ].slice(0, SLOTS);
    const slot = () => (contacts.length === 0 ? 0 : 1 + below(contacts.length));
    const listCount = pick([0, 2, 40, LISTS]);
    const lists = inOrder(
      Array.from({ length: listCount }, (_, i) => ({
        name: `L${i}`,
        members: Array.from({ length: below(33) }, () => (chance(0.02) ? 0 : slot())),
      })),
    );
    const channels = Array.from({ length: below(60) }, () =>
      channel(chance(0.2) ? 0 : slot(), chance(0.3) ? 0 : below(listCount + 1)),
    );
    return { build: tables(inOrder(contacts), lists), channels, count: contacts.length };
  }

  it('channels, lists and VFOs all reach what they did, and nothing goes missing uncounted', () => {
    let refused = 0;
    let evicted = 0;
    for (let i = 0; i < CASES; i += 1) {
      const radio = anyRadio();
      const { build, channels } = anyBuild();
      const vfos = [0, 1].map(() =>
        channel(pick([0, 0xffff, 1 + below(SLOTS)]), pick([0, 0xff, 1 + below(LISTS)])),
      );
      const before = fingerprint(radio, build, channels);
      let plan;
      try {
        plan = planCodeplugContacts({ radio, build, channels, vfos });
      } catch (error) {
        if (!(error instanceof ContactTableRefusal)) throw error;
        refused += 1;
        continue;
      }
      expect(fingerprint(radio, build, channels)).toBe(before);
      const after = plan.tables;
      for (const original of channels) {
        const moved = original.slice();
        remapChannelContacts(moved, plan);
        const was = original[0x2e]! | (original[0x2f]! << 8);
        const now = moved[0x2e]! | (moved[0x2f]! << 8);
        if (
          dials(after.contacts, now) !== dials(build.contacts, was) ||
          (was === 0) !== (now === 0)
        )
          expect.fail(`case ${i}: a channel calls someone else`);
        if (`${hears(after, moved[0x2b]!)}` !== `${hears(build, original[0x2b]!)}`)
          expect.fail(`case ${i}: an RX list hears someone else`);
      }
      for (const vfo of vfos) {
        const slot = vfo[0x2e]! | (vfo[0x2f]! << 8);
        if (dials(after.contacts, slot) !== dials(radio.contacts, slot))
          expect.fail(`case ${i}: a VFO calls someone else`);
        const list = vfo[0x2b]!;
        if (list === 0 || list > LISTS) continue;
        const listName = (t: ContactTables) =>
          String.fromCharCode(...t.rxLists.subarray((list - 1) * 80, (list - 1) * 80 + 16));
        // The list there is the radio's own, or the build's of the same name.
        const own = JSON.stringify(hears(after, list)) === JSON.stringify(hears(radio, list));
        if (!own) expect(listName(after)).toBe(listName(radio));
      }
      let gone = 0;
      for (let slot = 1; slot <= SLOTS; slot += 1) {
        const at = (slot - 1) * 24;
        const was = radio.contacts.subarray(at, at + 24);
        if (was[0] === 0xff || was[20] === 0 || was[20] === 2) continue;
        if (was.every((byte, b) => byte === after.contacts[at + b])) continue;
        if (was[20] !== 1) expect.fail(`case ${i}: a contact of another kind was lost`);
        gone += 1;
      }
      expect(gone).toBe(plan.outcome.removed.length);
      if (gone > 0) evicted += 1;
      // Every talk group of the build is on the radio.
      const there = new Set(Array.from({ length: SLOTS }, (_, s) => dials(after.contacts, s + 1)));
      for (let slot = 1; slot <= SLOTS; slot += 1) {
        const call = dials(build.contacts, slot);
        if (call && !call.startsWith('1 ') && !there.has(call))
          expect.fail(`case ${i}: ${call} is missing`);
      }
    }
    // The cases reach the full-table paths.
    expect(refused).toBeGreaterThan(20);
    expect(evicted).toBeGreaterThan(20);
    expect(refused).toBeLessThan(CASES / 2);
  }, 60_000);

  it('a contacts-only merge moves nothing and accounts for every library contact', () => {
    for (let i = 0; i < CASES; i += 1) {
      const radio = anyRadio();
      const library = Array.from({ length: pick([0, 5, 300]) }, () => anyContact(5000, [1]));
      const { contacts, outcome } = mergeLibraryContacts(radio.contacts, library.map(contactBytes));
      let added = 0;
      for (let slot = 1; slot <= SLOTS; slot += 1) {
        const was = dials(radio.contacts, slot);
        const now = dials(contacts, slot);
        if (was === null && now !== null) added += 1;
        else if (was !== now) expect.fail(`case ${i}: slot ${slot} moved`);
        if (was !== null && !was.startsWith('1 '))
          if (nameOf(contacts, slot) !== nameOf(radio.contacts, slot))
            expect.fail(`case ${i}: slot ${slot} was renamed`);
      }
      expect(added).toBe(outcome.added);
      const there = new Set<string>();
      for (let slot = 1; slot <= SLOTS; slot += 1) {
        const call = dials(contacts, slot);
        if (call?.startsWith('1 ')) there.add(call.split(' ')[1]!);
      }
      const missing = new Set(
        library.map((c) => c.id).filter((id) => !there.has(String(id).padStart(8, '0'))),
      );
      expect([...missing].sort()).toEqual([...outcome.leftOut].sort());
    }
  }, 60_000);
});
