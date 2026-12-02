import { describe, expect, it } from 'vitest';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import {
  newChannel,
  newOwnDigitalId,
  newTalkGroup,
  newDigitalContact,
} from '@core/domain/factories.ts';
import type { AssembledBuild, AssembledChannel } from '@core/services/assemble.ts';
import type { Channel, ChannelModeProfileP25, OwnDigitalId } from '@core/models/library.ts';
import {
  channelSlotAddress,
  CONTACT_BASE,
  CONTACT_RECORD_SIZE,
  SETTINGS_AREA_ADDRESS,
} from './layout.ts';
import {
  isChannelTagLive,
  readChannelTagHeaders,
  writeRadioFoundryChannelTag,
} from './channelTags.ts';
import {
  readRadioFoundrySettingsArea,
  settingsAreaSector,
  firstSettingsEntry,
} from './settingsArea.ts';
import {
  serialiseRadioFoundryCodeplug,
  materialiseRadioFoundryFileExport,
  RADIOFOUNDRY_P25_FIRMWARE_NOTE,
} from './serialise.ts';
import { encodeRadioFoundrySettingsSector } from './settingsAreaWrite.ts';
import { decodeP25ChannelBlock } from './p25.ts';
import { parseRadioFoundryCodeplug } from './parse.ts';
function p25Profile(partial: Partial<ChannelModeProfileP25> = {}): ChannelModeProfileP25 {
  return {
    mode: 'p25',
    rxNac: null,
    txNac: null,
    squelchMode: null,
    operatingMode: null,
    ownDigitalIdId: null,
    contactRef: null,
    rxGroupListId: null,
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

function p25Id(number: number, isDefault = true): OwnDigitalId {
  return { ...newOwnDigitalId('p', 'p25', `P25 ${number}`, number), isDefault };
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

function file(build: AssembledBuild): Uint8Array {
  return materialiseRadioFoundryFileExport(serialiseRadioFoundryCodeplug(build)).bytes;
}
function putSector(bytes: Uint8Array, entries: { key: number; value: Uint8Array }[]): void {
  const encoded = encodeRadioFoundrySettingsSector(entries);
  if (!encoded.ok) throw new Error('overflow');
  bytes.set(encoded.sector, SETTINGS_AREA_ADDRESS);
}
function tagFor(bytes: Uint8Array, slot: number, standalone = false): Uint8Array {
  const tag = writeRadioFoundryChannelTag({
    kind: 2,
    system: null,
    storedName: recordOf(bytes, slot).subarray(0, 16),
    txAllowed: true,
    block: new Uint8Array(5),
  });
  if (standalone) tag[4] |= 2;
  return tag;
}
const dmrProfile = {
  mode: 'dmr',
  colourCode: 1,
  timeslot: 1,
  ownDigitalIdId: null,
  contactRef: null,
  rxGroupListId: null,
} as const;
const nxdnProfile = {
  mode: 'nxdn',
  rxRan: 1,
  txRan: null,
  ownDigitalIdId: null,
  contactRef: null,
  rxGroupListId: null,
  nxdnRate: 'nxdn48',
} as const;
describe('RadioFoundry P25 export', () => {
  it('writes a receive-only DMR stand-in and a kind-2 tag', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('Hotspot', [p25Profile()])] }),
    );
    const record = recordOf(image.bytes, 1);
    expect(record[0x18]).toBe(1);
    expect(record[0x33]! & 4).toBe(4);
    const file = materialiseRadioFoundryFileExport(image);
    const area = readRadioFoundrySettingsArea(settingsAreaSector(file.bytes));
    const tag = readChannelTagHeaders(area)[0]!;
    expect(tag.kind).toBe(2);
    expect(isChannelTagLive(tag, record)).toBe(true);
  });
  it('clears the transmit flag for a receive-only channel', () => {
    const c = channel('Listen', [p25Profile()]);
    c.entity.forbidTransmit = 'forbid';
    expect(
      serialiseRadioFoundryCodeplug(assembled({ channels: [c] })).modeSettings!.channelTags.get(
        1,
      )![4] & 1,
    ).toBe(0);
  });
  it('null NACs write the zero block 0000000000', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('A', [p25Profile()])] }),
    );
    expect([...image.modeSettings!.channelTags.get(1)!.subarray(5)]).toEqual([0, 0, 0, 0, 0]);
  });
  it('F7E RX with null TX', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('A', [p25Profile({ rxNac: 0xf7e })])] }),
    );
    expect(
      decodeP25ChannelBlock(image.modeSettings!.channelTags.get(1)!.subarray(5)),
    ).toMatchObject({ rxNac: 0xf7e, txNac: 0x293 });
  });
  it('selective squelch', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('A', [p25Profile({ squelchMode: 'selective' })])] }),
    );
    expect(image.modeSettings!.channelTags.get(1)![5]).toBe(1);
  });
  it('direct sets the direct bit; repeater on simplex warns', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          channel('Direct', [p25Profile({ operatingMode: 'direct' })]),
          channel('Repeater', [p25Profile({ operatingMode: 'repeater' })]),
        ],
      }),
    );
    expect(recordOf(image.bytes, 1)[0x26]! & 4).toBe(4);
    expect(messages(image)).toContain(
      `Channel "Repeater": talkaround Repeater can't be stored on a simplex frequency, so the radio uses Automatic (direct).`,
    );
  });
  it('points the channel at its P25 talk group, written with the rows channels use', () => {
    const tg = newTalkGroup('p', 'P25 Group', 234, 'p25');
    const other = newTalkGroup('p', 'Unused', 91, 'dmr');
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [channel('A', [p25Profile({ contactRef: { kind: 'talkGroup', id: tg.id } })])],
        talkGroups: [row(other), row(tg)],
      }),
    );
    expect(recordOf(image.bytes, 1)[0x2e]).toBe(1);
    expect(nameOf(image.bytes.subarray(CONTACT_BASE, CONTACT_BASE + CONTACT_RECORD_SIZE))).toBe(
      'P25 Group',
    );
  });
  it('names the channel when its call is not a P25 record', () => {
    const tg = newTalkGroup('p', 'DMR', 91, 'dmr');
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [channel('Odd', [p25Profile({ contactRef: { kind: 'talkGroup', id: tg.id } })])],
        talkGroups: [row(tg)],
      }),
    );
    expect(messages(image).join(' ')).toContain('Channel "Odd" calls talk group "DMR"');
    expect(recordOf(image.bytes, 1)[0x2e]).toBe(0);
  });
  it('stores the default P25 ID radio-wide and another one on the channel', () => {
    const home = p25Id(12345678),
      club = p25Id(123456, false);
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          channel('Home', [p25Profile({ ownDigitalIdId: home.id })]),
          channel('Club', [p25Profile({ ownDigitalIdId: club.id })]),
        ],
        ownDigitalIds: [dmrId(), home, club],
      }),
    );
    expect([...image.modeSettings!.p25UnitIdRecord!]).toEqual([0x4e, 0x61, 0xbc, 0]);
    expect(recordOf(image.bytes, 1)[0x26]! & 0x80).toBe(0);
    expect([...recordOf(image.bytes, 2).subarray(0x27, 0x2a)]).toEqual([1, 0xe2, 0x40]);
  });
  it('no default P25 ID: info note, no 0x0A02', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('A', [p25Profile()])] }),
    );
    expect(image.modeSettings!.p25UnitIdRecord).toBeUndefined();
    expect(messages(image).join(' ')).toContain('No default P25 ID is set');
  });
  it('FM + P25 splits into -F and -P25', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('Hotspot', [FM, p25Profile()])] }),
    );
    expect([nameOf(recordOf(image.bytes, 1)), nameOf(recordOf(image.bytes, 2))]).toEqual([
      'Hotspot-F',
      'Hotspot-P25',
    ]);
  });
  it('file export carries 0x0A02 and the P25 firmware note', () => {
    const image = materialiseRadioFoundryFileExport(
      serialiseRadioFoundryCodeplug(
        assembled({
          channels: [channel('A', [p25Profile()])],
          ownDigitalIds: [dmrId(), p25Id(12345678)],
        }),
      ),
    );
    const area = readRadioFoundrySettingsArea(settingsAreaSector(image.bytes));
    expect([...firstSettingsEntry(area, 0x0a02)!.value]).toEqual([0x4e, 0x61, 0xbc, 0]);
    expect(messages(image)).toContain(RADIOFOUNDRY_P25_FIRMWARE_NOTE);
  });
});
describe('RadioFoundry P25 file and import', () => {
  it('reads its own file back as P25 channels with NACs, squelch, talkaround, talk targets and IDs', () => {
    const target = newTalkGroup('p', 'P25 Group', 234, 'p25');
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          channel('P25', [
            p25Profile({
              rxNac: 0x123,
              txNac: 0x456,
              squelchMode: 'selective',
              operatingMode: 'direct',
              contactRef: { kind: 'talkGroup', id: target.id },
            }),
          ]),
        ],
        ownDigitalIds: [dmrId(), p25Id(12345678)],
        talkGroups: [row(target)],
      }),
    );
    const parsed = parseRadioFoundryCodeplug(materialiseRadioFoundryFileExport(image).bytes, 'p');
    const importedTarget = parsed.talkGroups.find(
      (group) => group.mode === 'p25' && group.digitalId === 234,
    )!;
    expect(importedTarget).toBeDefined();
    expect(parsed.channels[0]).toMatchObject({
      primaryMode: 'p25',
      modeProfiles: [
        {
          mode: 'p25',
          rxNac: 0x123,
          txNac: 0x456,
          squelchMode: 'selective',
          operatingMode: 'direct',
          contactRef: { kind: 'talkGroup', id: importedTarget.id },
        },
      ],
    });
    expect(parsed.ownDigitalIds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ protocol: 'p25', number: 12345678, isDefault: true }),
      ]),
    );
  });
  it('TX equal to the default imports as null; F7E RX with TX 255 keeps 255', () => {
    const parsed = parseRadioFoundryCodeplug(
      file(
        assembled({
          channels: [
            channel('A', [p25Profile({ rxNac: 0x123, txNac: 0x123 })]),
            channel('B', [p25Profile({ rxNac: 0xf7e, txNac: 0x255 })]),
          ],
        }),
      ),
      'p',
    );
    expect(parsed.channels[0]!.modeProfiles[0]).toMatchObject({ rxNac: 0x123, txNac: null });
    expect(parsed.channels[1]!.modeProfiles[0]).toMatchObject({ rxNac: 0xf7e, txNac: 0x255 });
  });
  it('radio-wide 0x0A02 4E61BC00 becomes the default P25 ID 12345678', () => {
    const bytes = file(assembled({ channels: [channel('A', [p25Profile()])] }));
    putSector(bytes, [{ key: 0x0a02, value: Uint8Array.of(0x4e, 0x61, 0xbc, 0) }]);
    expect(parseRadioFoundryCodeplug(bytes, 'p').ownDigitalIds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ protocol: 'p25', number: 12345678, isDefault: true }),
      ]),
    );
  });
  it('per-channel P25 ID equal to the default is Default', () => {
    const home = p25Id(12345678);
    const bytes = file(
      assembled({ channels: [channel('A', [p25Profile()])], ownDigitalIds: [dmrId(), home] }),
    );
    const rec = recordOf(bytes, 1);
    rec[0x26] |= 0x80;
    rec.set([0xbc, 0x61, 0x4e], 0x27);
    expect(parseRadioFoundryCodeplug(bytes, 'p').channels[0]!.modeProfiles[0]).toMatchObject({
      ownDigitalIdId: null,
    });
  });
  it('a slot used by a DMR channel and a P25 channel gives a DMR talk group and a P25 copy', () => {
    const tg = newTalkGroup('p', 'Group', 234, 'dmr');
    const bytes = file(
      assembled({
        channels: [
          channel('DMR', [{ ...dmrProfile, contactRef: { kind: 'talkGroup', id: tg.id } }]),
          channel('P25', [p25Profile()]),
        ],
        talkGroups: [row(tg)],
      }),
    );
    recordOf(bytes, 2)[0x2e] = recordOf(bytes, 1)[0x2e]!;
    const parsed = parseRadioFoundryCodeplug(bytes, 'p');
    expect(
      parsed.talkGroups
        .filter((x) => x.digitalId === 234)
        .map((x) => x.mode)
        .sort(),
    ).toEqual(['dmr', 'p25']);
  });
  it('a slot used by NXDN and P25 channels gives an NXDN and a P25 talk group', () => {
    const tg = newTalkGroup('p', 'Group', 234, 'nxdn');
    const bytes = file(
      assembled({
        channels: [
          channel('NX', [{ ...nxdnProfile, contactRef: { kind: 'talkGroup', id: tg.id } }]),
          channel('P25', [p25Profile()]),
        ],
        talkGroups: [row(tg)],
      }),
    );
    recordOf(bytes, 2)[0x2e] = recordOf(bytes, 1)[0x2e]!;
    const parsed = parseRadioFoundryCodeplug(bytes, 'p');
    expect(
      parsed.talkGroups
        .filter((x) => x.digitalId === 234)
        .map((x) => x.mode)
        .sort(),
    ).toEqual(['nxdn', 'p25']);
  });
  it('a slot shared by NXDN and P25 gives one contact with both modes and no DMR', () => {
    const contact = newDigitalContact('p', 'Unit', 1234, 'nxdn');
    const bytes = file(
      assembled({
        channels: [
          channel('NX', [
            { ...nxdnProfile, contactRef: { kind: 'digitalContact', id: contact.id } },
          ]),
          channel('P25', [p25Profile()]),
        ],
        digitalContacts: [row(contact)],
      }),
    );
    recordOf(bytes, 2)[0x2e] = recordOf(bytes, 1)[0x2e]!;
    const parsed = parseRadioFoundryCodeplug(bytes, 'p');
    expect(parsed.digitalContacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ modes: expect.arrayContaining(['nxdn', 'p25']) }),
      ]),
    );
    expect(parsed.digitalContacts[0]!.modes).not.toContain('dmr');
  });
  it('all-call slot becomes P25 talk group 65535', () => {
    const tg = newTalkGroup('p', 'Group', 234, 'p25');
    const bytes = file(
      assembled({
        channels: [channel('P25', [p25Profile({ contactRef: { kind: 'talkGroup', id: tg.id } })])],
        talkGroups: [row(tg)],
      }),
    );
    bytes[CONTACT_BASE + 0x14] = 2;
    expect(parseRadioFoundryCodeplug(bytes, 'p').talkGroups).toEqual(
      expect.arrayContaining([expect.objectContaining({ mode: 'p25', digitalId: 65535 })]),
    );
  });
  it('group 70000 called by a P25 channel: null call and a warning', () => {
    const tg = newTalkGroup('p', 'Group', 234, 'p25');
    const bytes = file(
      assembled({
        channels: [channel('P25', [p25Profile({ contactRef: { kind: 'talkGroup', id: tg.id } })])],
        talkGroups: [row(tg)],
      }),
    );
    bytes.set([0, 7, 0, 0], CONTACT_BASE + 0x10);
    const parsed = parseRadioFoundryCodeplug(bytes, 'p');
    expect(parsed.channels[0]!.modeProfiles[0]).toMatchObject({ contactRef: null });
    expect(parsed.warnings.join(' ')).toContain('70000');
  });
  it('a P25 tag over a record that stands alone is reported, not imported', () => {
    const bytes = file(assembled({ channels: [channel('FM', [FM])] }));
    putSector(bytes, [{ key: 0x400, value: tagFor(bytes, 1, true) }]);
    const parsed = parseRadioFoundryCodeplug(bytes, 'p');
    expect(parsed.channels[0]!.primaryMode).toBe('fm');
    expect(parsed.warnings.join(' ')).toContain('P25 conventional');
  });
  it('no secret bytes in any warning', () => {
    const bytes = file(assembled({ channels: [channel('P25', [p25Profile()])] }));
    putSector(bytes, [
      { key: 0x400, value: tagFor(bytes, 1) },
      { key: 0x300, value: Uint8Array.of(0xde, 0xad, 0xbe, 0xef) },
    ]);
    const text = parseRadioFoundryCodeplug(bytes, 'p').warnings.join(' ').toLowerCase();
    for (const secret of ['dead', 'beef', '222', '173', '190', '239'])
      expect(text).not.toContain(secret);
  });
});
