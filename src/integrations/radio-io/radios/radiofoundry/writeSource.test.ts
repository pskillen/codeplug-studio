import { describe, expect, it } from 'vitest';
import {
  newChannel,
  newDigitalContact,
  newOwnDigitalId,
  newRxGroupList,
  newTalkGroup,
} from '@core/domain/factories.ts';
import type { Channel } from '@core/models/library.ts';
import type { ChannelModeProfileDMR } from '@core/models/library.ts';
import {
  CONTACT_BASE,
  CONTACT_RECORD_SIZE,
} from '@core/import-export/formats/radiofoundry/layout.ts';
import type { AssembledBuild, AssembledChannel } from '@core/services/assemble.ts';
import { SETTINGS_AREA_ADDRESS } from '@core/import-export/formats/radiofoundry/layout.ts';
import { DMR_ID_DATABASE_ADDRESS } from './idDatabase.ts';
import {
  fitContactTable,
  gateRadioFoundryM17Contacts,
  RADIOFOUNDRY_CABLE_SETTINGS_MERGE_NOTE,
  radioFoundryReviewContacts,
  radioFoundryWriteSourceFromAssembled,
} from './writeSource.ts';

function fmChannel(name: string): AssembledChannel {
  const entity: Channel = {
    ...newChannel('p', name),
    rxFrequency: 145_500_000,
    txFrequency: 145_500_000,
    modeProfiles: [
      { mode: 'fm', squelch: null, rxTone: 'none', txTone: 'none', bandwidthKHz: 12.5 },
    ],
  };
  return { entity, wireName: name };
}

function assembled(): AssembledBuild {
  const talkGroup = newTalkGroup('p', 'Town', 9);
  const contact = { ...newDigitalContact('p', 'Alice', 1001, 'dmr'), callsign: 'M7ABC' };
  const channel = fmChannel('Local');
  return {
    buildId: 'b',
    formatId: 'radiofoundry',
    profileId: 'radiofoundry-dm32uv',
    buildName: 'DM-32',
    channels: [channel],
    zones: [{ zoneId: 'z', wireName: 'Home', memberChannelIds: [channel.entity.id] }],
    scanLists: [],
    talkGroups: [{ entity: talkGroup, wireName: talkGroup.name }],
    digitalContacts: [{ entity: contact, wireName: contact.name }],
    analogContacts: [],
    rxGroupLists: [],
    ownDigitalIds: [{ ...newOwnDigitalId('p', 'dmr', 'MM9PDY', 2_351_234), isDefault: true }],
  };
}

