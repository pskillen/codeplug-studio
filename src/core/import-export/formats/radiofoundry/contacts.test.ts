import { describe, expect, it } from 'vitest';
import {
  newChannel,
  newDigitalContact,
  newOwnDigitalId,
  newRxGroupList,
  newTalkGroup,
} from '@core/domain/factories.ts';
import { contactPrimaryId } from '@core/domain/digitalContactModes.ts';
import type { Channel, ChannelModeProfileDMR, OwnDigitalId } from '@core/models/library.ts';
import type { DigitalChannelMode, EntityRef } from '@core/models/libraryTypes.ts';
import type { AssembledBuild, AssembledChannel } from '@core/services/assemble.ts';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';
import {
  CONTACT_BASE,
  CONTACT_RECORD_SIZE,
  RX_LIST_BASE,
  RX_LIST_LENGTH,
  channelSlotAddress,
} from './layout.ts';
import { radiofoundryExportAdapter } from './adapter.ts';
import { parseRadioFoundryCodeplug } from './parse.ts';
import { RADIOFOUNDRY_M17_CONTACTS_FILE_NOTE, serialiseRadioFoundryCodeplug } from './serialise.ts';

const LIMITS = RADIOFOUNDRY_LIMITS;

function ownId(): OwnDigitalId {
  return { ...newOwnDigitalId('p', 'dmr', 'MM9PDY', 2_351_234), isDefault: true };
}

function dmrChannel(name: string, contactRef: EntityRef | null, timeslot: 1 | 2 = 1) {
  const dmr: ChannelModeProfileDMR = {
    mode: 'dmr',
    colourCode: 1,
    timeslot,
    ownDigitalIdId: null,
    contactRef,
    rxGroupListId: null,
  };
  const entity: Channel = {
    ...newChannel('p', name),
    primaryMode: 'dmr',
    rxFrequency: 430_125_000,
    txFrequency: 430_125_000,
    modeProfiles: [dmr],
  };
  return { entity, wireName: name } satisfies AssembledChannel;
}

function assembled(overrides: Partial<AssembledBuild> = {}): AssembledBuild {
  return {
    buildId: 'b',
    formatId: 'radiofoundry',
    profileId: 'radiofoundry-dm32uv',
    buildName: 'DM-32',
    channels: [],
    zones: [],
    scanLists: [],
    talkGroups: [],
    digitalContacts: [],
    analogContacts: [],
    rxGroupLists: [],
    ownDigitalIds: [ownId()],
    ...overrides,
  };
}

function row<T extends { name: string }>(entity: T): { entity: T; wireName: string } {
  return { entity, wireName: entity.name };
}

function slotOffset(slot: number): number {
  return CONTACT_BASE + (slot - 1) * CONTACT_RECORD_SIZE;
}

function slotName(bytes: Uint8Array, slot: number): string {
  const offset = slotOffset(slot);
  let end = offset;
  while (end < offset + LIMITS.NAME_MAX && bytes[end] !== 0xff && bytes[end] !== 0x00) end += 1;
  return new TextDecoder().decode(bytes.subarray(offset, end));
}

/** Names of the contact slots in use, in slot order. */
function tableNames(bytes: Uint8Array): string[] {
  const names: string[] = [];
  for (let slot = 1; slot <= LIMITS.CONTACTS_MAX; slot += 1) {
    if (bytes[slotOffset(slot)] !== 0xff) names.push(slotName(bytes, slot));
  }
  return names;
}

function messages(warnings: Parameters<typeof formatExportWarning>[0][]): string[] {
  return warnings.map(formatExportWarning);
}

