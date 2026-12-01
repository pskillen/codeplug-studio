import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import { readFileSync } from 'node:fs';
import type { Channel } from '@core/models/library.ts';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  newChannel,
  newDigitalContact,
  newFormatBuild,
  newRadioBuildForProfile,
  newRxGroupList,
  newScanList,
  newTalkGroup,
  newZone,
} from '@core/domain/factories.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import { withExportEligibleDefaults } from '@core/domain/channelTestHelpers.ts';
import {
  replaceZoneGroupingSection,
  seedZoneGroupingFromLibrary,
} from '@core/domain/zoneGroupingLayout.ts';
import { parseProjectDocument } from '@core/import-export/formats/native-yaml/parse.ts';
import { DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS } from '@core/models/channelBehaviourDefaults.ts';
import { assemble, exportInclusionWarnings } from './assemble.ts';
import { exportBuildAll } from './exportBuild.ts';

const fixtureDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '../import-export/formats/native-yaml/__fixtures__/export',
);

describe('assemble', () => {
  it('projects channel wire names and zone layout from format build fixture', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const build = aggregate.radioBuilds[0]!;
    const library = {
      channels: aggregate.channels,
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups,
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const projection = assemble(build, library, {
      formatId: 'opengd77',
      profileId: 'opengd77-1701',
    });

    expect(projection.profileId).toBe('opengd77-1701');
    expect(projection.channels).toHaveLength(2);
    expect(projection.channels[0]?.wireName).toBe('GB3DA Demo');
    expect(projection.channels[1]?.wireName).toBe('GB7GL Scot');

    expect(projection.zones).toHaveLength(1);
    expect(projection.zones[0]?.wireName).toBe('Edinburgh');
    expect(projection.zones[0]?.memberChannelIds).toEqual(['22222222-2222-4222-8222-222222222222']);

    expect(projection.talkGroups).toHaveLength(1);
    expect(projection.talkGroups[0]?.wireName).toBe('Scotland');
    expect(projection.digitalContacts).toHaveLength(1);
    expect(projection.digitalContacts[0]?.wireName).toBe('MM0HAM');
    expect(projection.rxGroupLists).toHaveLength(1);
    expect(projection.rxGroupLists[0]?.wireName).toBe('Scotland TG');
  });

  it('honours export-time profile override without mutating build', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const build = aggregate.radioBuilds[0]!;
    const library = {
      channels: aggregate.channels,
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups,
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const projection = assemble(build, library, { profileId: 'opengd77-md9600' });
    expect(projection.profileId).toBe('opengd77-md9600');
    expect(build.radioTargetId).toBe('baofeng-dm1701');
  });

  it('assembles channel wireName from build nameModeOverride when no channel override is set', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const build = {
      ...aggregate.radioBuilds[0]!,
      // No override for the DMR channel — assembled wireName must come from the pure
      // compose formula honouring the build's name style, not raw defaultChannelWireName().
      channelOverrides: [],
      exportSettings: { nameModeOverride: 'name_only' as const },
    };
    const library = {
      channels: aggregate.channels,
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups,
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const projection = assemble(build, library, {
      formatId: 'opengd77',
      profileId: 'opengd77-1701',
    });
    const dmrChannel = projection.channels.find(
      (row) => row.entity.id === '33333333-3333-4333-8333-333333333333',
    );
    // Channel has callsign GB7GL, name "DMR Scotland" — callsign+name mode (default) would
    // compose "GB7GL DMR Scotland"; name_only must compose "DMR Scotland" instead.
    expect(dmrChannel?.wireName).toBe('DMR Scotland');
    expect(dmrChannel?.wireNameOverride).toBeUndefined();
  });

  it('includes a zone added to the library after the build persisted its zoneGrouping section (regression #1281)', () => {
    const projectId = '11111111-1111-4111-8111-111111111111';
    const existingChannel = withExportEligibleDefaults(newChannel(projectId, 'Existing Ch'));
    const existingZone = {
      ...newZone(projectId, 'Alpha'),
      members: [{ kind: 'channel' as const, channelId: existingChannel.id }],
    };

    let build = newFormatBuild(projectId, 'opengd77-1701');
    build = replaceZoneGroupingSection(
      build,
      seedZoneGroupingFromLibrary({
        channels: [existingChannel],
        zones: [existingZone],
        talkGroups: [],
        digitalContacts: [],
        analogContacts: [],
        rxGroupLists: [],
        scanLists: [],
      }),
    );

    // "Blackpool" — created after the build's zoneGrouping section was last persisted, as in #1281.
    const newChannelInLibrary = withExportEligibleDefaults(newChannel(projectId, 'Blackpool Ch'));
    const newZoneInLibrary = {
      ...newZone(projectId, 'Blackpool'),
      members: [{ kind: 'channel' as const, channelId: newChannelInLibrary.id }],
    };
    const library = {
      channels: [existingChannel, newChannelInLibrary],
      zones: [existingZone, newZoneInLibrary],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const projection = assemble(build, library, {
      formatId: 'opengd77',
      profileId: 'opengd77-1701',
    });

    const blackpool = projection.zones.find((zone) => zone.zoneId === newZoneInLibrary.id);
    expect(blackpool?.memberChannelIds).toEqual([newChannelInLibrary.id]);
    expect(projection.channels.some((row) => row.entity.id === newChannelInLibrary.id)).toBe(true);
  });

  it('excludes channels when channel override marks excluded', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const build = {
      ...aggregate.radioBuilds[0]!,
      channelOverrides: [
        {
          libraryEntityId: '33333333-3333-4333-8333-333333333333',
          excluded: true,
        },
      ],
    };
    const library = {
      channels: aggregate.channels,
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups,
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const projection = assemble(build, library);
    expect(projection.channels).toHaveLength(1);
    expect(projection.channels[0]?.entity.id).toBe('22222222-2222-4222-8222-222222222222');
  });

  it('prefers wireName override over the library display name', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const channelId = '22222222-2222-4222-8222-222222222222';
    const build = {
      ...aggregate.radioBuilds[0]!,
      channelOverrides: [{ libraryEntityId: channelId, wireName: 'Custom wire' }],
    };
    const library = {
      channels: aggregate.channels,
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups,
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const projection = assemble(build, library);
    expect(projection.channels[0]?.wireName).toBe('Custom wire');
  });

  it('composes default channel wire names from callsign and name', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const build = {
      ...aggregate.radioBuilds[0]!,
      channelOverrides: [],
    };
    const library = {
      channels: aggregate.channels,
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups,
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const projection = assemble(build, library);
    expect(projection.channels).toHaveLength(2);
    expect(projection.channels[0]?.wireName).toBe('GB3DA GB3DA Demo');
    expect(projection.channels[1]?.wireName).toBe('GB7GL DMR Scotland');
    expect(projection.channels[0]?.wireNameOverride).toBeUndefined();
  });

  it('includes unlinked talk groups when exportUnlinkedTalkGroups is true (default)', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const build = aggregate.radioBuilds[0]!;
    const orphanTalkGroup = newTalkGroup(aggregate.meta.id, 'Orphan TG', 9999);
    const library = {
      channels: aggregate.channels,
      zones: aggregate.zones,
      talkGroups: [...aggregate.talkGroups, orphanTalkGroup],
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const projection = assemble(build, library);
    expect(projection.talkGroups.map((row) => row.entity.id)).toContain(orphanTalkGroup.id);
  });

  it('excludes unlinked talk groups when exportUnlinkedTalkGroups is false', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const build = {
      ...aggregate.radioBuilds[0]!,
      exportUnlinkedTalkGroups: false,
    };
    const orphanTalkGroup = newTalkGroup(aggregate.meta.id, 'Orphan TG', 9999);
    const library = {
      channels: aggregate.channels,
      zones: aggregate.zones,
      talkGroups: [...aggregate.talkGroups, orphanTalkGroup],
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const projection = assemble(build, library);
    expect(projection.talkGroups.map((row) => row.entity.id)).not.toContain(orphanTalkGroup.id);
    expect(projection.talkGroups).toHaveLength(1);
  });

  it('includes unlinked digital contacts when exportUnlinkedDigitalContacts is true (default)', () => {
    const projectId = 'proj-orphan-contact';
    const orphanContact = newDigitalContact(projectId, 'Orphan User', 9999999);
    const build = newFormatBuild(projectId, 'anytone-at-d890uv');
    const library = {
      channels: [],
      zones: [],
      talkGroups: [],
      digitalContacts: [orphanContact],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const projection = assemble(build, library);
    expect(projection.digitalContacts.map((row) => row.entity.id)).toContain(orphanContact.id);
  });

  it('excludes unlinked digital contacts when exportUnlinkedDigitalContacts is false', () => {
    const projectId = 'proj-orphan-contact-off';
    const orphanContact = newDigitalContact(projectId, 'Orphan User', 9999999);
    const build = {
      ...newFormatBuild(projectId, 'anytone-at-d890uv'),
      exportUnlinkedDigitalContacts: false,
    };
    const library = {
      channels: [],
      zones: [],
      talkGroups: [],
      digitalContacts: [orphanContact],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const projection = assemble(build, library);
    expect(projection.digitalContacts.map((row) => row.entity.id)).not.toContain(orphanContact.id);
  });

  it('keeps an M17 contact a channel picks as its destination when unlinked contacts are off', () => {
    const projectId = 'proj-m17-destination';
    const picked = { ...newDigitalContact(projectId, 'Paddy', 0, 'm17'), callsign: 'MM9PDY' };
    const spare = { ...newDigitalContact(projectId, 'Spare', 0, 'm17'), callsign: 'AB1CD' };
    const channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'M17'),
      modeProfiles: [
        {
          mode: 'm17' as const,
          can: null,
          destination: 'MM9PDY',
          destinationRef: { kind: 'digitalContact' as const, id: picked.id },
        },
      ],
    });
    const build = {
      ...newFormatBuild(projectId, 'radiofoundry-dm32uv'),
      exportUnlinkedDigitalContacts: false,
    };
    const library = {
      channels: [channel],
      zones: [],
      talkGroups: [],
      digitalContacts: [picked, spare],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const projection = assemble(build, library);
    expect(projection.digitalContacts.map((row) => row.entity.id)).toEqual([picked.id]);
  });

  it('links the NXDN contact and RX group list an NXDN profile names', () => {
    const projectId = 'proj-nxdn-links';
    const nxdnContact = newDigitalContact(projectId, 'NX Contact', 1234, 'nxdn');
    const nxdnTg = newTalkGroup(projectId, 'NX TG', 10, 'nxdn');
    const otherContact = newDigitalContact(projectId, 'Unlinked', 9999, 'nxdn');
    const otherList = newRxGroupList(projectId, 'Unlinked list');
    const rxList = {
      ...newRxGroupList(projectId, 'NX only'),
      members: [{ ref: { kind: 'talkGroup' as const, id: nxdnTg.id } }],
    };
    const channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'NXDN ch'),
      modeProfiles: [
        defaultModeProfile('dmr'),
        {
          mode: 'nxdn' as const,
          rxRan: 1,
          txRan: 1,
          ownDigitalIdId: null,
          contactRef: { kind: 'digitalContact' as const, id: nxdnContact.id },
          rxGroupListId: rxList.id,
          nxdnRate: null,
        },
      ],
    });
    const build = {
      ...newFormatBuild(projectId, 'radio-io-at-d890uv-mm9pdy'),
      exportUnlinkedDigitalContacts: false,
      exportUnlinkedRxGroupLists: false,
      exportUnlinkedTalkGroups: false,
    };
    const library = {
      channels: [channel],
      zones: [],
      talkGroups: [nxdnTg],
      digitalContacts: [nxdnContact, otherContact],
      analogContacts: [],
      rxGroupLists: [rxList, otherList],
      scanLists: [],
    };

    const assembled = assemble(build, library);
    expect(assembled.channels[0]?.entity.modeProfiles.map((profile) => profile.mode)).toEqual([
      'dmr',
      'nxdn',
    ]);
    expect(assembled.digitalContacts.map((row) => row.entity.id)).toEqual([nxdnContact.id]);
    expect(assembled.rxGroupLists.map((row) => row.entity.id)).toEqual([rxList.id]);
    expect(assembled.talkGroups.map((row) => row.entity.id)).toEqual([nxdnTg.id]);
  });

  it('excludes unzoned channels when exportUnlinkedChannels is false', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const build = {
      ...aggregate.radioBuilds[0]!,
      exportUnlinkedChannels: false,
      channelOverrides: [],
    };
    const orphanChannel = newChannel(aggregate.meta.id, 'Orphan', 'GB9ZZ');
    const library = {
      channels: [...aggregate.channels, orphanChannel],
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups,
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const projection = assemble(build, library);
    expect(projection.channels.map((row) => row.entity.id)).not.toContain(orphanChannel.id);
    expect(projection.channels).toHaveLength(1);
    expect(projection.channels[0]?.entity.id).toBe('22222222-2222-4222-8222-222222222222');
  });

  it('flattens nested library zones into assembled member channel ids', () => {
    const projectId = 'proj-nested';
    const child: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Child ch'),
      id: 'ch-child',
    });
    const childZone = {
      id: 'zone-child',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Child',
      comment: '',
      members: [{ kind: 'channel' as const, channelId: child.id }],
    };
    const parentZone = {
      id: 'zone-parent',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Parent',
      comment: '',
      members: [{ kind: 'zone' as const, zoneId: childZone.id }],
    };
    const library = {
      channels: [child],
      zones: [childZone, parentZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const build = {
      id: 'build-1',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Nested test',
      radioTargetId: 'baofeng-dm1701',
      layout: { sections: [] },
      channelOverrides: [],
      zoneOverrides: [],
      talkGroupOverrides: [],
      rxGroupListOverrides: [],
      channelSelections: [],
      talkGroupSelections: [],
      rxGroupListSelections: [],
      digitalContactSelections: [],
      analogContactSelections: [],
      contactOverrides: [],
      scanListOverrides: [],
      satelliteOverrides: [],
    };

    const projection = assemble(build, library);
    const parent = projection.zones.find((z) => z.zoneId === parentZone.id);
    expect(parent?.memberChannelIds).toEqual([child.id]);
  });

  it('flattens nested zones when build has stale zoneGrouping channelIds', () => {
    const projectId = 'proj-nested-layout';
    const child: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'PMR ch'),
      id: 'ch-pmr',
    });
    const direct: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Glasgow ch'),
      id: 'ch-glasgow',
    });
    const childZone = {
      id: 'zone-pmr',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'PMR446',
      comment: '',
      members: [{ kind: 'channel' as const, channelId: child.id }],
    };
    const parentZone = {
      id: 'zone-glasgow',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Glasgow',
      comment: '',
      members: [
        { kind: 'channel' as const, channelId: direct.id },
        { kind: 'zone' as const, zoneId: childZone.id },
      ],
    };
    const library = {
      channels: [child, direct],
      zones: [childZone, parentZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const build = {
      id: 'build-layout',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Nested layout test',
      radioTargetId: 'baofeng-dm32uv',
      layout: {
        sections: [
          {
            kind: 'zoneGrouping' as const,
            zones: [
              {
                id: parentZone.id,
                name: parentZone.name,
                channelIds: [direct.id],
              },
              {
                id: childZone.id,
                name: childZone.name,
                channelIds: [child.id],
              },
            ],
          },
        ],
      },
      channelOverrides: [],
      zoneOverrides: [],
      talkGroupOverrides: [],
      rxGroupListOverrides: [],
      channelSelections: [],
      talkGroupSelections: [],
      rxGroupListSelections: [],
      digitalContactSelections: [],
      analogContactSelections: [],
      contactOverrides: [],
      scanListOverrides: [],
      satelliteOverrides: [],
    };

    const projection = assemble(build, library);
    const glasgow = projection.zones.find((z) => z.zoneId === parentZone.id);
    expect(glasgow?.memberChannelIds).toEqual([direct.id, child.id]);
  });

  it('omits nested-only zones from export but flattens into parent', () => {
    const projectId = 'proj-omit';
    const pmr: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'PMR ch'),
      id: 'ch-pmr',
    });
    const glasgowCh: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Glasgow ch'),
      id: 'ch-glasgow',
    });
    const pmrZone = {
      id: 'zone-pmr',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'PMR446',
      comment: '',
      omitFromExport: true,
      members: [{ kind: 'channel' as const, channelId: pmr.id }],
    };
    const glasgowZone = {
      id: 'zone-glasgow',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Glasgow',
      comment: '',
      members: [
        { kind: 'channel' as const, channelId: glasgowCh.id },
        { kind: 'zone' as const, zoneId: pmrZone.id },
      ],
    };
    const library = {
      channels: [pmr, glasgowCh],
      zones: [pmrZone, glasgowZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const build = {
      id: 'build-omit',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Omit test',
      radioTargetId: 'baofeng-dm1701',
      layout: { sections: [] },
      channelOverrides: [],
      zoneOverrides: [],
      talkGroupOverrides: [],
      rxGroupListOverrides: [],
      channelSelections: [],
      talkGroupSelections: [],
      rxGroupListSelections: [],
      digitalContactSelections: [],
      analogContactSelections: [],
      contactOverrides: [],
      scanListOverrides: [],
      satelliteOverrides: [],
    };

    const projection = assemble(build, library);
    expect(projection.zones.map((z) => z.zoneId)).toEqual([glasgowZone.id]);
    const glasgow = projection.zones.find((z) => z.zoneId === glasgowZone.id);
    expect(glasgow?.memberChannelIds).toEqual([glasgowCh.id, pmr.id]);
  });

  it('excludes channels from standalone omitFromExport zones not nested in a parent', () => {
    const projectId = 'proj-omit-orphan';
    const pmr: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'PMR ch'),
      id: 'ch-pmr',
    });
    const other: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Other ch'),
      id: 'ch-other',
    });
    const pmrZone = {
      id: 'zone-pmr',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'PMR446',
      comment: '',
      omitFromExport: true,
      members: [{ kind: 'channel' as const, channelId: pmr.id }],
    };
    const glasgowZone = {
      id: 'zone-glasgow',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Glasgow',
      comment: '',
      members: [{ kind: 'channel' as const, channelId: other.id }],
    };
    const library = {
      channels: [pmr, other],
      zones: [pmrZone, glasgowZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const build = {
      id: 'build-omit-orphan',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Omit orphan test',
      radioTargetId: 'baofeng-dm1701',
      layout: { sections: [] },
      channelOverrides: [],
      zoneOverrides: [],
      talkGroupOverrides: [],
      rxGroupListOverrides: [],
      channelSelections: [],
      talkGroupSelections: [],
      rxGroupListSelections: [],
      digitalContactSelections: [],
      analogContactSelections: [],
      contactOverrides: [],
      scanListOverrides: [],
      satelliteOverrides: [],
    };

    const projection = assemble(build, library);
    expect(projection.zones.map((z) => z.zoneId)).toEqual([glasgowZone.id]);
    expect(projection.channels.map((c) => c.entity.id)).toEqual([other.id]);
    expect(projection.channels.some((c) => c.entity.id === pmr.id)).toBe(false);
  });

  it('exports nested omitFromExport zone when forceInclude override is set', () => {
    const projectId = 'proj-force-include-nested';
    const pmr: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'PMR ch'),
      id: 'ch-pmr',
    });
    const glasgowCh: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Glasgow ch'),
      id: 'ch-glasgow',
    });
    const pmrZone = {
      id: 'zone-pmr',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'PMR446',
      comment: '',
      omitFromExport: true,
      members: [{ kind: 'channel' as const, channelId: pmr.id }],
    };
    const glasgowZone = {
      id: 'zone-glasgow',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Glasgow',
      comment: '',
      members: [
        { kind: 'channel' as const, channelId: glasgowCh.id },
        { kind: 'zone' as const, zoneId: pmrZone.id },
      ],
    };
    const library = {
      channels: [pmr, glasgowCh],
      zones: [pmrZone, glasgowZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const build = {
      id: 'build-force-include',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Force include test',
      radioTargetId: 'baofeng-dm1701',
      layout: { sections: [] },
      channelOverrides: [],
      zoneOverrides: [{ libraryEntityId: pmrZone.id, forceInclude: true }],
      talkGroupOverrides: [],
      rxGroupListOverrides: [],
      channelSelections: [],
      talkGroupSelections: [],
      rxGroupListSelections: [],
      digitalContactSelections: [],
      analogContactSelections: [],
      contactOverrides: [],
      scanListOverrides: [],
      satelliteOverrides: [],
    };

    const projection = assemble(build, library);
    expect(projection.zones.map((z) => z.zoneId).sort()).toEqual(
      [glasgowZone.id, pmrZone.id].sort(),
    );
    const glasgow = projection.zones.find((z) => z.zoneId === glasgowZone.id);
    expect(glasgow?.memberChannelIds).toEqual([glasgowCh.id, pmr.id]);
  });

  it('exports channels from standalone omitFromExport zone when forceInclude is set', () => {
    const projectId = 'proj-force-include-orphan';
    const pmr: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'PMR ch'),
      id: 'ch-pmr',
    });
    const pmrZone = {
      id: 'zone-pmr',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'PMR446',
      comment: '',
      omitFromExport: true,
      members: [{ kind: 'channel' as const, channelId: pmr.id }],
    };
    const library = {
      channels: [pmr],
      zones: [pmrZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const build = {
      id: 'build-force-include-orphan',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Force include orphan test',
      radioTargetId: 'baofeng-dm1701',
      layout: { sections: [] },
      channelOverrides: [],
      zoneOverrides: [{ libraryEntityId: pmrZone.id, forceInclude: true }],
      talkGroupOverrides: [],
      rxGroupListOverrides: [],
      channelSelections: [],
      talkGroupSelections: [],
      rxGroupListSelections: [],
      digitalContactSelections: [],
      analogContactSelections: [],
      contactOverrides: [],
      scanListOverrides: [],
      satelliteOverrides: [],
    };

    const projection = assemble(build, library);
    expect(projection.zones.map((z) => z.zoneId)).toEqual([pmrZone.id]);
    expect(projection.channels.map((c) => c.entity.id)).toEqual([pmr.id]);
  });

  it('excluded override wins over forceInclude on zones', () => {
    const projectId = 'proj-excluded-wins';
    const pmr: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'PMR ch'),
      id: 'ch-pmr',
    });
    const pmrZone = {
      id: 'zone-pmr',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'PMR446',
      comment: '',
      omitFromExport: true,
      members: [{ kind: 'channel' as const, channelId: pmr.id }],
    };
    const library = {
      channels: [pmr],
      zones: [pmrZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const build = {
      id: 'build-excluded-wins',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Excluded wins test',
      radioTargetId: 'baofeng-dm1701',
      layout: { sections: [] },
      channelOverrides: [],
      zoneOverrides: [{ libraryEntityId: pmrZone.id, forceInclude: true, excluded: true }],
      talkGroupOverrides: [],
      rxGroupListOverrides: [],
      channelSelections: [],
      talkGroupSelections: [],
      rxGroupListSelections: [],
      digitalContactSelections: [],
      analogContactSelections: [],
      contactOverrides: [],
      scanListOverrides: [],
      satelliteOverrides: [],
    };

    const projection = assemble(build, library);
    expect(projection.zones).toEqual([]);
    expect(projection.channels).toEqual([]);
  });

  it('projects flat memory order for CHIRP builds', () => {
    const projectId = '11111111-1111-4111-8111-111111111111';
    const fmProfile = {
      mode: 'fm' as const,
      rxTone: 'none' as const,
      txTone: 'none' as const,
      squelch: null,
      bandwidthKHz: 12.5,
    };
    const ch1: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'VHF'),
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      modeProfiles: [fmProfile],
    });
    const ch2: Channel = withExportEligibleDefaults(
      {
        ...newChannel(projectId, 'UHF'),
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        modeProfiles: [fmProfile],
      },
      430.125,
    );
    const library = {
      channels: [ch1, ch2],
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const build = {
      id: 'build-chirp',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'CHIRP test',
      radioTargetId: 'baofeng-uv5r-mini',
      layout: {
        sections: [
          {
            kind: 'flatMemory' as const,
            channelIds: [ch2.id, ch1.id],
            scanFlags: {},
          },
        ],
      },
      channelOverrides: [],
      zoneOverrides: [],
      talkGroupOverrides: [],
      rxGroupListOverrides: [],
      contactOverrides: [],
      scanListOverrides: [],
      satelliteOverrides: [],
    };

    const projection = assemble(build, library);
    expect(projection.channelMemorySlots?.map((slot) => slot.channelId)).toEqual([ch2.id, ch1.id]);
    expect(projection.channels.map((c) => c.entity.id).sort()).toEqual([ch1.id, ch2.id]);
    expect(projection.zones).toEqual([]);
  });

  it('projects dedicated scan lists and channel scan list wire names', () => {
    const projectId = 'project-1';
    const scanListId = 'scan-list-1';
    const ch1 = withExportEligibleDefaults({ ...newChannel(projectId, 'Channel 1'), scanListId });
    const ch2 = withExportEligibleDefaults(newChannel(projectId, 'Channel 2'));
    const scanList = {
      ...newScanList(projectId, 'Zone A SCL'),
      id: scanListId,
      memberChannelIds: [ch1.id, ch2.id],
    };
    const build = newFormatBuild('project-1', 'anytone-at-d890uv');
    const library = {
      channels: [ch1, ch2],
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [scanList],
    };

    const projection = assemble(build, library);

    expect(projection.scanLists).toHaveLength(1);
    expect(projection.scanLists[0]?.wireName).toBe('Zone A SCL');
    expect(projection.scanLists[0]?.memberChannelIds).toEqual([ch1.id, ch2.id]);
    const ch1Row = projection.channels.find((row) => row.entity.id === ch1.id);
    const ch2Row = projection.channels.find((row) => row.entity.id === ch2.id);
    expect(ch1Row?.scanListWireName).toBe('Zone A SCL');
    expect(ch2Row?.scanListWireName).toBe('None');
  });

  it('assembles cyclic nested zones with partial flatten and export warnings', () => {
    const projectId = 'proj-cycle';
    const pmrChannel = withExportEligibleDefaults({
      ...newChannel(projectId, 'PMR ch'),
      id: 'ch-pmr',
    });
    const glasgowChannel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Glasgow ch'),
      id: 'ch-g',
    });
    const pmrZone = {
      id: 'zone-pmr',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'PMR446',
      comment: '',
      members: [
        { kind: 'channel' as const, channelId: pmrChannel.id },
        { kind: 'zone' as const, zoneId: 'zone-glasgow' },
      ],
    };
    const glasgowZone = {
      id: 'zone-glasgow',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Glasgow',
      comment: '',
      members: [
        { kind: 'channel' as const, channelId: glasgowChannel.id },
        { kind: 'zone' as const, zoneId: pmrZone.id },
      ],
    };
    const library = {
      channels: [pmrChannel, glasgowChannel],
      zones: [glasgowZone, pmrZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const { build, egress } = newRadioBuildForProfile(projectId, 'opengd77-1701');

    const projection = assemble(build, library);
    const glasgow = projection.zones.find((zone) => zone.zoneId === glasgowZone.id);
    expect(glasgow?.memberChannelIds).toEqual([glasgowChannel.id, pmrChannel.id]);

    const warnings = exportInclusionWarnings(build, library, projection);
    expect(warnings.some((warning) => formatExportWarning(warning).includes('cycle'))).toBe(true);

    const exportResult = exportBuildAll({ build, egress, library });
    expect(
      exportResult.warnings.some((warning) => formatExportWarning(warning).includes('cycle')),
    ).toBe(true);
    expect(Object.keys(exportResult.files).length).toBeGreaterThan(0);
  });

  it('resolves library APRS configuration and warns when channels need config', () => {
    const projectId = 'p-aprs';
    const config = {
      ...newFormatBuild(projectId, 'anytone-at-d890uv'),
      id: 'build-aprs',
    };
    const aprsConfig = {
      id: 'aprs-1',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Home',
      comment: '',
      manualTxIntervalSec: 60,
      autoTxIntervalSec: 300,
      positionSource: 'gps' as const,
      fixedLocation: null,
      channelSlots: [],
    };
    const library = {
      channels: [],
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
      channelDefaults: { ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS },
      aprsConfiguration: aprsConfig,
    };

    const assembled = assemble(config, library);
    expect(assembled.aprsConfiguration?.id).toBe(aprsConfig.id);

    const libraryWithoutConfig = { ...library, aprsConfiguration: null };
    const channelWithDigitalAprs = withExportEligibleDefaults({
      ...newChannel(projectId, 'DMR'),
      rxFrequency: 430_912_500,
      txFrequency: 430_912_500,
      modeProfiles: [
        {
          mode: 'dmr' as const,
          colourCode: 1,
          timeslot: 1 as const,
          ownDigitalIdId: null,
          dmrMode: null,
          contactRef: null,
          rxGroupListId: null,
          sendTalkerAlias: 'default',
        },
      ],
      aprs: {
        receiveEnabled: true,
        reportType: 'digital' as const,
        digitalPttMode: 'on' as const,
        reportSlotIndex: 1,
      },
    }) satisfies Parameters<typeof assemble>[1]['channels'][number];
    const withoutConfig = assemble(config, {
      ...libraryWithoutConfig,
      channels: [channelWithDigitalAprs],
    });
    expect(withoutConfig.aprsConfiguration).toBeNull();
    expect(
      exportInclusionWarnings(
        config,
        { ...libraryWithoutConfig, channels: [channelWithDigitalAprs] },
        withoutConfig,
      ).some((w) => formatExportWarning(w).includes('no APRS configuration')),
    ).toBe(true);
  });
});
