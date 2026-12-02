import { describe, expect, it } from 'vitest';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import {
  newChannel,
  newDigitalContact,
  newOwnDigitalId,
  newTalkGroup,
} from '@core/domain/factories.ts';
import type { AssembledBuild, AssembledChannel } from '@core/services/assemble.ts';
import type { Channel, ChannelModeProfileNxdn, OwnDigitalId } from '@core/models/library.ts';
import { radiofoundryExportAdapter } from './adapter.ts';
import { RADIOFOUNDRY_KIND_M17, radioFoundryNameCheck } from './channelTags.ts';
import {
  CONTACT_BASE,
  CONTACT_RECORD_SIZE,
  ZONE_BITMAP,
  ZONE_BITMAP_SIZE,
  channelSlotAddress,
} from './layout.ts';
import {
  NXDN_RADIO_WIDE_KEY,
  RADIOFOUNDRY_KIND_NXDN,
  decodeNxdnChannelBlock,
  decodeNxdnUnitIdRecord,
  encodeNxdnChannelBlock,
  encodeNxdnUnitIdRecord,
} from './nxdn.ts';
import { parseRadioFoundryCodeplug } from './parse.ts';
import { RADIOFOUNDRY_NXDN_FIRMWARE_NOTE, serialiseRadioFoundryCodeplug } from './serialise.ts';
import {
  firstSettingsEntry,
  readRadioFoundrySettingsArea,
  settingsAreaSector,
} from './settingsArea.ts';

function nxdnProfile(partial: Partial<ChannelModeProfileNxdn> = {}): ChannelModeProfileNxdn {
  return {
    mode: 'nxdn',
    rxRan: 1,
    txRan: 1,
    ownDigitalIdId: null,
    contactRef: null,
    rxGroupListId: null,
    nxdnRate: 'nxdn48',
    ...partial,
  };
}

const FM = {
  mode: 'fm',
  squelch: null,
  rxTone: 'none',
  txTone: 'none',
  bandwidthKHz: 12.5,
} as const;

function channel(
  name: string,
  profiles: Channel['modeProfiles'],
  primary?: Channel['primaryMode'],
): AssembledChannel {
  const entity: Channel = {
    ...newChannel('p', name),
    rxFrequency: 434_000_000,
    txFrequency: 434_000_000,
    primaryMode: primary,
    modeProfiles: profiles,
  };
  return { entity, wireName: name };
}

function dmrId(): OwnDigitalId {
  return { ...newOwnDigitalId('p', 'dmr', 'MM9PDY', 2_351_234), isDefault: true };
}

function nxdnId(number: number, isDefault = true): OwnDigitalId {
  return { ...newOwnDigitalId('p', 'nxdn', `NX ${number}`, number), isDefault };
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
    ownDigitalIds: [dmrId()],
    ...overrides,
  };
}

function row<T extends { name: string }>(entity: T): { entity: T; wireName: string } {
  return { entity, wireName: entity.name };
}

function recordOf(bytes: Uint8Array, number: number): Uint8Array {
  const at = channelSlotAddress(number).record;
  return bytes.subarray(at, at + 56);
}

function nameOf(record: Uint8Array): string {
  const end = record.subarray(0, 16).indexOf(0xff);
  return new TextDecoder().decode(record.subarray(0, end < 0 ? 16 : end));
}

function messages(image: { warnings: Parameters<typeof formatExportWarning>[0][] }): string[] {
  return image.warnings.map(formatExportWarning);
}