describe('RadioFoundry contacts: talk groups of other modes (#2056)', () => {
  it('writes no timeslot copy for a talk group that is not DMR, and keeps it out of RX lists', () => {
    const dmr = newTalkGroup('p', 'Scotland', 2355, 'dmr');
    const nxdn = newTalkGroup('p', 'NXDN Wide', 65000, 'nxdn');
    const m17 = newTalkGroup('p', 'M17 Net', 17, 'm17');
    const list = {
      ...newRxGroupList('p', 'Mixed'),
      members: [dmr, nxdn, m17].map((tg) => ({ ref: { kind: 'talkGroup' as const, id: tg.id } })),
    };
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({
        talkGroups: [row(dmr), row(nxdn), row(m17)],
        rxGroupLists: [row(list)],
      }),
    );
    // The NXDN talk group is a plain group record under its own name; the M17 one has no record.
    expect(tableNames(bytes)).toEqual(['Scotland TS1', 'NXDN Wide']);
    const text = messages(warnings);
    expect(text).toContain(
      'Talk group "M17 Net" was dropped: this codeplug has no M17 talk groups.',
    );
    expect(text).toContain(
      'RX list "Mixed" skipped 2 member(s) that are not in the contact table.',
    );
    // One member: length byte is the count plus 1.
    expect(bytes[RX_LIST_LENGTH]).toBe(2);
    expect(bytes[RX_LIST_BASE + LIMITS.NAME_MAX]).toBe(1);
    expect(bytes[RX_LIST_BASE + LIMITS.NAME_MAX + 2]).toBe(0);
  });
});

function channelContact(bytes: Uint8Array, number: number): number {
  const record = channelSlotAddress(number).record;
  return bytes[record + 0x2e]! | (bytes[record + 0x2f]! << 8);
}

describe('RadioFoundry contacts: one pool (#2058)', () => {
  it('writes the rows a channel or RX list uses before the rest', () => {
    const unused = newTalkGroup('p', 'Unused', 91);
    const called = newTalkGroup('p', 'Called', 2355);
    const listed = newDigitalContact('p', 'Listed', 2_340_001, 'dmr');
    const spare = newDigitalContact('p', 'Spare', 2_340_002, 'dmr');
    const friend = newDigitalContact('p', 'Friend', 2_340_003, 'dmr');
    const list = {
      ...newRxGroupList('p', 'List'),
      members: [{ ref: { kind: 'digitalContact' as const, id: listed.id } }],
    };
    const { bytes } = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          dmrChannel('TG', { kind: 'talkGroup', id: called.id }, 2),
          dmrChannel('Private', { kind: 'digitalContact', id: friend.id }),
        ],
        talkGroups: [row(unused), row(called)],
        digitalContacts: [row(listed), row(spare), row(friend)],
        rxGroupLists: [row(list)],
      }),
    );
    expect(tableNames(bytes)).toEqual(['Called TS2', 'Listed', 'Friend', 'Unused TS1', 'Spare']);
    expect(channelContact(bytes, 1)).toBe(1);
    expect(channelContact(bytes, 2)).toBe(3);
    expect(bytes[RX_LIST_BASE + LIMITS.NAME_MAX]).toBe(2);
  });

  it('keeps a called private contact when the table overflows, and drops unused rows', () => {
    const talkGroups = Array.from({ length: LIMITS.CONTACTS_MAX }, (_, i) =>
      row(newTalkGroup('p', `G${i}`, 100 + i)),
    );
    // Last in the library, so the old end-of-table cut dropped it and wrote the channel with contact 0.
    const friend = newDigitalContact('p', 'Friend', 2_340_003, 'dmr');
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [dmrChannel('Private', { kind: 'digitalContact', id: friend.id })],
        talkGroups,
        digitalContacts: [row(friend)],
      }),
    );
    expect(slotName(bytes, 1)).toBe('Friend');
    expect(channelContact(bytes, 1)).toBe(1);
    expect(tableNames(bytes)).toHaveLength(LIMITS.CONTACTS_MAX);
    expect(slotName(bytes, LIMITS.CONTACTS_MAX)).toBe(`G${LIMITS.CONTACTS_MAX - 2} TS1`);
    const text = messages(warnings);
    expect(text.some((line) => line.startsWith('Dropped 1 contact(s) past the 1024'))).toBe(true);
    expect(text.some((line) => line.includes('was written with no contact'))).toBe(false);
  });

  it('names the channel when its contact cannot be written', () => {
    // 1025 rows something uses: 1022 channels, two RX list members, and one last channel.
    const contacts = Array.from({ length: LIMITS.CONTACTS_MAX + 1 }, (_, i) =>
      newDigitalContact('p', `C${i}`, 2_340_000 + i, 'dmr'),
    );
    const viaChannels = contacts.slice(0, LIMITS.CONTACTS_MAX - 2);
    const list = {
      ...newRxGroupList('p', 'List'),
      members: contacts
        .slice(LIMITS.CONTACTS_MAX - 2, LIMITS.CONTACTS_MAX)
        .map((contact) => ({ ref: { kind: 'digitalContact' as const, id: contact.id } })),
    };
    const lastContact = contacts[LIMITS.CONTACTS_MAX]!;
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          ...viaChannels.map((contact, i) =>
            dmrChannel(`Ch${i}`, { kind: 'digitalContact', id: contact.id }),
          ),
          dmrChannel('Last', { kind: 'digitalContact', id: lastContact.id }),
        ],
        digitalContacts: contacts.map(row),
        rxGroupLists: [row(list)],
      }),
    );
    const lastChannel = viaChannels.length + 1;
    expect(channelContact(bytes, lastChannel - 1)).toBe(viaChannels.length);
    expect(channelContact(bytes, lastChannel)).toBe(0);
    expect(messages(warnings)).toContain(
      `Channel "Last" calls contact "${lastContact.name}", which did not fit in the 1024-slot contact table. ` +
        'The channel was written with no contact, so the radio calls talk group 9 on it.',
    );
  });

  it('says how the table is used per mode', () => {
    const tg = newTalkGroup('p', 'Town', 9);
    const { warnings } = serialiseRadioFoundryCodeplug(assembled({ talkGroups: [row(tg)] }));
    expect(messages(warnings)).toContain('Contact table: 1 of 1024 slots (DMR 1).');
  });
});

