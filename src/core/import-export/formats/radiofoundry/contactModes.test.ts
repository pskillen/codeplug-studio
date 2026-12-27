// Each contact's mode on the wire and back (#2075). Expected checks come from node's zlib.
import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  newChannel,
  newDigitalContact,
  newOwnDigitalId,
  newRxGroupList,
  newTalkGroup,
} from '@core/domain/factories.ts';
import type {
  Channel,
  ChannelModeProfile,
  DigitalContact,
  OwnDigitalId,
  TalkGroup,
} from '@core/models/library.ts';
import type { DigitalChannelMode, EntityRef } from '@core/models/libraryTypes.ts';
import type { AssembledBuild, AssembledChannel } from '@core/services/assemble.ts';
import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';
import {
  CONTACT_BASE,
  CONTACT_RECORD_SIZE,
  SETTINGS_AREA_ADDRESS,
  channelSlotAddress,
} from './layout.ts';
import { radiofoundryExportAdapter } from './adapter.ts';
import { parseRadioFoundryCodeplug } from './parse.ts';
import { serialiseRadioFoundryCodeplug } from './serialise.ts';
import { encodeRadioFoundrySettingsSector } from './settingsAreaWrite.ts';

const SLOTS = RADIOFOUNDRY_LIMITS.CONTACTS_MAX;

function assembled(overrides: Partial<AssembledBuild> = {}): AssembledBuild {
  const ids: OwnDigitalId[] = [
    { ...newOwnDigitalId('p', 'dmr', 'MM9PDY', 2_351_234), isDefault: true },
    { ...newOwnDigitalId('p', 'nxdn', 'NX', 4321), isDefault: true },
    { ...newOwnDigitalId('p', 'p25', 'P', 4322), isDefault: true },
  ];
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
    ownDigitalIds: ids,
    ...overrides,
  };
}

function row<T extends { name: string }>(entity: T): { entity: T; wireName: string } {
  return { entity, wireName: entity.name };
}

function contact(
  name: string,
  id: number,
  modes: DigitalChannelMode[],
  ids: Partial<DigitalContact> = {},
): DigitalContact {
  return {
    ...newDigitalContact('p', name, id, 'dmr'),
    modes,
    digitalId: modes.includes('dmr') ? id : 0,
    ...(modes.includes('p25') ? { p25Id: id } : {}),
    ...(modes.includes('nxdn') ? { nxdnId: id } : {}),
    ...ids,
  };
}

function ref(row: TalkGroup | DigitalContact): EntityRef {
  return { kind: 'modes' in row ? 'digitalContact' : 'talkGroup', id: row.id };
}

function channel(name: string, mode: 'dmr' | 'p25' | 'nxdn', contactRef: EntityRef) {
  const common = { contactRef, ownDigitalIdId: null, rxGroupListId: null };
  const profile: ChannelModeProfile =
    mode === 'dmr'
      ? { ...common, mode, colourCode: 1, timeslot: 1 }
      : mode === 'p25'
        ? { ...common, mode, rxNac: 0x293, txNac: null, squelchMode: null, operatingMode: null }
        : { ...common, mode, rxRan: 1, txRan: null, nxdnRate: 'nxdn48' };
  const entity: Channel = {
    ...newChannel('p', name),
    primaryMode: mode,
    rxFrequency: 430_125_000,
    txFrequency: 430_125_000,
    modeProfiles: [profile],
  };
  return { entity, wireName: name } satisfies AssembledChannel;
}

function record(bytes: Uint8Array, slot: number): Uint8Array {
  const offset = CONTACT_BASE + (slot - 1) * CONTACT_RECORD_SIZE;
  return bytes.subarray(offset, offset + CONTACT_RECORD_SIZE);
}

function table(bytes: Uint8Array): Uint8Array[] {
  return Array.from({ length: SLOTS }, (_, i) => record(bytes, i + 1)).filter((r) => r[0] !== 0xff);
}

function name(bytes: Uint8Array): string {
  const end = bytes.indexOf(0xff);
  return new TextDecoder().decode(bytes.subarray(0, end < 0 ? 16 : Math.min(end, 16)));
}

/** The check a scope must carry: zlib's CRC-32 over ID, call type and scope. */
function check(bytes: Uint8Array, scope: number): number {
  return crc32(Uint8Array.of(...bytes.subarray(0x10, 0x15), scope)) & 0xff;
}