describe('radioFoundryWriteSourceFromAssembled contacts', () => {
  it('keeps channels, zones, talk groups, and RX lists when private contacts are left out', () => {
    const build = assembled();
    const on = radioFoundryWriteSourceFromAssembled(build, { includeLibraryContacts: true });
    const off = radioFoundryWriteSourceFromAssembled(build, { includeLibraryContacts: false });
    const privateAt = CONTACT_BASE + CONTACT_RECORD_SIZE;
    expect(on.owned[CONTACT_BASE]).toBe(1);
    expect(off.owned[CONTACT_BASE]).toBe(1);
    expect(on.owned[privateAt]).toBe(1);
    expect(off.contactTable).toEqual({ kind: 'fit', records: [expect.any(Uint8Array)] });
    expect(off.bytes[privateAt]).toBe(0xff);
    let mismatch = -1;
    for (let i = 0; i < on.owned.length; i += 1) {
      if (i >= privateAt && i < privateAt + CONTACT_RECORD_SIZE) continue;
      if (off.owned[i] !== on.owned[i] || off.bytes[i] !== on.bytes[i]) {
        mismatch = i;
        break;
      }
    }
    expect(mismatch).toBe(-1);
    expect(off.owned[DMR_ID_DATABASE_ADDRESS]).toBe(0);
  });

  it('writes timeslot clone contacts into the contact blocks the cable sends', () => {
    const tg = newTalkGroup('p', 'X', 2355);
    const rgl = {
      ...newRxGroupList('p', 'List'),
      members: [{ ref: { kind: 'talkGroup' as const, id: tg.id }, timeSlotOverride: 1 as const }],
    };
    const dmr: ChannelModeProfileDMR = {
      mode: 'dmr',
      colourCode: 1,
      timeslot: 2,
      ownDigitalIdId: null,
      contactRef: { kind: 'talkGroup', id: tg.id },
      rxGroupListId: rgl.id,
    };
    const channel: Channel = {
      ...newChannel('p', 'Repeater'),
      primaryMode: 'dmr',
      rxFrequency: 430_125_000,
      txFrequency: 430_125_000,
      modeProfiles: [dmr],
    };
    const build = assembled();
    build.channels = [{ entity: channel, wireName: channel.name }];
    build.talkGroups = [{ entity: tg, wireName: tg.name }];
    build.rxGroupLists = [{ entity: rgl, wireName: rgl.name }];
    const { bytes, owned } = radioFoundryWriteSourceFromAssembled(build);
    const ts1 = CONTACT_BASE;
    const ts2 = CONTACT_BASE + CONTACT_RECORD_SIZE;
    expect(owned[ts1]).toBe(1);
    expect(owned[ts2]).toBe(1);
    expect(bytes[ts1 + 0x17]).toBe(0x00);
    expect(bytes[ts2 + 0x17]).toBe(0x02);
  });

  // 300k rows overflowed in the browser; the vitest worker's larger stack needs more to fail.
  it('reviews a very large ID directory without overflowing the stack', () => {
    const build = assembled();
    build.digitalContacts = [];
    const directory = Array.from({ length: 2_000_000 }, (_, i) => ({
      wireName: `ID ${i}`,
      digitalId: 2_000_000 + i,
      callsign: '',
      city: '',
      province: '',
      country: '',
      remark: '',
    }));
    const reviewed = radioFoundryReviewContacts(build, directory, {
      includeLibraryContacts: true,
      includeDigitalIdDirectory: true,
    });
    expect(reviewed).toHaveLength(2_000_000);
    expect(reviewed?.[1_999_999]?.digitalId).toBe(3_999_999);
  });

  it('reviews an empty list when the chosen source produced no rows', () => {
    const build = assembled();
    build.digitalContacts = [];
    expect(
      radioFoundryReviewContacts(build, [], {
        includeLibraryContacts: true,
        includeDigitalIdDirectory: false,
      }),
    ).toEqual([]);
    expect(
      radioFoundryReviewContacts(build, [], {
        includeLibraryContacts: false,
        includeDigitalIdDirectory: false,
      }),
    ).toBeUndefined();
  });

  it('counts M17, NXDN and P25 contacts in the review, and leaves out what is not written', () => {
    const build = assembled();
    build.digitalContacts.push(
      {
        entity: { ...newDigitalContact('p', 'Paddy', 0, 'm17'), callsign: 'MM9PDY' },
        wireName: 'Paddy',
      },
      {
        entity: { ...newDigitalContact('p', 'Everyone', 0, 'm17'), callsign: 'ALL' },
        wireName: 'Everyone',
      },
      { entity: newDigitalContact('p', 'NX Bob', 1234, 'nxdn'), wireName: 'NX Bob' },
      { entity: newDigitalContact('p', 'NX Bad', 65520, 'nxdn'), wireName: 'NX Bad' },
      { entity: newDigitalContact('p', 'P25 Carol', 0xfffffe, 'p25'), wireName: 'P25 Carol' },
      { entity: newDigitalContact('p', 'Dave', 5, 'ysf'), wireName: 'Dave' },
    );
    const reviewed = radioFoundryReviewContacts(build, [], {
      includeLibraryContacts: true,
      includeDigitalIdDirectory: false,
    });
    expect(reviewed?.map((row) => [row.wireName, row.digitalId, row.callsign])).toEqual([
      ['Alice', 1001, 'M7ABC'],
      ['Paddy', 0, 'MM9PDY'],
      ['NX Bob', 1234, ''],
      ['P25 Carol', 0xfffffe, ''],
    ]);
  });

  it('contacts alone: counts the library contacts that get no record of their own', () => {
    const build = assembled();
    build.digitalContacts.push(
      {
        entity: { ...newDigitalContact('p', 'Paddy', 0, 'm17'), callsign: 'MM9PDY' },
        wireName: 'Paddy',
      },
      // The table has no mode: one record with this number serves DMR, NXDN and P25.
      { entity: newDigitalContact('p', 'Alice', 1001, 'nxdn'), wireName: 'Alice' },
      { entity: newDigitalContact('p', 'P25 Carol', 1001, 'p25'), wireName: 'P25 Carol' },
      { entity: newDigitalContact('p', 'All', 16777215, 'dmr'), wireName: 'All' },
    );
    const source = radioFoundryWriteSourceFromAssembled(build, {
      codeplug: false,
      includeLibraryContacts: true,
    });
    const counted = (features: string[]) =>
      fitContactTable(gateRadioFoundryM17Contacts(source, features), (_, length) =>
        new Uint8Array(length).fill(0xff),
      ).outcome;
    const skipped = { 'same-number': 1, 'all-call': 1 };
    expect(counted(['M17_CONTACTS'])).toEqual({
      added: 2,
      updated: 0,
      leftOut: [],
      removed: [],
      skipped,
    });
    expect(counted([])).toMatchObject({ added: 1, skipped: { ...skipped, 'no-m17-contacts': 1 } });
  });

  it('owns the channel table for a cable merge and does not own the settings sector', () => {
    const source = radioFoundryWriteSourceFromAssembled(assembled());
    expect(source.settings?.ownsChannelTable).toBe(true);
    expect(source.settings?.channelTags.size).toBe(0);
    expect(source.settings?.callsignRecord).toBeUndefined();
    expect(source.owned[SETTINGS_AREA_ADDRESS]).toBe(0);
    expect(
      source.warnings.some(
        (warning) =>
          warning.kind === 'general' && warning.message === RADIOFOUNDRY_CABLE_SETTINGS_MERGE_NOTE,
      ),
    ).toBe(true);
  });

  it('the P25 unit-ID record rides on the source', () => {
    const build = assembled();
    const channel = fmChannel('Local P25');
    channel.entity.primaryMode = 'p25';
    channel.entity.modeProfiles = [
      {
        mode: 'p25',
        rxNac: null,
        txNac: null,
        squelchMode: null,
        operatingMode: null,
        ownDigitalIdId: null,
        contactRef: null,
        rxGroupListId: null,
      },
    ];
    const source = radioFoundryWriteSourceFromAssembled({
      ...build,
      channels: [channel],
      zones: [],
      ownDigitalIds: [
        ...(build.ownDigitalIds ?? []),
        { ...newOwnDigitalId('p', 'p25', 'Local', 12_345_678), isDefault: true },
      ],
    });
    expect(source.settings?.p25UnitIdRecord).toEqual(Uint8Array.of(0x4e, 0x61, 0xbc, 0));
  });

  it('the YSF callsign record rides on the source', () => {
    const build = assembled();
    const channel = fmChannel('Local YSF');
    channel.entity.primaryMode = 'ysf';
    channel.entity.modeProfiles = [{ mode: 'ysf', dgId: 12, wiresDtmfId: '' }];
    const source = radioFoundryWriteSourceFromAssembled({
      ...build,
      channels: [channel],
      zones: [],
      ownDigitalIds: [
        ...(build.ownDigitalIds ?? []),
        { ...newOwnDigitalId('p', 'ysf', 'Local', 'N0CALL'), isDefault: true },
      ],
    });
    expect(source.settings?.ysfCallsignRecord).toEqual(
      Uint8Array.of(0x4e, 0x30, 0x43, 0x41, 0x4c, 0x4c, 0, 0, 0, 0),
    );
    expect(source.settings?.channelTags.get(1)?.[0]).toBe(103);
  });

  it('sends the same contact table with and without a YSF and a dPMR channel', () => {
    const build = assembled();
    const quiet = (name: string, profile: Channel['modeProfiles'][number]) => {
      const channel = fmChannel(name);
      channel.entity.primaryMode = profile.mode;
      channel.entity.modeProfiles = [profile];
      return channel;
    };
    const table = (channels: AssembledChannel[]) => {
      const source = radioFoundryWriteSourceFromAssembled({ ...build, channels, zones: [] });
      const end = CONTACT_BASE + 1024 * CONTACT_RECORD_SIZE;
      return [source.bytes.slice(CONTACT_BASE, end), source.owned.slice(CONTACT_BASE, end)];
    };
    const plain = table(build.channels);
    expect(plain[0]![0x15]).toBe(1);
    const both = table([
      ...build.channels,
      quiet('Local YSF', { mode: 'ysf', dgId: 12, wiresDtmfId: '' }),
      quiet('Local dPMR', {
        mode: 'dpmr',
        addressing: null,
        channelCode: null,
        commonId: null,
        calledId: null,
        ownId: null,
        squelchMode: null,
      }),
    ]);
    expect(both).toEqual(plain);
  });
});