function m17Contact(name: string, callsign: string) {
  return { ...newDigitalContact('p', name, 0, 'm17'), callsign };
}

function m17Channel(name: string, destination: string, contactId?: string): AssembledChannel {
  const entity: Channel = {
    ...newChannel('p', name),
    primaryMode: 'm17',
    rxFrequency: 433_475_000,
    txFrequency: 433_475_000,
    modeProfiles: [
      {
        mode: 'm17',
        can: 0,
        destination,
        ...(contactId
          ? { destinationRef: { kind: 'digitalContact' as const, id: contactId } }
          : {}),
      },
    ],
  };
  return { entity, wireName: name };
}

function slotBytes(bytes: Uint8Array, slot: number): number[] {
  return [...bytes.subarray(slotOffset(slot), slotOffset(slot) + CONTACT_RECORD_SIZE)];
}

describe('RadioFoundry contacts: M17 contacts (#2060)', () => {
  it('writes the record of m17-codeplug.md 5.1: Paddy, MM9PDY', () => {
    const { bytes, m17ContactCount } = serialiseRadioFoundryCodeplug(
      assembled({ digitalContacts: [row(m17Contact('Paddy', 'MM9PDY'))] }),
    );
    const name = [...new TextEncoder().encode('Paddy')];
    expect(slotBytes(bytes, 1)).toEqual([
      ...name,
      ...Array.from({ length: 16 - name.length }, () => 0xff),
      ...[0x00, 0x00, 0x99, 0x43, 0x86, 0x43, 0x15, 0x01],
    ]);
    expect(m17ContactCount).toBe(1);
  });

  it('puts M17 contacts after DMR in each group, and a picked one before unused DMR rows', () => {
    const picked = m17Contact('Reflector', 'M17-M17 A');
    const spare = m17Contact('Paddy', 'MM9PDY');
    const tg = newTalkGroup('p', 'Called', 2355);
    const unusedTg = newTalkGroup('p', 'Unused', 91);
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          dmrChannel('DMR', { kind: 'talkGroup', id: tg.id }),
          m17Channel('M17', 'M17-M17 A', picked.id),
        ],
        talkGroups: [row(unusedTg), row(tg)],
        digitalContacts: [row(spare), row(picked)],
      }),
    );
    expect(tableNames(bytes)).toEqual(['Called TS1', 'Reflector', 'Unused TS1', 'Paddy']);
    expect(messages(warnings)).toContain('Contact table: 4 of 1024 slots (DMR 2, M17 2).');
    // The M17 channel is channel 2. It carries the callsign in its tag and no contact slot.
    expect(channelContact(bytes, 2)).toBe(0);
  });

  it('never gives an RX list an M17 slot', () => {
    const contact = m17Contact('Paddy', 'MM9PDY');
    const list = {
      ...newRxGroupList('p', 'List'),
      members: [{ ref: { kind: 'digitalContact' as const, id: contact.id } }],
    };
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({ digitalContacts: [row(contact)], rxGroupLists: [row(list)] }),
    );
    expect(tableNames(bytes)).toEqual(['Paddy']);
    expect(bytes[RX_LIST_LENGTH]).toBe(0);
    expect(messages(warnings)).toContain(
      'RX list "List" skipped 1 member(s) that are not in the contact table.',
    );
  });

  it('writes one record per callsign and drops a contact with no valid callsign', () => {
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({
        digitalContacts: [
          row(m17Contact('First', 'MM9PDY')),
          row(m17Contact('Second', 'mm9pdy')),
          row(m17Contact('Everyone', 'ALL')),
        ],
      }),
    );
    expect(tableNames(bytes)).toEqual(['First']);
    const text = messages(warnings);
    expect(text).toContain(
      'M17 contact "Second" was dropped: "First" already has the callsign MM9PDY.',
    );
    expect(text).toContain('M17 contact "Everyone" was dropped: "ALL" is not an M17 callsign.');
  });

  it('reads its own image back: the contacts, and the channel pointing at its contact', () => {
    const picked = m17Contact('Reflector', 'M17-M17 A');
    const echo = m17Contact('Parrot', 'ECHO');
    const friend = newDigitalContact('p', 'Friend', 2_340_003, 'dmr');
    const file = radiofoundryExportAdapter.serialise(
      assembled({
        channels: [m17Channel('Refl', 'M17-M17 A', picked.id), m17Channel('Echo', 'ECHO')],
        digitalContacts: [row(friend), row(picked), row(echo)],
      }),
    );
    expect(messages(file.warnings)).toContain(RADIOFOUNDRY_M17_CONTACTS_FILE_NOTE);
    const parsed = parseRadioFoundryCodeplug(file.bytes, 'p');
    expect(
      parsed.digitalContacts?.map((c) => [c.name, c.modes.join('+'), c.digitalId, c.callsign]),
    ).toEqual([
      ['Reflector', 'm17', 0, 'M17-M17 A'],
      ['Friend', 'dmr', 2_340_003, ''],
      ['Parrot', 'm17', 0, 'ECHO'],
    ]);
    const reflector = parsed.digitalContacts!.find((c) => c.name === 'Reflector')!;
    const profiles = parsed.channels.map((channel) => channel.modeProfiles[0]);
    expect(profiles[0]).toMatchObject({
      mode: 'm17',
      destination: 'M17-M17 A',
      destinationRef: { kind: 'digitalContact', id: reflector.id },
    });
    // ECHO is a fixed row: it stays text even though a contact has that callsign.
    expect(profiles[1]).toMatchObject({ mode: 'm17', destination: 'ECHO' });
    expect(profiles[1]).not.toHaveProperty('destinationRef');
  });

  it('says nothing about M17 contacts in a file that has none', () => {
    const file = radiofoundryExportAdapter.serialise(assembled());
    expect(messages(file.warnings)).not.toContain(RADIOFOUNDRY_M17_CONTACTS_FILE_NOTE);
  });

  it('reads a contact of another kind as not imported, with a note', () => {
    const { bytes } = serialiseRadioFoundryCodeplug(
      assembled({ digitalContacts: [row(m17Contact('Paddy', 'MM9PDY'))] }),
    );
    const image = bytes.slice();
    const other = image.subarray(slotOffset(2), slotOffset(3));
    other.fill(0xff);
    other.set(new TextEncoder().encode('Other'), 0);
    other.set([1, 2, 3, 4, 0x85, 5, 6, 0x01], 0x10);
    // A kind-6 record whose address is not valid (0) is kept by the radio and never listed.
    const bad = image.subarray(slotOffset(3), slotOffset(4));
    bad.fill(0xff);
    bad.set(new TextEncoder().encode('Bad'), 0);
    bad.set([0, 0, 0, 0, 0x86, 0, 0, 0x01], 0x10);
    const parsed = parseRadioFoundryCodeplug(image, 'p');
    expect(parsed.digitalContacts?.map((c) => c.name)).toEqual(['Paddy']);
    expect(parsed.talkGroups).toEqual([]);
    expect(parsed.warnings.some((line) => line.startsWith('2 contacts are of a kind'))).toBe(true);
  });
});