/** `[name, scope, check ok]` of every slot in use. */
function scopes(bytes: Uint8Array) {
  return table(bytes).map((r) => {
    const scope = r[0x15]!;
    const good = scope === 0 ? r[0x16] === 0 : r[0x16] === check(r, scope);
    return [name(r), scope, good];
  });
}

/** Put a scope on a slot, as another writer would. */
function setScope(bytes: Uint8Array, slot: number, scope: number, checkByte?: number): void {
  const r = record(bytes, slot);
  r[0x15] = scope;
  r[0x16] = checkByte ?? check(r, scope);
}

function setSystems(bytes: Uint8Array, types: Record<number, number>): void {
  const encoded = encodeRadioFoundrySettingsSector(
    Object.entries(types).map(([n, type]) => {
      const value = new Uint8Array(28);
      value[0] = type;
      return { key: 0x0100 + Number(n), value };
    }),
  );
  if (!encoded.ok) throw new Error('settings area overflow');
  bytes.set(encoded.sector, SETTINGS_AREA_ADDRESS);
}

const write = (build: Partial<AssembledBuild>) =>
  radiofoundryExportAdapter.serialise(assembled(build)).bytes as Uint8Array;

const read = (bytes: Uint8Array) => parseRadioFoundryCodeplug(bytes, 'p');

const contactRows = (parsed: ReturnType<typeof read>) =>
  parsed.digitalContacts!.map((c) => [
    c.name,
    c.modes,
    c.digitalId,
    c.p25Id ?? null,
    c.nxdnId ?? null,
  ]);

const groupRows = (parsed: ReturnType<typeof read>) =>
  parsed.talkGroups!.map((t) => [t.name, t.mode, t.digitalId]);

/** The contact table of a read codeplug, written again. */
function rewrite(bytes: Uint8Array): Uint8Array {
  const parsed = read(bytes);
  return write({
    talkGroups: parsed.talkGroups!.map(row),
    digitalContacts: parsed.digitalContacts!.map(row),
  });
}

describe('writing contact modes', () => {
  it('marks every DMR, P25 and NXDN record with its mode, timeslot copies as DMR', () => {
    const bytes = write({
      talkGroups: [
        row(newTalkGroup('p', 'Scotland', 2355, 'dmr')),
        row(newTalkGroup('p', 'NX Wide', 65000, 'nxdn')),
        row(newTalkGroup('p', 'P25 Ops', 100, 'p25')),
      ],
      digitalContacts: [
        row(contact('Alice', 2_340_001, ['dmr'])),
        row(contact('Bob', 1234, ['nxdn'])),
        row(contact('Carol', 9000, ['p25'])),
      ],
    });
    expect(scopes(bytes)).toEqual([
      ['Scotland TS1', 1, true],
      ['Alice', 1, true],
      ['NX Wide', 4, true],
      ['Bob', 4, true],
      ['P25 Ops', 2, true],
      ['Carol', 2, true],
    ]);
    // Only a DMR record may carry a timeslot override.
    for (const r of table(bytes)) {
      if ((r[0x15]! & 1) === 0) expect(r[0x17]).toBe(0x01);
    }
  });

  it.each([
    ['DMR and P25', ['dmr', 'p25'], 3],
    ['DMR and NXDN', ['dmr', 'nxdn'], 5],
    ['P25 and NXDN', ['p25', 'nxdn'], 6],
    ['all three, stored as none', ['dmr', 'p25', 'nxdn'], 0],
  ] as const)('shares one slot for the same number and name in %s', (_label, modes, scope) => {
    const bytes = write({ digitalContacts: [row(contact('Paddy', 2001, [...modes]))] });
    expect(scopes(bytes)).toEqual([['Paddy', scope, true]]);
  });

  it('gives the same number under different names a slot and a mode each', () => {
    const bytes = write({
      digitalContacts: [
        row(contact('DMR 3100', 3100, ['dmr'])),
        row(contact('NX 3100', 3100, ['nxdn'])),
        row(contact('P25 3100', 3100, ['p25'])),
      ],
    });
    expect(scopes(bytes)).toEqual([
      ['DMR 3100', 1, true],
      ['NX 3100', 4, true],
      ['P25 3100', 2, true],
    ]);
  });

  it('fills 1,024 slots with shared rows, each marked for both modes', () => {
    const many = Array.from({ length: SLOTS }, (_, i) =>
      row(contact(`C${i + 1}`, 1000 + i, ['dmr', 'p25'])),
    );
    const out = serialiseRadioFoundryCodeplug(assembled({ digitalContacts: many }));
    const stored = scopes(out.bytes);
    expect(stored).toHaveLength(SLOTS);
    expect(stored.every(([, scope, good]) => scope === 3 && good)).toBe(true);
    expect(out.warnings.some((w) => JSON.stringify(w).includes('Dropped'))).toBe(false);
  });

  it('leaves an M17 record byte for byte beside a marked one', () => {
    const m17 = { ...newDigitalContact('p', 'Paddy', 0, 'm17'), callsign: 'MM9PDY' };
    const bytes = write({ digitalContacts: [row(contact('Alice', 1, ['dmr'])), row(m17)] });
    expect(record(bytes, 1)[0x15]).toBe(1);
    expect([...record(bytes, 2).subarray(0x10)]).toEqual([
      0x00, 0x00, 0x99, 0x43, 0x86, 0x43, 0x15, 0x01,
    ]);
  });
});