describe('NXDN block and unit ID record (nxdn-codeplug.md 1-2)', () => {
  it.each([
    [{ rxRan: 0, txRan: null, rate: 'nxdn96' as const }, [0x00, 0x00, 0x00]],
    [{ rxRan: 1, txRan: null, rate: 'nxdn48' as const }, [0x04, 0x01, 0x00]],
    [{ rxRan: 63, txRan: 0, rate: 'nxdn96' as const }, [0x00, 0x3f, 0x80]],
    [{ rxRan: 5, txRan: 9, rate: 'nxdn48' as const }, [0x04, 0x05, 0x89]],
  ])('encodes %j as %j and reads it back', (block, bytes) => {
    expect([...encodeNxdnChannelBlock(block)]).toEqual(bytes);
    expect(decodeNxdnChannelBlock(Uint8Array.from(bytes))).toEqual(block);
  });

  it('reads an absent or short block at its zero values, and a RAN above 63 as 0', () => {
    const zero = { rxRan: 0, txRan: null, rate: 'nxdn96' };
    expect(decodeNxdnChannelBlock(undefined)).toEqual(zero);
    expect(decodeNxdnChannelBlock(new Uint8Array(0))).toEqual(zero);
    expect(decodeNxdnChannelBlock(Uint8Array.of(0x00, 0x40))).toEqual(zero);
  });

  it('stores the unit ID little endian and refuses one outside 1-65519', () => {
    expect([...encodeNxdnUnitIdRecord(0x1234)!]).toEqual([0x34, 0x12]);
    expect(decodeNxdnUnitIdRecord(Uint8Array.of(0x34, 0x12))).toBe(0x1234);
    expect(encodeNxdnUnitIdRecord(0)).toBeNull();
    expect(encodeNxdnUnitIdRecord(65520)).toBeNull();
    expect(decodeNxdnUnitIdRecord(Uint8Array.of(0xff, 0xff))).toBeNull();
    expect(decodeNxdnUnitIdRecord(Uint8Array.of(0x01))).toBeNull();
  });
});

