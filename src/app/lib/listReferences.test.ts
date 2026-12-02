import { describe, expect, it } from 'vitest';
import type {
  Channel,
  ChannelModeProfileDMR,
  ChannelModeProfileNxdn,
  Library,
} from '@core/models/library.ts';
import {
  emptyLibrary,
  newAnalogContact,
  newChannel,
  newDigitalContact,
  newRxGroupList,
  newTalkGroup,
  newZone,
} from '@core/domain/factories.ts';
import { findReferencesTo, type ReferenceTarget } from '@core/domain/references.ts';
import {
  buildReferenceCountIndex,
  referenceCount,
  referenceCountFromIndex,
} from './listReferences.ts';

const projectId = 'p1';

function expectIndexMatchesFindReferences(library: Library) {
  const index = buildReferenceCountIndex(library);
  const targets: ReferenceTarget[] = [];

  for (const channel of library.channels) {
    targets.push({ kind: 'channel', id: channel.id });
  }
  for (const zone of library.zones) {
    targets.push({ kind: 'zone', id: zone.id });
  }
  for (const tg of library.talkGroups) {
    targets.push({ kind: 'talkGroup', id: tg.id });
  }
  for (const contact of library.digitalContacts) {
    targets.push({ kind: 'digitalContact', id: contact.id });
  }
  for (const contact of library.analogContacts) {
    targets.push({ kind: 'analogContact', id: contact.id });
  }
  for (const list of library.rxGroupLists) {
    targets.push({ kind: 'rxGroupList', id: list.id });
  }
  for (const list of library.scanLists) {
    targets.push({ kind: 'scanList', id: list.id });
  }

  for (const target of targets) {
    expect(referenceCountFromIndex(index, target)).toBe(referenceCount(library, target));
  }
}

describe('buildReferenceCountIndex', () => {
  it('matches findReferencesTo for a mixed fixture library', () => {
    const digitalContact = newDigitalContact(projectId, 'Alice', 123);
    const analogContact = newAnalogContact(projectId, 'Bob', '23');
    const talkGroup = newTalkGroup(projectId, 'Local', 9);
    const rxList = {
      ...newRxGroupList(projectId, 'Wide'),
      members: [{ ref: { kind: 'talkGroup' as const, id: talkGroup.id } }],
    };
    const dmrProfile: ChannelModeProfileDMR = {
      mode: 'dmr',
      colourCode: 1,
      timeslot: 1,
      ownDigitalIdId: null,
      contactRef: { kind: 'digitalContact', id: digitalContact.id },
      rxGroupListId: rxList.id,
    };
    const nxdnProfile: ChannelModeProfileNxdn = {
      mode: 'nxdn',
      rxRan: null,
      txRan: null,
      ownDigitalIdId: null,
      contactRef: { kind: 'talkGroup', id: talkGroup.id },
      rxGroupListId: rxList.id,
    };
    const channel: Channel = {
      ...newChannel(projectId, 'DMR ch'),
      modeProfiles: [dmrProfile, nxdnProfile],
    };
    const zone = {
      ...newZone(projectId, 'Home'),
      members: [{ kind: 'channel' as const, channelId: channel.id }],
    };
    const library: Library = {
      ...emptyLibrary(),
      channels: [channel],
      zones: [zone],
      talkGroups: [talkGroup],
      digitalContacts: [digitalContact],
      analogContacts: [analogContact],
      rxGroupLists: [rxList],
    };

    expectIndexMatchesFindReferences(library);
    expect(
      findReferencesTo(library, { kind: 'digitalContact', id: digitalContact.id }),
    ).toHaveLength(1);
    expect(
      referenceCountFromIndex(buildReferenceCountIndex(library), {
        kind: 'digitalContact',
        id: digitalContact.id,
      }),
    ).toBe(1);
  });
});

describe('Digital ID reference counts', () => {
  it('counts a channel that chooses an ID once, and not the default', () => {
    const profile = (ownDigitalIdId: string | null): ChannelModeProfileDMR => ({
      mode: 'dmr',
      colourCode: 1,
      timeslot: 1,
      ownDigitalIdId,
      contactRef: null,
      rxGroupListId: null,
    });
    const row = (id: string, isDefault: boolean) => ({
      id,
      projectId,
      revision: 1,
      updatedAt: '',
      name: '',
      protocol: 'dmr' as const,
      number: id === 'a' ? 1 : 2,
      isDefault,
    });
    const library: Library = {
      ...emptyLibrary(),
      channels: [
        { ...newChannel(projectId, 'One'), modeProfiles: [profile('a')] },
        { ...newChannel(projectId, 'Two'), modeProfiles: [profile(null)] },
      ],
      ownDigitalIds: [row('a', false), row('b', true)],
    };
    expect(referenceCount(library, { kind: 'ownDigitalId', id: 'a' })).toBe(1);
    expect(referenceCount(library, { kind: 'ownDigitalId', id: 'b' })).toBe(0);
    const index = buildReferenceCountIndex(library);
    expect(referenceCountFromIndex(index, { kind: 'ownDigitalId', id: 'a' })).toBe(1);
    expect(referenceCountFromIndex(index, { kind: 'ownDigitalId', id: 'b' })).toBe(0);
  });

  it('counts an M17 channel that picks a contact as its destination', () => {
    const contact = { ...newDigitalContact(projectId, 'Paddy', 0, 'm17'), callsign: 'MM9PDY' };
    const channel: Channel = {
      ...newChannel(projectId, 'M17 ch'),
      modeProfiles: [
        {
          mode: 'm17',
          can: null,
          destination: 'MM9PDY',
          destinationRef: { kind: 'digitalContact', id: contact.id },
        },
      ],
    };
    const library: Library = { ...emptyLibrary(), channels: [channel], digitalContacts: [contact] };
    expectIndexMatchesFindReferences(library);
    expect(referenceCount(library, { kind: 'digitalContact', id: contact.id })).toBe(1);
  });
});

it('P25 channel counts its ID, call and RX list', () => {
  const library = emptyLibrary();
  const tg = newTalkGroup(projectId, 'P25', 1, 'p25');
  const list = newRxGroupList(projectId, 'P25 list');
  library.talkGroups.push(tg);
  library.rxGroupLists.push(list);
  library.channels.push({
    ...newChannel(projectId, 'P25'),
    modeProfiles: [
      {
        mode: 'p25',
        rxNac: null,
        txNac: null,
        ownDigitalIdId: 'my-id',
        contactRef: { kind: 'talkGroup', id: tg.id },
        rxGroupListId: list.id,
      },
    ],
  });
  for (const target of [
    { kind: 'ownDigitalId' as const, id: 'my-id' },
    { kind: 'talkGroup' as const, id: tg.id },
    { kind: 'rxGroupList' as const, id: list.id },
  ])
    expect(referenceCount(library, target)).toBe(1);
});