function numericRecord(bytes: Uint8Array, slot: number): { id: string; type: number; ts: number } {
  const at = slotOffset(slot);
  const id = [...bytes.subarray(at + 0x10, at + 0x14)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return { id, type: bytes[at + 0x14]!, ts: bytes[at + 0x17]! };
}

describe('RadioFoundry contacts: P25 and NXDN (#1938)', () => {
  it('writes talk groups as group records and contacts as private records, after DMR', () => {
    const dmrTg = newTalkGroup('p', 'Scotland', 2355, 'dmr');
    const dmrContact = newDigitalContact('p', 'Alice', 2_340_001, 'dmr');
    const nxdnTg = newTalkGroup('p', 'NX Wide', 65000, 'nxdn');
    const nxdnAll = newTalkGroup('p', 'NX All', 65535, 'nxdn');
    const nxdnContact = newDigitalContact('p', 'NX Bob', 1234, 'nxdn');
    const p25Tg = newTalkGroup('p', 'P25 Ops', 100, 'p25');
    const p25Contact = newDigitalContact('p', 'P25 Carol', 0xfffffe, 'p25');
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({
        // Library order puts the other modes first; the pool still writes DMR first.
        talkGroups: [row(nxdnTg), row(p25Tg), row(nxdnAll), row(dmrTg)],
        digitalContacts: [row(p25Contact), row(nxdnContact), row(dmrContact)],
      }),
    );
    expect(tableNames(bytes)).toEqual([
      'Scotland TS1',
      'Alice',
      'NX Wide',
      'NX All',
      'NX Bob',
      'P25 Ops',
      'P25 Carol',
    ]);
    // Group = type 0, private = type 1; no timeslot override; the ID in BCD.
    expect(numericRecord(bytes, 3)).toEqual({ id: '00065000', type: 0, ts: 0x01 });
    expect(numericRecord(bytes, 4)).toEqual({ id: '00065535', type: 0, ts: 0x01 });
    expect(numericRecord(bytes, 5)).toEqual({ id: '00001234', type: 1, ts: 0x01 });
    expect(numericRecord(bytes, 6)).toEqual({ id: '00000100', type: 0, ts: 0x01 });
    expect(numericRecord(bytes, 7)).toEqual({ id: '16777214', type: 1, ts: 0x01 });
    const text = messages(warnings);
    expect(text).toContain('Contact table: 7 of 1024 slots (DMR 2, NXDN 3, P25 2).');
    expect(text.some((line) => line.includes('was dropped'))).toBe(false);
  });

  it.each([
    ['NXDN talk group', newTalkGroup('p', 'Bad', 65536, 'nxdn'), '1-65535'],
    ['NXDN talk group', newTalkGroup('p', 'Bad', 0, 'nxdn'), '1-65535'],
    ['P25 talk group', newTalkGroup('p', 'Bad', 70000, 'p25'), '1-65535'],
  ])('leaves out a %s whose ID is out of range', (label, talkGroup, range) => {
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({ talkGroups: [row(talkGroup)] }),
    );
    expect(tableNames(bytes)).toEqual([]);
    expect(messages(warnings)).toContain(
      `${label} "Bad" was dropped: ID ${talkGroup.digitalId} is outside ${range}.`,
    );
  });

  it.each([
    ['NXDN contact', newDigitalContact('p', 'Bad', 65520, 'nxdn'), '1-65519'],
    ['NXDN contact', newDigitalContact('p', 'Bad', 65535, 'nxdn'), '1-65519'],
    ['P25 contact', newDigitalContact('p', 'Bad', 0xffffff, 'p25'), '1-16777214'],
    ['P25 contact', newDigitalContact('p', 'Bad', 0, 'p25'), '1-16777214'],
  ])('leaves out a %s whose ID is out of range', (label, contact, range) => {
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({ digitalContacts: [row(contact)] }),
    );
    expect(tableNames(bytes)).toEqual([]);
    expect(messages(warnings)).toContain(
      `${label} "Bad" was dropped: ID ${contactPrimaryId(contact)} is outside ${range}.`,
    );
  });

  it('shares a slot between rows with the same record and keeps a different name apart', () => {
    const { bytes } = serialiseRadioFoundryCodeplug(
      assembled({
        talkGroups: [
          row(newTalkGroup('p', 'Ops', 100, 'nxdn')),
          row(newTalkGroup('p', 'Ops', 100, 'p25')),
          row(newTalkGroup('p', 'Ops 2', 100, 'p25')),
        ],
      }),
    );
    expect(tableNames(bytes)).toEqual(['Ops', 'Ops 2']);
  });

  it('puts a DMR contact before an NXDN contact with the same number', () => {
    const { bytes } = serialiseRadioFoundryCodeplug(
      assembled({
        digitalContacts: [
          row(newDigitalContact('p', 'NX 3100', 3100, 'nxdn')),
          row(newDigitalContact('p', 'DMR 3100', 3100, 'dmr')),
        ],
      }),
    );
    expect(tableNames(bytes)).toEqual(['DMR 3100', 'NX 3100']);
  });

  it('never gives a DMR channel or an RX list a P25 or NXDN record', () => {
    const nxdnTg = newTalkGroup('p', 'NX Wide', 65000, 'nxdn');
    const nxdnContact = newDigitalContact('p', 'NX Bob', 1234, 'nxdn');
    const list = {
      ...newRxGroupList('p', 'List'),
      members: [{ ref: { kind: 'digitalContact' as const, id: nxdnContact.id } }],
    };
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [dmrChannel('DMR', { kind: 'talkGroup', id: nxdnTg.id })],
        talkGroups: [row(nxdnTg)],
        digitalContacts: [row(nxdnContact)],
        rxGroupLists: [row(list)],
      }),
    );
    expect(channelContact(bytes, 1)).toBe(0);
    expect(bytes[RX_LIST_LENGTH]).toBe(0);
    expect(messages(warnings)).toContain(
      'Channel "DMR" calls talk group "NX Wide", which is not in the contact table. ' +
        'The channel was written with no contact, so the radio calls talk group 9 on it.',
    );
  });

  it('names a dropped dPMR talk group and contact as dPMR', () => {
    const { warnings } = serialiseRadioFoundryCodeplug(
      assembled({
        talkGroups: [row(newTalkGroup('p', 'Club', 1, 'dpmr'))],
        digitalContacts: [row(newDigitalContact('p', 'Dave', 5, 'dpmr'))],
      }),
    );
    const text = messages(warnings);
    expect(text).toContain('Talk group "Club" was dropped: this codeplug has no dPMR talk groups.');
    expect(text).toContain('Contact "Dave" was dropped: this codeplug has no dPMR contacts.');
  });

  it('still drops a mode the radio has no contacts for', () => {
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({
        talkGroups: [row(newTalkGroup('p', 'Reflector', 1, 'dstar'))],
        digitalContacts: [row(newDigitalContact('p', 'Dave', 5, 'ysf'))],
      }),
    );
    expect(tableNames(bytes)).toEqual([]);
    const text = messages(warnings);
    expect(text).toContain(
      'Talk group "Reflector" was dropped: this codeplug has no DSTAR talk groups.',
    );
    expect(text).toContain('Contact "Dave" was dropped: this codeplug has no YSF contacts.');
  });
});