describe('reading contact modes', () => {
  it('gives unreferenced P25 and NXDN contacts back their modes, and the same table', () => {
    const bytes = write({
      digitalContacts: [
        row(contact('Carol', 9000, ['p25'])),
        row(contact('Bob', 1234, ['nxdn'])),
        row(contact('Paddy', 2001, ['p25', 'nxdn'])),
      ],
    });
    const parsed = read(bytes);
    expect(contactRows(parsed)).toEqual([
      ['Bob', ['nxdn'], 0, null, 1234],
      ['Paddy', ['p25', 'nxdn'], 0, 2001, 2001],
      ['Carol', ['p25'], 0, 9000, null],
    ]);
    expect(table(rewrite(bytes))).toEqual(table(bytes));
  });

  it('reads a shared talk group as one talk group per mode, and writes the same table', () => {
    const bytes = write({
      talkGroups: [
        row(newTalkGroup('p', 'Ops', 100, 'nxdn')),
        row(newTalkGroup('p', 'Ops', 100, 'p25')),
      ],
    });
    expect(scopes(bytes)).toEqual([['Ops', 6, true]]);
    expect(groupRows(read(bytes))).toEqual([
      ['Ops', 'p25', 100],
      ['Ops', 'nxdn', 100],
    ]);
    expect(table(rewrite(bytes))).toEqual(table(bytes));
  });

  it('keeps timeslot copies DMR beside a P25 group of the same number', () => {
    const bytes = write({
      talkGroups: [
        row(newTalkGroup('p', 'Ops', 100, 'dmr')),
        row(newTalkGroup('p', 'Ops', 100, 'p25')),
      ],
    });
    expect(groupRows(read(bytes))).toEqual([
      ['Ops', 'dmr', 100],
      ['Ops', 'p25', 100],
    ]);
    expect(table(rewrite(bytes))).toEqual(table(bytes));
  });

  it('adds DMR to a P25-only record that a DMR channel and an RX list use', () => {
    const alice = contact('Alice', 9000, ['dmr']);
    const tg = newTalkGroup('p', 'Ops', 100, 'dmr');
    const list = { ...newRxGroupList('p', 'Friends'), members: [{ ref: ref(alice) }] };
    const bytes = write({
      channels: [channel('Calls Ops', 'dmr', ref(tg))],
      talkGroups: [row(tg)],
      digitalContacts: [row(alice)],
      rxGroupLists: [row(list)],
    });
    expect(table(bytes).map(name)).toEqual(['Ops TS1', 'Alice']);
    // No timeslot override, as on a talk group made on the radio.
    record(bytes, 1)[0x17] = 0x01;
    setScope(bytes, 1, 2);
    setScope(bytes, 2, 2);
    const parsed = read(bytes);
    expect(contactRows(parsed)).toEqual([['Alice', ['dmr', 'p25'], 9000, 9000, null]]);
    expect(groupRows(parsed)).toEqual([
      ['Ops TS1', 'p25', 100],
      ['Ops TS1', 'dmr', 100],
    ]);
    const dmrGroup = parsed.talkGroups!.find((t) => t.mode === 'dmr')!;
    const profile = parsed.channels[0]!.modeProfiles[0]!;
    expect(profile.mode === 'dmr' && profile.contactRef?.id).toBe(dmrGroup.id);
    expect(parsed.rxGroupLists![0]!.members[0]!.ref.id).toBe(parsed.digitalContacts![0]!.id);
  });

  it.each(['p25', 'nxdn'] as const)('adds %s to a DMR-only record such a channel uses', (mode) => {
    const unit = contact('Unit', 1234, [mode]);
    const group = newTalkGroup('p', 'Wide', 200, mode);
    const bytes = write({
      channels: [channel('Unit', mode, ref(unit)), channel('Wide', mode, ref(group))],
      talkGroups: [row(group)],
      digitalContacts: [row(unit)],
    });
    table(bytes).forEach((_, i) => setScope(bytes, i + 1, 1));
    const parsed = read(bytes);
    const [only] = parsed.digitalContacts!;
    expect(only!.modes).toEqual(mode === 'p25' ? ['dmr', 'p25'] : ['dmr', 'nxdn']);
    expect(mode === 'p25' ? only!.p25Id : only!.nxdnId).toBe(1234);
    expect(groupRows(parsed).map((t) => t[1])).toEqual(['dmr', mode]);
    const targets = parsed.channels.map((c) => {
      const profile = c.modeProfiles[0]!;
      return 'contactRef' in profile ? profile.contactRef?.id : null;
    });
    expect(targets).toEqual([only!.id, parsed.talkGroups!.find((t) => t.mode === mode)!.id]);
  });

  it('reads a P25 and DMR record with a timeslot override as one group of each', () => {
    const bytes = write({ talkGroups: [row(newTalkGroup('p', 'Ops', 100, 'dmr'))] });
    setScope(bytes, 1, 3);
    expect(groupRows(read(bytes))).toEqual([
      ['Ops', 'dmr', 100],
      ['Ops', 'p25', 100],
    ]);
  });

  it('ignores a scope whose check does not match, and keeps the contact', () => {
    const bytes = write({
      digitalContacts: [row(contact('Good', 1, ['dmr'])), row(contact('Bad', 2, ['dmr']))],
    });
    setScope(bytes, 1, 2);
    setScope(bytes, 2, 2, check(record(bytes, 2), 2) ^ 1);
    expect(contactRows(read(bytes))).toEqual([
      ['Good', ['p25'], 0, 1, null],
      ['Bad', ['dmr'], 2, null, null],
    ]);
  });

  it('reads a system scope as its mode and says so once', () => {
    const names = ['Trunk', 'Conv', 'Unknown', 'Missing'];
    const bytes = write({
      digitalContacts: names.map((n, i) => row(contact(n, i + 1, ['dmr']))),
    });
    setSystems(bytes, { 0: 3, 1: 4, 2: 0x77 });
    names.forEach((_, i) => setScope(bytes, i + 1, 0x40 + i));
    const parsed = read(bytes);
    expect(contactRows(parsed)).toEqual([
      ['Trunk', ['p25'], 0, 1, null],
      ['Conv', ['nxdn'], 0, null, 2],
      ['Unknown', ['dmr'], 3, null, null],
      ['Missing', ['dmr'], 4, null, null],
    ]);
    expect(parsed.warnings.filter((w) => w.includes('one system'))).toEqual([
      '2 contacts are for one system only on the radio. Studio cannot hold that. Each was imported for every system of the same mode, and writing stores it that way.',
    ]);
  });
});