describe('RadioFoundry NXDN export', () => {
  it('writes a receive-only DMR stand-in and a kind-4 tag', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('Hotspot', [nxdnProfile({ rxRan: 5, txRan: 9 })])] }),
    );
    const record = recordOf(image.bytes, 1);
    expect(nameOf(record)).toBe('Hotspot');
    // DMR, receive only, 12.5 kHz; no DMR colour code, timeslot, RX list or contact.
    expect(record[0x18]).toBe(1);
    expect(record[0x33]! & 0x04).toBe(0x04);
    expect(record[0x33]! & 0x02).toBe(0);
    expect([record[0x2b], record[0x2c], record[0x2e], record[0x2f], record[0x31]]).toEqual([
      0, 0, 0, 0, 0,
    ]);
    const tag = image.modeSettings!.channelTags.get(1)!;
    const check = radioFoundryNameCheck(record.subarray(0, 16));
    // Kind 4, no system, the name check, transmit allowed, then the block.
    expect([...tag]).toEqual([4, 0xff, check & 0xff, check >> 8, 0x01, 0x04, 0x05, 0x89]);
    expect(image.modeSettings).toMatchObject({ hasNxdn: true, hasM17: false });
  });

  it('clears the transmit flag for a receive-only channel', () => {
    const row = channel('Listen', [nxdnProfile()]);
    row.entity.forbidTransmit = 'forbid';
    const image = serialiseRadioFoundryCodeplug(assembled({ channels: [row] }));
    expect(image.modeSettings!.channelTags.get(1)![4]).toBe(0x00);
  });

  it('leaves the TX RAN to follow the RX RAN, and writes NXDN48 when the rate is not set', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [channel('A', [nxdnProfile({ rxRan: 7, txRan: 7, nxdnRate: null })])],
      }),
    );
    expect([...image.modeSettings!.channelTags.get(1)!.subarray(5)]).toEqual([0x04, 0x07, 0x00]);
    const wide = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('A', [nxdnProfile({ nxdnRate: 'nxdn96' })])] }),
    );
    expect(wide.modeSettings!.channelTags.get(1)![5]).toBe(0x00);
  });

  it('points the channel at its talk target, written with the rows channels use', () => {
    const called = newTalkGroup('p', 'NX Wide', 65000, 'nxdn');
    const friend = newDigitalContact('p', 'NX Bob', 1234, 'nxdn');
    const unusedDmr = newTalkGroup('p', 'Unused', 91, 'dmr');
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          channel('Group', [nxdnProfile({ contactRef: { kind: 'talkGroup', id: called.id } })]),
          channel('Unit', [nxdnProfile({ contactRef: { kind: 'digitalContact', id: friend.id } })]),
          channel('None', [nxdnProfile()]),
        ],
        talkGroups: [row(unusedDmr), row(called)],
        digitalContacts: [row(friend)],
      }),
    );
    const slotName = (slot: number) =>
      nameOf(image.bytes.subarray(CONTACT_BASE + (slot - 1) * CONTACT_RECORD_SIZE));
    expect([slotName(1), slotName(2), slotName(3)]).toEqual(['NX Wide', 'NX Bob', 'Unused TS1']);
    expect(recordOf(image.bytes, 1)[0x2e]).toBe(1);
    expect(recordOf(image.bytes, 2)[0x2e]).toBe(2);
    expect(recordOf(image.bytes, 3)[0x2e]).toBe(0);
    expect(messages(image).some((line) => line.includes('written with no contact'))).toBe(false);
  });

  it('names the channel when its talk target is not an NXDN record', () => {
    const dmrTg = newTalkGroup('p', 'Scotland', 2355, 'dmr');
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          channel('Odd', [nxdnProfile({ contactRef: { kind: 'talkGroup', id: dmrTg.id } })]),
        ],
        talkGroups: [row(dmrTg)],
      }),
    );
    expect(recordOf(image.bytes, 1)[0x2e]).toBe(0);
    expect(messages(image)).toContain(
      'Channel "Odd" calls talk group "Scotland", which is not an NXDN talk group or contact in the contact table. ' +
        'The channel was written with no contact, so the radio calls NXDN group 1 on it.',
    );
  });

  it('stores the default NXDN ID radio-wide and another one on the channel', () => {
    const home = nxdnId(1234);
    const club = nxdnId(4321, false);
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          channel('Mine', [nxdnProfile({ ownDigitalIdId: home.id })]),
          channel('Club', [nxdnProfile({ ownDigitalIdId: club.id })]),
        ],
        ownDigitalIds: [dmrId(), home, club],
      }),
    );
    expect([...image.modeSettings!.nxdnUnitIdRecord!]).toEqual([0xd2, 0x04]);
    const mine = recordOf(image.bytes, 1);
    expect(mine[0x26]! & 0x80).toBe(0);
    const clubRecord = recordOf(image.bytes, 2);
    expect(clubRecord[0x26]! & 0x80).toBe(0x80);
    expect([clubRecord[0x27], clubRecord[0x28], clubRecord[0x29]]).toEqual([0x00, 0x10, 0xe1]);
  });

  it('says the radio keeps its unit ID when no default NXDN ID is set', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('A', [nxdnProfile()])] }),
    );
    expect(image.modeSettings!.nxdnUnitIdRecord).toBeUndefined();
    expect(messages(image).some((line) => line.startsWith('No default NXDN ID is set'))).toBe(true);
  });

  it('splits a multi-mode channel into one channel per mode, and a zone gets every one', () => {
    const hotspot = channel('Hotspot', [
      FM,
      {
        mode: 'dmr',
        colourCode: 1,
        timeslot: 2,
        ownDigitalIdId: null,
        contactRef: null,
        rxGroupListId: null,
      },
      { mode: 'm17', can: 0, destination: '' },
      nxdnProfile(),
    ]);
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [hotspot],
        zones: [{ zoneId: 'z', wireName: 'Home', memberChannelIds: [hotspot.entity.id] }],
      }),
    );
    expect([1, 2, 3, 4].map((n) => nameOf(recordOf(image.bytes, n)))).toEqual([
      'Hotspot-F',
      'Hotspot-D',
      'Hotspot-M17',
      'Hotspot-NX',
    ]);
    const kinds = [...image.modeSettings!.channelTags.entries()].map(([n, tag]) => [n, tag[0]]);
    expect(kinds).toEqual([
      [3, RADIOFOUNDRY_KIND_M17],
      [4, RADIOFOUNDRY_KIND_NXDN],
    ]);
    const zone = ZONE_BITMAP + ZONE_BITMAP_SIZE + 16;
    expect([0, 2, 4, 6, 8].map((at) => image.bytes[zone + at])).toEqual([1, 2, 3, 4, 0]);
  });

  it('keeps NXDN when it is the main mode and modes are not split', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('Hub', [FM, nxdnProfile()], 'nxdn')] }),
      { expandModes: false },
    );
    expect(nameOf(recordOf(image.bytes, 1))).toBe('Hub');
    expect(image.modeSettings!.channelTags.get(1)![0]).toBe(RADIOFOUNDRY_KIND_NXDN);
    expect(messages(image)).toContain('Channel "Hub" has more than one mode; kept NXDN.');
  });

  it('still drops a mode the codeplug does not store', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          channel('P25 only', [
            { mode: 'p25' } as unknown as import('@core/models/library.ts').ChannelModeProfile,
          ]),
        ],
      }),
    );
    expect(messages(image)).toContain(
      'Channel "P25 only" was dropped. This codeplug stores FM, DMR, M17 and NXDN only.',
    );
  });
});