function nxdnChannel(name: string, contactRef: EntityRef): AssembledChannel {
  const entity: Channel = {
    ...newChannel('p', name),
    primaryMode: 'nxdn',
    rxFrequency: 434_000_000,
    txFrequency: 434_000_000,
    modeProfiles: [
      {
        mode: 'nxdn',
        rxRan: 1,
        txRan: 1,
        ownDigitalIdId: null,
        contactRef,
        rxGroupListId: null,
        nxdnRate: 'nxdn48',
      },
    ],
  };
  return { entity, wireName: name };
}

describe('RadioFoundry contacts: one contact with several modes', () => {
  function paddy() {
    return {
      ...newDigitalContact('p', 'Paddy', 2_340_001, 'dmr'),
      modes: ['dmr', 'nxdn', 'm17'] as DigitalChannelMode[],
      nxdnId: 1234,
      callsign: 'MM9PDY',
    };
  }

  it('writes a row per mode, and each channel gets the row of its own mode', () => {
    const contact = paddy();
    const ref: EntityRef = { kind: 'digitalContact', id: contact.id };
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({
        // The M17 and NXDN channels come first: slot order is still DMR, NXDN, M17.
        channels: [
          m17Channel('M17 ch', 'MM9PDY', contact.id),
          nxdnChannel('NXDN ch', ref),
          dmrChannel('DMR ch', ref),
        ],
        digitalContacts: [row(contact)],
        ownDigitalIds: [ownId(), { ...newOwnDigitalId('p', 'nxdn', 'NX', 4321), isDefault: true }],
      }),
    );
    expect(tableNames(bytes)).toEqual(['Paddy', 'Paddy', 'Paddy']);
    // DMR row: the DMR ID. NXDN row: the NXDN ID. Both private records.
    expect(numericRecord(bytes, 1)).toEqual({ id: '02340001', type: 1, ts: 0x01 });
    expect(numericRecord(bytes, 2)).toEqual({ id: '00001234', type: 1, ts: 0x01 });
    // M17 row: a 0x86 kind record holding the callsign, not a number.
    expect(bytes[slotOffset(3) + 0x14]).toBe(0x86);
    expect(slotBytes(bytes, 3).slice(0x10)).toEqual(
      slotBytes(
        serialiseRadioFoundryCodeplug(
          assembled({ digitalContacts: [row(m17Contact('Paddy', 'MM9PDY'))] }),
        ).bytes,
        1,
      ).slice(0x10),
    );
    // Channel 2 is NXDN, channel 3 is DMR: each points at its own mode's row, never another's.
    expect(channelContact(bytes, 2)).toBe(2);
    expect(channelContact(bytes, 3)).toBe(1);
    const text = messages(warnings);
    expect(text).toContain('Contact table: 3 of 1024 slots (DMR 1, NXDN 1, M17 1).');
    expect(text.some((line) => line.includes('written with no contact'))).toBe(false);
  });

  it('gives a DMR RX list member the DMR row of a contact that also has NXDN', () => {
    const contact = paddy();
    const list = {
      ...newRxGroupList('p', 'Friends'),
      members: [{ ref: { kind: 'digitalContact' as const, id: contact.id } }],
    };
    const { bytes } = serialiseRadioFoundryCodeplug(
      assembled({ digitalContacts: [row(contact)], rxGroupLists: [row(list)] }),
    );
    expect(bytes[RX_LIST_BASE + LIMITS.NAME_MAX]).toBe(1);
  });

  it('leaves out only the mode whose ID is out of range', () => {
    const contact = { ...paddy(), nxdnId: 70_000 };
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({ digitalContacts: [row(contact)] }),
    );
    expect(tableNames(bytes)).toEqual(['Paddy', 'Paddy']);
    expect(numericRecord(bytes, 1).id).toBe('02340001');
    expect(bytes[slotOffset(2) + 0x14]).toBe(0x86);
    expect(messages(warnings)).toContain(
      'NXDN contact "Paddy" was dropped: ID 70000 is outside 1-65519.',
    );
  });

  it('shares one slot between a DMR row and a P25 row with the same number', () => {
    const contact = {
      ...newDigitalContact('p', 'Carol', 2_340_009, 'dmr'),
      modes: ['dmr', 'p25'] as DigitalChannelMode[],
      p25Id: 2_340_009,
    };
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({ digitalContacts: [row(contact)] }),
    );
    expect(tableNames(bytes)).toEqual(['Carol']);
    expect(messages(warnings)).toContain('Contact table: 1 of 1024 slots (DMR 1).');
  });

  it('reads a record that a DMR and an NXDN channel share as one contact with both modes', () => {
    const contact = { ...paddy(), modes: ['dmr', 'nxdn'] as DigitalChannelMode[], nxdnId: 2001 };
    contact.digitalId = 2001;
    const ref: EntityRef = { kind: 'digitalContact', id: contact.id };
    const file = radiofoundryExportAdapter.serialise(
      assembled({
        channels: [dmrChannel('DMR ch', ref), nxdnChannel('NXDN ch', ref)],
        digitalContacts: [row(contact)],
        ownDigitalIds: [ownId(), { ...newOwnDigitalId('p', 'nxdn', 'NX', 4321), isDefault: true }],
      }),
    );
    const parsed = parseRadioFoundryCodeplug(file.bytes, 'p');
    expect(
      parsed.digitalContacts?.map((c) => [c.name, c.modes, c.digitalId, c.nxdnId ?? null]),
    ).toEqual([['Paddy', ['dmr', 'nxdn'], 2001, 2001]]);
    const only = parsed.digitalContacts![0]!;
    const refs = parsed.channels.map((channel) => {
      const profile = channel.modeProfiles.find((p) => p.mode === 'dmr' || p.mode === 'nxdn');
      return profile && 'contactRef' in profile ? profile.contactRef?.id : undefined;
    });
    expect(refs).toEqual([only.id, only.id]);
  });
});