describe('a scope on a number its mode cannot hold', () => {
  const leftOut = (parsed: ReturnType<typeof read>) =>
    parsed.warnings.filter((w) => w.includes('cannot be used in'));

  /** A radio table holding one DMR record with no timeslot override, with its scope changed. */
  function scoped(entity: TalkGroup | DigitalContact, scope: number): Uint8Array {
    const bytes = write(
      'modes' in entity ? { digitalContacts: [row(entity)] } : { talkGroups: [row(entity)] },
    );
    record(bytes, 1)[0x17] = 0x01;
    setScope(bytes, 1, scope);
    return bytes;
  }

  /** The number of the first record, from its BCD bytes. */
  const storedNumber = (bytes: Uint8Array) =>
    Number(
      [...record(bytes, 1).subarray(0x10, 0x14)]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join(''),
    );

  it.each([
    ['NXDN', 4],
    ['DMR and NXDN', 5],
  ])('keeps a talk group and a contact scoped %s', (_label, scope) => {
    for (const entity of [
      newTalkGroup('p', 'Big Group', 91000, 'dmr'),
      contact('Big Unit', 2_340_001, ['dmr']),
    ]) {
      const bytes = scoped(entity, scope);
      const parsed = read(bytes);
      expect([...parsed.talkGroups!, ...parsed.digitalContacts!]).toHaveLength(1);
      expect(parsed.talkGroups!.map((t) => t.mode)).not.toContain('nxdn');
      expect(parsed.digitalContacts!.flatMap((c) => c.modes)).not.toContain('nxdn');
      expect(leftOut(parsed)).toEqual([
        '1 contact has a mode that its number cannot be used in. That mode was left out.',
      ]);
      const again = rewrite(bytes);
      expect(table(again)).toHaveLength(1);
      expect(storedNumber(again)).toBe(storedNumber(bytes));
    }
  });

  const SCOPE = { p25: 2, nxdn: 4 } as const;

  it.each([
    ['p25', 'group', 0, null],
    ['p25', 'group', 1, 1],
    ['p25', 'group', 65535, 65535],
    ['p25', 'group', 65536, null],
    ['p25', 'group', 16_777_215, 65535],
    ['p25', 'unit', 0, null],
    ['p25', 'unit', 1, 1],
    ['p25', 'unit', 16_777_214, 16_777_214],
    ['nxdn', 'group', 0, null],
    ['nxdn', 'group', 1, 1],
    ['nxdn', 'group', 65535, 65535],
    ['nxdn', 'group', 65536, null],
    ['nxdn', 'group', 16_777_215, 65535],
    ['nxdn', 'unit', 0, null],
    ['nxdn', 'unit', 1, 1],
    ['nxdn', 'unit', 65519, 65519],
    ['nxdn', 'unit', 65520, null],
  ] as const)('%s %s %i reads as %s and survives a write', (mode, kind, number, asMode) => {
    const bytes = scoped(
      kind === 'group'
        ? newTalkGroup('p', 'Edge', number, 'dmr')
        : contact('Edge', number, ['dmr']),
      SCOPE[mode],
    );
    const parsed = read(bytes);
    const rows = [...parsed.talkGroups!, ...parsed.digitalContacts!];
    expect(rows).toHaveLength(1);
    const got = rows[0]!;
    expect('modes' in got ? got.modes : [got.mode]).toEqual([asMode == null ? 'dmr' : mode]);
    expect(leftOut(parsed)).toHaveLength(asMode == null ? 1 : 0);
    const again = rewrite(bytes);
    expect(table(again)).toHaveLength(1);
    expect(storedNumber(again)).toBe(asMode ?? number);
  });

  it('treats a system scope the same way', () => {
    const bytes = scoped(newTalkGroup('p', 'Big Group', 91000, 'dmr'), 1);
    setSystems(bytes, { 0: 4 });
    setScope(bytes, 1, 0x40);
    const parsed = read(bytes);
    expect(groupRows(parsed)).toEqual([['Big Group TS1', 'dmr', 91000]]);
    expect(leftOut(parsed)).toHaveLength(1);
    expect(parsed.warnings.filter((w) => w.includes('one system'))).toEqual([]);
  });
});