describe('RadioFoundry NXDN file and import', () => {
  const called = newTalkGroup('p', 'NX Wide', 65000, 'nxdn');
  const shared = newDigitalContact('p', 'Bob', 1234, 'nxdn');
  const home = nxdnId(1234);
  const club = nxdnId(4321, false);
  const build = assembled({
    channels: [
      channel('Group', [
        nxdnProfile({ rxRan: 5, txRan: 9, contactRef: { kind: 'talkGroup', id: called.id } }),
      ]),
      channel('Unit', [
        nxdnProfile({
          nxdnRate: 'nxdn96',
          ownDigitalIdId: club.id,
          contactRef: { kind: 'digitalContact', id: shared.id },
        }),
      ]),
      channel('FM', [FM]),
    ],
    talkGroups: [row(called)],
    digitalContacts: [row(shared)],
    ownDigitalIds: [dmrId(), home, club],
  });

  it('writes the tags and the unit ID into the file settings area, with the firmware note', () => {
    const file = radiofoundryExportAdapter.serialise(build);
    const area = readRadioFoundrySettingsArea(settingsAreaSector(file.bytes));
    expect(area.state).toBe('valid');
    expect(firstSettingsEntry(area, 0x0400)?.value[0]).toBe(RADIOFOUNDRY_KIND_NXDN);
    expect([...firstSettingsEntry(area, NXDN_RADIO_WIDE_KEY)!.value]).toEqual([0xd2, 0x04]);
    expect(messages(file)).toContain(RADIOFOUNDRY_NXDN_FIRMWARE_NOTE);
  });

  it('reads its own file back as NXDN channels with their talk targets, RANs, rate and IDs', () => {
    const parsed = parseRadioFoundryCodeplug(radiofoundryExportAdapter.serialise(build).bytes, 'p');
    const [group, unit, fm] = parsed.channels;
    const tg = parsed.talkGroups!.find((item) => item.name === 'NX Wide')!;
    const contact = parsed.digitalContacts!.find((item) => item.name === 'Bob')!;
    expect(tg.mode).toBe('nxdn');
    expect(contact.modes).toEqual(['nxdn']);
    const ids = parsed.ownDigitalIds!.flatMap((item) => (item.protocol === 'nxdn' ? [item] : []));
    expect(ids.map((item) => [item.number, item.isDefault])).toEqual([
      [1234, true],
      [4321, false],
    ]);
    expect(group).toMatchObject({ name: 'Group', primaryMode: 'nxdn', forbidTransmit: 'allow' });
    expect(group!.modeProfiles).toEqual([
      {
        mode: 'nxdn',
        rxRan: 5,
        txRan: 9,
        ownDigitalIdId: null,
        contactRef: { kind: 'talkGroup', id: tg.id },
        rxGroupListId: null,
        nxdnRate: 'nxdn48',
      },
    ]);
    expect(unit!.modeProfiles).toEqual([
      {
        mode: 'nxdn',
        rxRan: 1,
        txRan: null,
        ownDigitalIdId: ids[1]!.id,
        contactRef: { kind: 'digitalContact', id: contact.id },
        rxGroupListId: null,
        nxdnRate: 'nxdn96',
      },
    ]);
    expect(fm!.modeProfiles.map((profile) => profile.mode)).toEqual(['fm']);
    expect(parsed.warnings.some((line) => line.includes('NXDN conventional'))).toBe(false);
  });
});