describe('a timeslot override on a record scoped without DMR', () => {
  it('keeps the DMR group, its name and the RX list member slot', () => {
    const tg = newTalkGroup('p', 'Ops', 100, 'dmr');
    const list = {
      ...newRxGroupList('p', 'Friends'),
      members: [{ ref: ref(tg), timeSlotOverride: 2 as const }],
    };
    const bytes = write({
      channels: [channel('Calls Ops', 'dmr', ref(tg))],
      talkGroups: [row(tg)],
      rxGroupLists: [row(list)],
    });
    const slot = table(bytes).findIndex((r) => name(r) === 'Ops TS2') + 1;
    expect(slot).toBeGreaterThan(0);
    setScope(bytes, slot, 2);
    const parsed = read(bytes);
    expect(groupRows(parsed)).toEqual([
      ['Ops', 'dmr', 100],
      ['Ops', 'p25', 100],
    ]);
    const dmr = parsed.talkGroups![0]!;
    expect(parsed.rxGroupLists![0]!.members).toEqual([
      { ref: { kind: 'talkGroup', id: dmr.id }, timeSlotOverride: 2 },
    ]);
  });
});

/** dPMR and YSF have no scope bit, and neither reads the contact table. */
describe.each(['dpmr', 'ysf'] as const)('contact modes beside a %s channel', (mode) => {
  const quiet: ChannelModeProfile =
    mode === 'ysf'
      ? { mode, dgId: 12, wiresDtmfId: '' }
      : {
          mode,
          addressing: 'configured',
          channelCode: null,
          commonId: null,
          calledId: '1234567',
          ownId: null,
          squelchMode: null,
        };
  const FM: ChannelModeProfile = {
    mode: 'fm',
    squelch: null,
    rxTone: 'none',
    txTone: 'none',
    bandwidthKHz: 12.5,
  };

  function quietChannel(wireName: string, others: ChannelModeProfile[] = []): AssembledChannel {
    const base = channel(wireName, 'dmr', { kind: 'talkGroup', id: 'unused' });
    const modeProfiles = [...others, quiet];
    return {
      ...base,
      entity: { ...base.entity, primaryMode: modeProfiles[0]!.mode, modeProfiles },
    };
  }

  /** The contact number a channel record points at. */
  function contactOf(bytes: Uint8Array, number: number): number {
    const at = channelSlotAddress(number).record + 0x2e;
    return bytes[at]! | (bytes[at + 1]! << 8);
  }

  /** One of each: a unit and a group per mode. */
  const library = () => ({
    talkGroups: [
      row(newTalkGroup('p', 'Scotland', 2355, 'dmr')),
      row(newTalkGroup('p', 'NX Wide', 65000, 'nxdn')),
      row(newTalkGroup('p', 'P25 Ops', 100, 'p25')),
    ],
    digitalContacts: [
      row(contact('Alice', 2_340_001, ['dmr'])),
      row(contact('Bob', 1234, ['nxdn'])),
      row(contact('Carol', 9000, ['p25'])),
    ],
  });

  it.each([
    ['alone', []],
    ['with FM', [FM]],
  ])('%s, changes no byte of the contact table and adds no contact on import', (_label, others) => {
    const entries = library();
    const without = write(entries);
    const bytes = write({ ...entries, channels: [quietChannel('Quiet', others)] });
    expect(table(bytes)).toEqual(table(without));
    const parsed = read(bytes);
    expect(parsed.channels.map((c) => c.primaryMode)).toEqual(
      others.length > 0 ? ['fm', mode] : [mode],
    );
    parsed.channels.forEach((_, i) => expect(contactOf(bytes, i + 1)).toBe(0));
    expect(contactRows(parsed)).toEqual(contactRows(read(without)));
    expect(groupRows(parsed)).toEqual(groupRows(read(without)));
    expect(table(rewrite(bytes))).toEqual(table(bytes));
  });

  it('beside DMR on one channel, the DMR half still marks its contact DMR', () => {
    const alice = contact('Alice', 2_340_001, ['dmr']);
    const carol = contact('Carol', 9000, ['p25']);
    const dmr = channel('Both', 'dmr', ref(alice)).entity.modeProfiles;
    const bytes = write({
      channels: [quietChannel('Both', dmr)],
      digitalContacts: [row(carol), row(alice)],
    });
    expect(scopes(bytes)).toEqual([
      ['Alice', 1, true],
      ['Carol', 2, true],
    ]);
    expect([contactOf(bytes, 1), contactOf(bytes, 2)]).toEqual([1, 0]);
    const parsed = read(bytes);
    expect(parsed.channels.map((c) => c.primaryMode)).toEqual(['dmr', mode]);
    expect(contactRows(parsed)).toEqual([
      ['Alice', ['dmr'], 2_340_001, null, null],
      ['Carol', ['p25'], 0, 9000, null],
    ]);
  });

  it('gives a contact no DMR mode even when another writer left its number in the stand-in', () => {
    const bob = contact('Bob', 1234, ['nxdn']);
    const bytes = write({
      channels: [channel('Calls Bob', 'nxdn', ref(bob)), quietChannel('Quiet')],
      digitalContacts: [row(bob)],
    });
    bytes[channelSlotAddress(2).record + 0x2e] = 1;
    expect(contactOf(bytes, 1)).toBe(1);
    const scopedRow = [['Bob', ['nxdn'], 0, null, 1234]];
    expect(contactRows(read(bytes))).toEqual(scopedRow);
    // And with no scope, where the NXDN channel alone decides the contact's mode.
    setScope(bytes, 1, 0, 0);
    expect(contactRows(read(bytes))).toEqual(scopedRow);
  });

  it('writes a contact of both modes as DMR only, and drops one of this mode alone', () => {
    const only = contact('Only', 7, [mode]);
    const out = serialiseRadioFoundryCodeplug(
      assembled({ digitalContacts: [row(contact('Alice', 1, ['dmr', mode])), row(only)] }),
    );
    expect(scopes(out.bytes)).toEqual([['Alice', 1, true]]);
    expect(JSON.stringify(out.warnings)).toContain('Contact \\"Only\\" was dropped');
  });
});
