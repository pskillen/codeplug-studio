import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Channel } from '@core/models/library.ts';
import { parseProjectDocument } from '@core/import-export/formats/native-yaml/parse.ts';
import {
  newAnalogContact,
  newChannel,
  newDigitalContact,
  newFormatBuild,
  newRadioBuildForProfile,
  newRadioBuild,
  newRxGroupList,
  newScanList,
  newTalkGroup,
  newZone,
} from '@core/domain/factories.ts';
import {
  analogContactExportBaseName,
  digitalContactExportBaseName,
} from '@core/import-export/digitalContactExportName.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import { withExportEligibleDefaults } from '@core/domain/channelTestHelpers.ts';
import {
  previewWireRows,
  includedPreviewWireRows,
  isPreviewRowIncludedInExport,
  PREVIEW_ROW_M17_CONTACT_NOTE,
  PREVIEW_ROW_NOT_DMR_NOTE,
} from './previewWireRows.ts';

const fixtureDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '../import-export/formats/native-yaml/__fixtures__/export',
);

describe('previewWireRows', () => {
  it('shows channel display label and effective wire name from overrides', () => {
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

    const rows = previewWireRows(build, library, 'channel');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.displayLabel).toContain('GB3DA');
    expect(rows[0]?.effectiveWireName).toBe('GB3DA Demo');
    expect(rows[0]?.generatedWireName).toBe('GB3DA GB3DA Demo');
    expect(rows[0]?.hasWireNameOverride).toBe(true);
    expect(rows[1]?.effectiveWireName).toBe('GB7GL Scot');
    expect(rows[1]?.generatedWireName).toBe('GB7GL DMR Scot');
  });

  it('keeps talk group generated wire name separate from build override', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const tgId = '55555555-5555-4555-8555-555555555555';
    const build = {
      ...aggregate.radioBuilds[0]!,
      talkGroupOverrides: [{ libraryEntityId: tgId, wireName: 'Custom Override' }],
      exportSettings: { shortenNames: false },
    };
    const library = {
      channels: aggregate.channels,
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups.map((talkGroup) =>
        talkGroup.id === tgId ? { ...talkGroup, name: 'Scotland Full Name' } : talkGroup,
      ),
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'talkGroup');
    const row = rows.find((entry) => entry.libraryEntityId === tgId);
    expect(row?.generatedWireName).toBe('Scotland Full Name');
    expect(row?.effectiveWireName).toBe('Custom Override');
    expect(row?.hasWireNameOverride).toBe(true);
  });

  it('applies talk group abbreviation to generated wire name when override is set', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const tgId = '55555555-5555-4555-8555-555555555555';
    const build = {
      ...aggregate.radioBuilds[0]!,
      talkGroupOverrides: [{ libraryEntityId: tgId, wireName: 'Short override' }],
      defaultEgressFormatId: 'opengd77',
      defaultEgressProfileId: 'opengd77-1701',
      exportSettings: { shortenNames: true },
    };
    const library = {
      channels: aggregate.channels,
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups.map((talkGroup) =>
        talkGroup.id === tgId
          ? { ...talkGroup, name: 'Very Long Talk Group Name', abbreviation: 'VL TGN' }
          : talkGroup,
      ),
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'talkGroup');
    const row = rows.find((entry) => entry.libraryEntityId === tgId);
    expect(row?.generatedWireName).toBe('VL TGN');
    expect(row?.effectiveWireName).toBe('Short override');
  });

  it('marks excluded channels in preview rows', () => {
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

    const rows = previewWireRows(build, library, 'channel');
    const excluded = rows.find((row) => row.libraryEntityId.endsWith('3333'));
    expect(excluded?.excluded).toBe(true);
    expect(rows.map((row) => row.libraryEntityId)).toEqual(
      library.channels.map((channel) => channel.id),
    );
  });

  it('keeps anytone channel preview order when a channel is excluded', () => {
    const projectId = '11111111-1111-4111-8111-111111111111';
    const ch1 = newChannel(projectId, 'Alpha');
    const ch2 = newChannel(projectId, 'Bravo');
    const ch3 = newChannel(projectId, 'Charlie');
    const zone = {
      ...newZone(projectId, 'Zone A'),
      members: [
        { kind: 'channel' as const, channelId: ch1.id },
        { kind: 'channel' as const, channelId: ch2.id },
        { kind: 'channel' as const, channelId: ch3.id },
      ],
    };
    const build = {
      ...newFormatBuild(projectId, 'anytone-at-d890uv'),
      layout: {
        sections: [
          {
            kind: 'zoneGrouping' as const,
            zones: [{ id: zone.id, name: zone.name, channelIds: [ch1.id, ch2.id, ch3.id] }],
          },
        ],
      },
      channelOverrides: [{ libraryEntityId: ch2.id, excluded: true }],
    };
    const library = {
      channels: [ch1, ch2, ch3].map((ch) => withExportEligibleDefaults(ch)),
      zones: [zone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'channel');
    expect(rows.map((row) => row.libraryEntityId)).toEqual([ch1.id, ch2.id, ch3.id]);
    expect(rows[1]?.excluded).toBe(true);
    expect(rows[1]?.expansionNote).toBeUndefined();
  });

  it('shortens anytone channel wire names at profile name limit without explicit maxNameLength', () => {
    const projectId = '11111111-1111-4111-8111-111111111111';
    const channel: Channel = {
      ...newChannel(projectId, 'Very Long Channel Name That Exceeds Limit'),
      callsign: 'GB3GL',
      rxFrequency: 438_800_000,
      txFrequency: 434_000_000,
      modeProfiles: [
        {
          mode: 'dmr' as const,
          colourCode: 1,
          timeslot: 2 as const,
          ownDigitalIdId: null,
          contactRef: null,
          rxGroupListId: null,
        },
      ],
    };
    const zone = {
      ...newZone(projectId, 'Zone A'),
      members: [{ kind: 'channel' as const, channelId: channel.id }],
    };
    const build = {
      ...newFormatBuild(projectId, 'anytone-at-d890uv'),
      layout: {
        sections: [
          {
            kind: 'zoneGrouping' as const,
            zones: [{ id: zone.id, name: zone.name, channelIds: [channel.id] }],
          },
        ],
      },
    };
    const library = {
      channels: [channel],
      zones: [zone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'channel');
    expect(rows[0]?.effectiveWireName.length).toBeLessThanOrEqual(16);
  });

  it('expands multi-mode channels into separate preview rows', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const build = {
      ...aggregate.radioBuilds[0]!,
      defaultEgressFormatId: 'opengd77',
      defaultEgressProfileId: 'opengd77-1701',
      exportSettings: { expandModes: true },
    };
    const channels: Channel[] = aggregate.channels.map((channel, index) =>
      index === 1
        ? {
            ...channel,
            modeProfiles: [
              {
                mode: 'fm' as const,
                squelch: 50,
                rxTone: 'none' as const,
                txTone: 'none' as const,
                bandwidthKHz: 12.5,
              },
              {
                mode: 'dmr' as const,
                colourCode: 1,
                timeslot: 2 as const,
                ownDigitalIdId: null,
                contactRef: null,
                rxGroupListId: null,
              },
            ],
          }
        : channel,
    );
    const library = {
      channels,
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups,
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'channel');
    const multiModeRows = rows.filter((row) => row.libraryEntityId === channels[1]!.id);
    expect(multiModeRows).toHaveLength(2);
    expect(multiModeRows[0]?.generatedWireName).toMatch(/-F$/);
    expect(multiModeRows[1]?.generatedWireName).toMatch(/-D$/);
    expect(multiModeRows[0]?.effectiveWireName).toBe('GB7GL Scot');
    expect(multiModeRows[1]?.effectiveWireName).toBe('GB7GL Scot');
  });

  it('labels the dPMR row of a multi-mode channel "dPMR"', () => {
    const { build } = newRadioBuildForProfile('p1', 'radiofoundry-dm32uv');
    const channel = {
      ...newChannel('p1', 'PMR', ''),
      rxFrequency: 446_003_125,
      txFrequency: 446_003_125,
      modeProfiles: [
        defaultModeProfile('fm'),
        defaultModeProfile('dpmr'),
      ] as Channel['modeProfiles'],
    };
    const library = {
      channels: [channel],
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'channel');
    expect(rows.map((row) => row.displayLabel)).toEqual(['PMR (FM)', 'PMR (dPMR)']);
  });

  it('marks only the skipped multi-mode projection as excluded', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const channels: Channel[] = aggregate.channels.map((channel, index) =>
      index === 1
        ? {
            ...channel,
            modeProfiles: [
              {
                mode: 'fm' as const,
                squelch: 50,
                rxTone: 'none' as const,
                txTone: 'none' as const,
                bandwidthKHz: 12.5,
              },
              {
                mode: 'dmr' as const,
                colourCode: 1,
                timeslot: 2 as const,
                ownDigitalIdId: null,
                contactRef: null,
                rxGroupListId: null,
              },
            ],
          }
        : channel,
    );
    const multiId = channels[1]!.id;
    const skipKey = `${multiId}:-F`;
    const keepKey = `${multiId}:-D`;
    const build = {
      ...aggregate.radioBuilds[0]!,
      channelOverrides: [{ libraryEntityId: skipKey, excluded: true }],
      defaultEgressFormatId: 'opengd77',
      defaultEgressProfileId: 'opengd77-1701',
      exportSettings: { expandModes: true },
    };
    const library = {
      channels,
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups,
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'channel');
    const multiModeRows = rows.filter((row) => row.libraryEntityId === multiId);
    expect(multiModeRows).toHaveLength(2);
    expect(multiModeRows.find((row) => row.key === skipKey)?.excluded).toBe(true);
    expect(multiModeRows.find((row) => row.key === keepKey)?.excluded).toBe(false);
  });

  it('shortens wire names at the profile name limit in preview', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const build = {
      ...aggregate.radioBuilds[0]!,
      defaultEgressFormatId: 'opengd77',
      defaultEgressProfileId: 'opengd77-1701',
      exportSettings: { shortenNames: true, maxNameLength: 16 },
    };
    const channels = aggregate.channels.map((channel) => ({
      ...channel,
      name: 'Very Long Channel Name That Exceeds Limit',
      callsign: 'MM0HAM',
    }));
    const library = {
      channels,
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups,
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'channel');
    expect(rows[0]?.effectiveWireName.length).toBeLessThanOrEqual(16);
  });

  it('generates channel wire names from callsign and name when no override', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const build = {
      ...aggregate.radioBuilds[0]!,
      channelOverrides: [],
      defaultEgressFormatId: 'opengd77',
      defaultEgressProfileId: 'opengd77-1701',
      exportSettings: { shortenNames: false },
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

    const rows = previewWireRows(build, library, 'channel');
    expect(rows.find((row) => row.libraryEntityId.endsWith('2222'))?.generatedWireName).toBe(
      'GB3DA GB3DA Demo',
    );
    expect(rows.find((row) => row.libraryEntityId.endsWith('3333'))?.generatedWireName).toBe(
      'GB7GL DMR Scotland',
    );
  });

  it('prefers channel abbreviation over vowel squeeze in preview', () => {
    const yaml = readFileSync(join(fixtureDir, 'with-radio-build.yaml'), 'utf8');
    const aggregate = parseProjectDocument(yaml);
    const build = {
      ...aggregate.radioBuilds[0]!,
      channelOverrides: [],
      defaultEgressFormatId: 'opengd77',
      defaultEgressProfileId: 'opengd77-1701',
      exportSettings: { shortenNames: true },
    };
    const channels = aggregate.channels.map((channel, index) =>
      index === 1
        ? { ...channel, callsign: 'GB3MT', name: 'Mugherafelt', abbreviation: "M'flt" }
        : channel,
    );
    const library = {
      channels,
      zones: aggregate.zones,
      talkGroups: aggregate.talkGroups,
      digitalContacts: aggregate.digitalContacts,
      analogContacts: aggregate.analogContacts,
      rxGroupLists: aggregate.rxGroupLists,
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'channel');
    const row = rows.find((r) => r.libraryEntityId === channels[1]!.id);
    expect(row?.generatedWireName).toBe("GB3MT M'flt");
  });

  it('adds channel and talk group display details for DM32 RX-list fan-out rows', () => {
    const projectId = 'proj-dm32-preview';
    const tg1 = { ...newTalkGroup(projectId, 'Scotland', 2355), id: 'tg-scotland' };
    const tg2 = { ...newTalkGroup(projectId, 'Local', 9), id: 'tg-local' };
    const rgl = {
      ...newRxGroupList(projectId, 'Scotland'),
      id: 'rgl-scotland',
      members: [
        { ref: { kind: 'talkGroup' as const, id: tg1.id } },
        { ref: { kind: 'talkGroup' as const, id: tg2.id } },
      ],
    };
    const channel: Channel = {
      ...newChannel(projectId, 'GB7GL Repeater', 'GB7GL'),
      id: 'ch-gb7gl',
      rxFrequency: 430_850_000,
      txFrequency: 438_450_000,
      modeProfiles: [
        {
          mode: 'dmr',
          colourCode: 7,
          timeslot: 1,
          ownDigitalIdId: null,
          contactRef: null,
          rxGroupListId: rgl.id,
        },
      ],
    };
    const build = newFormatBuild(projectId, 'dm32-baofeng-dm32uv', 'DM32 preview');
    const library = {
      channels: [channel],
      zones: [],
      talkGroups: [tg1, tg2],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [rgl],
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'channel');
    const fanOutRows = rows.filter((row) =>
      row.displayDetails?.some((line) => line.label === 'Talk group'),
    );
    expect(fanOutRows).toHaveLength(2);
    expect(fanOutRows[0]?.displayDetails).toEqual([
      { label: 'Channel', value: 'GB7GL Repeater' },
      { label: 'Talk group', value: 'Scotland (2355) · Slot 1' },
    ]);
    expect(fanOutRows[1]?.displayDetails).toEqual([
      { label: 'Channel', value: 'GB7GL Repeater' },
      { label: 'Talk group', value: 'Local (9) · Slot 1' },
    ]);
    const scratchRows = rows.filter((row) =>
      row.displayDetails?.some((line) => line.value === 'Scratch channel'),
    );
    expect(scratchRows).toHaveLength(1);
    expect(scratchRows[0]?.expansionNote).toBe('Scratch channel');
  });

  it('keeps library-zoned channels when exportUnlinkedChannels is false', () => {
    const projectId = 'proj-zone-link';
    const zonedChannel: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Zoned', 'GB3ZZ'),
      id: 'ch-zoned',
    });
    const orphanChannel: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Orphan', 'GB9YY'),
      id: 'ch-orphan',
    });
    const zone = {
      id: 'zone-edinburgh',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Edinburgh',
      comment: '',
      members: [{ kind: 'channel' as const, channelId: zonedChannel.id }],
    };
    const build = {
      ...newFormatBuild(projectId, 'opengd77-1701', 'Zone link test'),
      exportUnlinkedChannels: false,
      layout: { sections: [] },
    };
    const library = {
      channels: [zonedChannel, orphanChannel],
      zones: [zone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const included = includedPreviewWireRows(build, library, 'channel');
    expect(included.map((row) => row.libraryEntityId)).toEqual([zonedChannel.id]);
  });

  it('keeps library-zoned channels with legacy zone member refs when exportUnlinkedChannels is false', () => {
    const projectId = 'proj-legacy-zone';
    const zonedChannel: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Legacy zoned', 'GB3ZZ'),
      id: 'ch-legacy-zoned',
    });
    const zone = {
      id: 'zone-legacy',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Legacy zone',
      comment: '',
      members: [{ kind: 'channel' as const, channelId: zonedChannel.id }],
    };
    const build = {
      ...newFormatBuild(projectId, 'opengd77-1701', 'Legacy zone test'),
      exportUnlinkedChannels: false,
      layout: { sections: [] },
    };
    const library = {
      channels: [zonedChannel],
      zones: [zone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const included = includedPreviewWireRows(build, library, 'channel');
    expect(included.map((row) => row.libraryEntityId)).toEqual([zonedChannel.id]);
  });

  it('wire preview hide toggle shows orphan channels when off and hides when on', () => {
    const projectId = 'proj-hide-toggle';
    const zonedChannel: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Zoned', 'GB3ZZ'),
      id: 'ch-zoned',
    });
    const orphanChannel: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Orphan', 'GB9YY'),
      id: 'ch-orphan',
    });
    const zone = {
      id: 'zone-edinburgh',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Edinburgh',
      comment: '',
      members: [{ kind: 'channel' as const, channelId: zonedChannel.id }],
    };
    const build = {
      ...newFormatBuild(projectId, 'opengd77-1701', 'Hide toggle test'),
      exportUnlinkedChannels: false,
      layout: { sections: [] },
    };
    const library = {
      channels: [zonedChannel, orphanChannel],
      zones: [zone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const allRows = previewWireRows(build, library, 'channel');
    const visibleWhenHidden = allRows.filter((row) =>
      isPreviewRowIncludedInExport(build, library, 'channel', row),
    );

    expect(allRows.map((row) => row.libraryEntityId).sort()).toEqual(['ch-orphan', 'ch-zoned']);
    expect(visibleWhenHidden.map((row) => row.libraryEntityId)).toEqual([zonedChannel.id]);
    expect(allRows.find((row) => row.libraryEntityId === orphanChannel.id)?.expansionNote).toBe(
      'Not linked to a zone',
    );
  });

  it('lists unlinked DM32 channels in preview so hide toggle can reveal them', () => {
    const projectId = 'proj-dm32-orphan';
    const zonedChannel: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Zoned', 'GB3ZZ'),
      id: 'ch-zoned',
      modeProfiles: [
        {
          mode: 'fm' as const,
          squelch: 50,
          rxTone: 'none' as const,
          txTone: 'none' as const,
          bandwidthKHz: 12.5,
        },
      ],
    });
    const orphanChannel: Channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Orphan', 'GB9YY'),
      id: 'ch-orphan',
      modeProfiles: [
        {
          mode: 'fm' as const,
          squelch: 50,
          rxTone: 'none' as const,
          txTone: 'none' as const,
          bandwidthKHz: 12.5,
        },
      ],
    });
    const zone = {
      id: 'zone-edinburgh',
      projectId,
      revision: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name: 'Edinburgh',
      comment: '',
      members: [{ kind: 'channel' as const, channelId: zonedChannel.id }],
    };
    const build = {
      ...newFormatBuild(projectId, 'dm32-baofeng-dm32uv', 'DM32 hide toggle'),
      exportUnlinkedChannels: false,
      layout: { sections: [] },
    };
    const library = {
      channels: [zonedChannel, orphanChannel],
      zones: [zone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const allRows = previewWireRows(build, library, 'channel');
    expect(allRows.some((row) => row.libraryEntityId === orphanChannel.id)).toBe(true);
    expect(allRows.find((row) => row.libraryEntityId === orphanChannel.id)?.expansionNote).toBe(
      'Not linked to a zone',
    );
  });

  it('marks zones with omitFromExport and excludes them from export preview', () => {
    const projectId = 'proj-omit-zone-preview';
    const pmrChannel: Channel = {
      ...newChannel(projectId, 'PMR', 'GB3PMR'),
      id: 'ch-pmr',
    };
    const pmrZone = {
      ...newZone(projectId, 'PMR446'),
      id: 'zone-pmr',
      omitFromExport: true,
      members: [{ kind: 'channel' as const, channelId: pmrChannel.id }],
    };
    const glasgowZone = {
      ...newZone(projectId, 'Glasgow'),
      id: 'zone-glasgow',
      members: [{ kind: 'zone' as const, zoneId: pmrZone.id }],
    };
    const build = newFormatBuild(projectId, 'opengd77-1701', 'Omit preview');
    const library = {
      channels: [pmrChannel],
      zones: [pmrZone, glasgowZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'zone');
    const pmrRow = rows.find((row) => row.libraryEntityId === pmrZone.id);
    const glasgowRow = rows.find((row) => row.libraryEntityId === glasgowZone.id);

    expect(pmrRow?.omitFromExport).toBe(true);
    expect(pmrRow?.expansionNote).toContain('Not exported as its own zone');
    expect(isPreviewRowIncludedInExport(build, library, 'zone', pmrRow!)).toBe(false);
    expect(glasgowRow?.omitFromExport).toBeFalsy();
    expect(isPreviewRowIncludedInExport(build, library, 'zone', glasgowRow!)).toBe(true);
  });

  it('includes omitFromExport zone in preview when forceInclude override is set', () => {
    const projectId = 'proj-force-include-preview';
    const pmrChannel: Channel = {
      ...newChannel(projectId, 'PMR', 'GB3PMR'),
      id: 'ch-pmr',
    };
    const pmrZone = {
      ...newZone(projectId, 'PMR446'),
      id: 'zone-pmr',
      omitFromExport: true,
      members: [{ kind: 'channel' as const, channelId: pmrChannel.id }],
    };
    const build = {
      ...newFormatBuild(projectId, 'opengd77-1701', 'Force include preview'),
      zoneOverrides: [{ libraryEntityId: pmrZone.id, forceInclude: true }],
    };
    const library = {
      channels: [pmrChannel],
      zones: [pmrZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const row = previewWireRows(build, library, 'zone')[0];
    expect(row?.forceInclude).toBe(true);
    expect(isPreviewRowIncludedInExport(build, library, 'zone', row!)).toBe(true);
  });

  it('excludes force-included omit zone from preview when build excluded is set', () => {
    const projectId = 'proj-force-excluded-preview';
    const pmrChannel = { ...newChannel(projectId, 'PMR'), id: 'ch-pmr' };
    const pmrZone = {
      ...newZone(projectId, 'PMR446'),
      id: 'zone-pmr',
      omitFromExport: true,
      members: [{ kind: 'channel' as const, channelId: pmrChannel.id }],
    };
    const build = {
      ...newFormatBuild(projectId, 'opengd77-1701', 'Force excluded preview'),
      zoneOverrides: [{ libraryEntityId: pmrZone.id, forceInclude: true, excluded: true }],
    };
    const library = {
      channels: [pmrChannel],
      zones: [pmrZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const row = previewWireRows(build, library, 'zone')[0];
    expect(isPreviewRowIncludedInExport(build, library, 'zone', row!)).toBe(false);
  });

  it('attaches direct zone member counts for zone wire preview rows', () => {
    const projectId = 'proj-zone-badges';
    const ch = withExportEligibleDefaults({ ...newChannel(projectId, 'Direct'), id: 'ch-1' });
    const childZone = { ...newZone(projectId, 'Child'), id: 'zone-child', members: [] };
    const parentZone = {
      ...newZone(projectId, 'Parent'),
      id: 'zone-parent',
      members: [
        { kind: 'channel' as const, channelId: ch.id },
        { kind: 'zone' as const, zoneId: childZone.id },
      ],
    };
    const build = newFormatBuild(projectId, 'opengd77-1701', 'Badges');
    const library = {
      channels: [ch],
      zones: [childZone, parentZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const row = previewWireRows(build, library, 'zone').find(
      (r) => r.libraryEntityId === parentZone.id,
    );
    expect(row?.displayLabel).toBe('Parent');
    expect(row?.zoneDirectMembers).toEqual({
      channelCount: 1,
      zoneCount: 1,
      channelNames: [expect.stringContaining('Direct')],
      zoneNames: ['Child'],
    });
  });

  it('excludes channels in standalone omitFromExport zones from export preview', () => {
    const projectId = 'proj-omit-channel-preview';
    const pmrChannel = withExportEligibleDefaults({
      ...newChannel(projectId, 'PMR'),
      id: 'ch-pmr',
    });
    const pmrZone = {
      ...newZone(projectId, 'PMR446'),
      id: 'zone-pmr',
      omitFromExport: true,
      members: [{ kind: 'channel' as const, channelId: pmrChannel.id }],
    };
    const build = newFormatBuild(projectId, 'opengd77-1701', 'Omit channel preview');
    const library = {
      channels: [pmrChannel],
      zones: [pmrZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const row = previewWireRows(build, library, 'channel')[0];
    expect(isPreviewRowIncludedInExport(build, library, 'channel', row)).toBe(false);
  });

  it('shortens opengd77 and dm32 zone and RX group list wire names at profile limit', () => {
    const LONG_ZONE_NAME = 'GLA GLASGOW TOWER ZONE NAME';
    const LONG_RGL_NAME = 'Scotland West Receive Group List';
    const zone = { ...newZone('proj-zone-shorten', LONG_ZONE_NAME), members: [] };
    const rgl = {
      ...newRxGroupList('proj-zone-shorten', LONG_RGL_NAME),
      members: [],
    };

    for (const formatId of ['opengd77-1701', 'dm32-baofeng-dm32uv'] as const) {
      const build = {
        ...newFormatBuild('proj-zone-shorten', formatId),
        exportSettings: { shortenNames: true },
      };
      const library = {
        channels: [],
        zones: [zone],
        talkGroups: [],
        digitalContacts: [],
        analogContacts: [],
        rxGroupLists: [rgl],
        scanLists: [],
      };
      const zoneRow = previewWireRows(build, library, 'zone')[0];
      const rglRow = previewWireRows(build, library, 'rxGroupList')[0];
      expect(zoneRow?.effectiveWireName.length).toBeLessThanOrEqual(16);
      expect(rglRow?.effectiveWireName.length).toBeLessThanOrEqual(16);
    }
  });

  describe('AT-D890 DMR-only talk-group and contact banks (#1438)', () => {
    const projectId = 'proj-d890-nxdn-preview';
    const nxdnTg = { ...newTalkGroup(projectId, 'NXDN Local', 1234, 'nxdn'), id: 'tg-nx' };
    const dmrTg = { ...newTalkGroup(projectId, 'Local', 9), id: 'tg-dmr' };
    const nxdnContact = { ...newDigitalContact(projectId, 'NX Carol', 4321, 'nxdn'), id: 'dc-nx' };
    const dmrContact = { ...newDigitalContact(projectId, 'Alice', 2_351_234), id: 'dc-dmr' };
    const channel: Channel = {
      ...newChannel(projectId, 'DMR 1'),
      rxFrequency: 430_000_000,
      txFrequency: 430_000_000,
      modeProfiles: [
        { ...defaultModeProfile('dmr'), contactRef: { kind: 'talkGroup', id: nxdnTg.id } },
      ] as Channel['modeProfiles'],
    };
    const library = {
      channels: [channel],
      zones: [],
      talkGroups: [nxdnTg, dmrTg],
      digitalContacts: [nxdnContact, dmrContact],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    for (const profileId of [
      'anytone-at-d890uv',
      'radio-io-at-d890uv',
      'radio-io-at-d890uv-mm9pdy',
      // DM-32, OpenGD77 and NeonPlug write every contact as DMR, so they take the same cut.
      'dm32-baofeng-dm32uv',
      'radio-io-dm32uv',
      'opengd77-1701',
      'neonplug-dm32uv',
    ] as const) {
      it(`marks NXDN talk groups and contacts as not written (${profileId})`, () => {
        const build = newFormatBuild(projectId, profileId);
        const tgRows = previewWireRows(build, library, 'talkGroup');
        expect(tgRows.find((row) => row.libraryEntityId === nxdnTg.id)?.expansionNote).toBe(
          PREVIEW_ROW_NOT_DMR_NOTE,
        );
        expect(tgRows.find((row) => row.libraryEntityId === dmrTg.id)?.expansionNote).not.toBe(
          PREVIEW_ROW_NOT_DMR_NOTE,
        );
        expect(
          includedPreviewWireRows(build, library, 'talkGroup').map((row) => row.libraryEntityId),
        ).toEqual([dmrTg.id]);

        const contactRows = previewWireRows(build, library, 'contact');
        expect(
          contactRows.find((row) => row.libraryEntityId === nxdnContact.id)?.expansionNote,
        ).toBe(PREVIEW_ROW_NOT_DMR_NOTE);
        expect(
          includedPreviewWireRows(build, library, 'contact').map((row) => row.libraryEntityId),
        ).toEqual([dmrContact.id]);
      });
    }

    for (const profileId of [
      'anytone-at-d890uv',
      'radio-io-at-d890uv',
      'radio-io-at-d890uv-mm9pdy',
    ] as const) {
      it(`keeps the DMR name plain when an NXDN entity shares it (${profileId})`, () => {
        const clashTg = { ...newTalkGroup(projectId, 'Same', 1234, 'nxdn'), id: 'tg-clash-nx' };
        const clashDmrTg = { ...newTalkGroup(projectId, 'Same', 91), id: 'tg-clash-dmr' };
        const clashContact = {
          ...newDigitalContact(projectId, 'Same Op', 4321, 'nxdn'),
          id: 'dc-clash-nx',
        };
        const clashDmrContact = {
          ...newDigitalContact(projectId, 'Same Op', 2_351_234),
          id: 'dc-clash-dmr',
        };
        const clashLibrary = {
          ...library,
          talkGroups: [clashTg, clashDmrTg],
          digitalContacts: [clashContact, clashDmrContact],
        };
        const build = newFormatBuild(projectId, profileId);
        const tgRow = previewWireRows(build, clashLibrary, 'talkGroup').find(
          (row) => row.libraryEntityId === clashDmrTg.id,
        );
        expect(tgRow?.effectiveWireName).toBe('Same');
        expect(tgRow?.remediation).toBe('none');
        const contactRow = previewWireRows(build, clashLibrary, 'contact').find(
          (row) => row.libraryEntityId === clashDmrContact.id,
        );
        expect(contactRow?.effectiveWireName).toBe('Same Op');
        expect(contactRow?.remediation).toBe('none');
      });
    }

    it('marks an M17 contact as not written, except on RadioFoundry', () => {
      const m17Contact = {
        ...newDigitalContact(projectId, 'Paddy', 0, 'm17'),
        id: 'dc-m17',
        callsign: 'MM9PDY',
      };
      const m17Library = { ...library, digitalContacts: [m17Contact, dmrContact] };
      const note = (profileId: string) =>
        previewWireRows(newFormatBuild(projectId, profileId), m17Library, 'contact').find(
          (row) => row.libraryEntityId === m17Contact.id,
        );
      expect(note('opengd77-1701')?.expansionNote).toBe(PREVIEW_ROW_M17_CONTACT_NOTE);
      expect(note('anytone-at-d890uv')?.expansionNote).toBe(PREVIEW_ROW_M17_CONTACT_NOTE);
      expect(note('radiofoundry-dm32uv')?.expansionNote).not.toBe(PREVIEW_ROW_M17_CONTACT_NOTE);
      expect(note('radiofoundry-dm32uv')?.displayLabel).toBe('Paddy (M17 MM9PDY)');
    });

    it('leaves NXDN rows alone for a radio that writes them', () => {
      const build = newFormatBuild(projectId, 'radiofoundry-dm32uv');
      const rows = previewWireRows(build, library, 'talkGroup');
      expect(rows.some((row) => row.expansionNote === PREVIEW_ROW_NOT_DMR_NOTE)).toBe(false);
    });
  });

  it('filters Anytone airband channels out of the main Channels preview', () => {
    const projectId = 'proj-anytone-preview-ch';
    const dmr: Channel = {
      ...newChannel(projectId, 'DMR 1'),
      rxFrequency: 430_000_000,
      txFrequency: 430_000_000,
      modeProfiles: [defaultModeProfile('dmr')],
    };
    const air: Channel = {
      ...newChannel(projectId, 'Tower'),
      rxFrequency: 118_800_000,
      txFrequency: null,
      forbidTransmit: 'forbid',
      modeProfiles: [defaultModeProfile('am')],
    };
    const build = newFormatBuild(projectId, 'anytone-at-d890uv');
    const library = {
      channels: [dmr, air],
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const mainRows = previewWireRows(build, library, 'channel');
    expect(mainRows.map((row) => row.displayLabel)).toEqual([expect.stringContaining('DMR 1')]);

    const airRows = previewWireRows(build, library, 'channel', 'airband');
    expect(airRows.map((row) => row.displayLabel)).toEqual([expect.stringContaining('Tower')]);
  });

  it('splits Anytone zones between main Zones and Airband previews', () => {
    const projectId = 'proj-anytone-preview-zn';
    const dmr: Channel = {
      ...newChannel(projectId, 'DMR 1'),
      rxFrequency: 430_000_000,
      txFrequency: 430_000_000,
      modeProfiles: [defaultModeProfile('dmr')],
    };
    const air: Channel = {
      ...newChannel(projectId, 'Tower'),
      rxFrequency: 118_800_000,
      txFrequency: null,
      forbidTransmit: 'forbid',
      modeProfiles: [defaultModeProfile('am')],
    };
    const airOnlyZone = {
      ...newZone(projectId, 'AM only'),
      members: [{ kind: 'channel' as const, channelId: air.id }],
    };
    const mixedZone = {
      ...newZone(projectId, 'Mixed'),
      members: [
        { kind: 'channel' as const, channelId: dmr.id },
        { kind: 'channel' as const, channelId: air.id },
      ],
    };
    const build = newFormatBuild(projectId, 'anytone-at-d890uv');
    const library = {
      channels: [dmr, air],
      zones: [airOnlyZone, mixedZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const mainZoneNames = previewWireRows(build, library, 'zone').map((row) => row.displayLabel);
    expect(mainZoneNames).toEqual(['Mixed']);

    const airZoneNames = previewWireRows(build, library, 'zone', 'airband').map(
      (row) => row.displayLabel,
    );
    expect(airZoneNames.sort()).toEqual(['AM only', 'Mixed']);
  });

  it('splits D890 Web Serial zones between main Zones and Airband previews', () => {
    const projectId = 'proj-d890-serial-preview-zn';
    const dmr: Channel = {
      ...newChannel(projectId, 'DMR 1'),
      rxFrequency: 430_000_000,
      txFrequency: 430_000_000,
      modeProfiles: [defaultModeProfile('dmr')],
    };
    const air: Channel = {
      ...newChannel(projectId, 'Tower'),
      rxFrequency: 118_800_000,
      txFrequency: null,
      forbidTransmit: 'forbid',
      modeProfiles: [defaultModeProfile('am')],
    };
    const airOnlyZone = {
      ...newZone(projectId, 'AM only'),
      members: [{ kind: 'channel' as const, channelId: air.id }],
    };
    const mixedZone = {
      ...newZone(projectId, 'Mixed'),
      members: [
        { kind: 'channel' as const, channelId: dmr.id },
        { kind: 'channel' as const, channelId: air.id },
      ],
    };
    const build = {
      ...newFormatBuild(projectId, 'anytone-at-d890uv'),
      defaultEgressFormatId: 'radio-io',
      defaultEgressProfileId: 'radio-io-at-d890uv',
    };
    const library = {
      channels: [dmr, air],
      zones: [airOnlyZone, mixedZone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const mainZoneNames = previewWireRows(build, library, 'zone').map((row) => row.displayLabel);
    expect(mainZoneNames).toEqual(['Mixed']);

    const airZoneNames = previewWireRows(build, library, 'zone', 'airband').map(
      (row) => row.displayLabel,
    );
    expect(airZoneNames.sort()).toEqual(['AM only', 'Mixed']);
  });

  it('filters D890 Web Serial airband channels out of the main Channels preview', () => {
    const projectId = 'proj-d890-serial-preview-ch';
    const dmr: Channel = {
      ...newChannel(projectId, 'DMR 1'),
      rxFrequency: 430_000_000,
      txFrequency: 430_000_000,
      modeProfiles: [defaultModeProfile('dmr')],
    };
    const air: Channel = {
      ...newChannel(projectId, 'Tower'),
      rxFrequency: 118_800_000,
      txFrequency: null,
      forbidTransmit: 'forbid',
      modeProfiles: [defaultModeProfile('am')],
    };
    const build = {
      ...newFormatBuild(projectId, 'anytone-at-d890uv'),
      defaultEgressFormatId: 'radio-io',
      defaultEgressProfileId: 'radio-io-at-d890uv',
    };
    const library = {
      channels: [dmr, air],
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const mainRows = previewWireRows(build, library, 'channel');
    expect(mainRows.map((row) => row.displayLabel)).toEqual([expect.stringContaining('DMR 1')]);

    const airRows = previewWireRows(build, library, 'channel', 'airband');
    expect(airRows.map((row) => row.displayLabel)).toEqual([expect.stringContaining('Tower')]);
  });

  it('orders zone preview rows by build orderOrSlot overrides', () => {
    const projectId = 'proj-zone-preview-order';
    const zoneA = { ...newZone(projectId, 'Alpha'), order: 1 };
    const zoneB = { ...newZone(projectId, 'Bravo'), order: 2 };
    const zoneC = { ...newZone(projectId, 'Charlie'), order: 3 };
    const build = {
      ...newFormatBuild(projectId, 'opengd77-1701'),
      zoneOverrides: [
        { libraryEntityId: zoneC.id, orderOrSlot: 1 },
        { libraryEntityId: zoneA.id, orderOrSlot: 2 },
        { libraryEntityId: zoneB.id, orderOrSlot: 3 },
      ],
    };
    const library = {
      channels: [],
      zones: [zoneA, zoneB, zoneC],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const libraryOrder = previewWireRows({ ...build, zoneOverrides: [] }, library, 'zone').map(
      (row) => row.displayLabel,
    );
    expect(libraryOrder).toEqual(['Alpha', 'Bravo', 'Charlie']);

    const overrideOrder = previewWireRows(build, library, 'zone').map((row) => row.displayLabel);
    expect(overrideOrder).toEqual(['Charlie', 'Alpha', 'Bravo']);
    expect(
      previewWireRows(build, library, 'zone').map((row) => row.hasOrderOrSlotOverride),
    ).toEqual([true, true, true]);
    expect(
      previewWireRows(build, library, 'zone').every((row) => row.hasMemberOrderOverride !== true),
    ).toBe(true);
  });

  it('flags hasMemberOrderOverride when layout channelIds reorder zone members', () => {
    const projectId = 'proj-zone-member-order';
    const ch1 = newChannel(projectId, 'One');
    const ch2 = newChannel(projectId, 'Two');
    const zone = {
      ...newZone(projectId, 'Local'),
      members: [
        { kind: 'channel' as const, channelId: ch1.id },
        { kind: 'channel' as const, channelId: ch2.id },
      ],
    };
    const build = {
      ...newFormatBuild(projectId, 'opengd77-1701'),
      layout: {
        sections: [
          {
            kind: 'zoneGrouping' as const,
            zones: [
              {
                id: zone.id,
                name: zone.name,
                channelIds: [ch2.id, ch1.id],
              },
            ],
          },
        ],
      },
    };
    const library = {
      channels: [ch1, ch2],
      zones: [zone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const row = previewWireRows(build, library, 'zone')[0];
    expect(row?.hasMemberOrderOverride).toBe(true);
    expect(row?.hasOrderOrSlotOverride).toBe(false);
  });

  it('keeps anytone m×n channel generated wire name pure when override is set', () => {
    const projectId = 'proj-anytone-mxn-purity';
    const channel: Channel = {
      ...newChannel(projectId, 'Very Long Channel Name That Exceeds Limit'),
      callsign: 'GB3GL',
      rxFrequency: 438_800_000,
      txFrequency: 434_000_000,
      modeProfiles: [
        {
          mode: 'dmr' as const,
          colourCode: 1,
          timeslot: 2 as const,
          ownDigitalIdId: null,
          contactRef: null,
          rxGroupListId: null,
        },
      ],
    };
    const zone = {
      ...newZone(projectId, 'Zone A'),
      members: [{ kind: 'channel' as const, channelId: channel.id }],
    };
    const baseBuild = {
      ...newFormatBuild(projectId, 'anytone-at-d890uv'),
      layout: {
        sections: [
          {
            kind: 'zoneGrouping' as const,
            zones: [{ id: zone.id, name: zone.name, channelIds: [channel.id] }],
          },
        ],
      },
    };
    const library = {
      channels: [channel],
      zones: [zone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const pureSuggestion = previewWireRows(baseBuild, library, 'channel')[0]?.generatedWireName;
    const overridden = {
      ...baseBuild,
      channelOverrides: [{ libraryEntityId: channel.id, wireName: 'Pinned Override Name' }],
    };
    const row = previewWireRows(overridden, library, 'channel')[0];

    expect(pureSuggestion).toBeTruthy();
    expect(row?.generatedWireName).toBe(pureSuggestion);
    expect(row?.generatedWireName).not.toBe('Pinned Override Name');
    expect(row?.effectiveWireName).toBe('Pinned Override Name');
    expect(row?.hasWireNameOverride).toBe(true);
  });

  it('honours nameModeOverride on anytone m×n rows previewed via the radio-io (Web Serial) default egress', () => {
    // Regression: previewWireRows used to route m×n site-name composition through a
    // bespoke helper gated on `formatId === 'anytone'`. Any other default egress —
    // including 'radio-io', the Web Serial pathway that is the default/primary egress for
    // most Anytone D890 builds — fell back to a bare defaultChannelWireName() call with
    // zero options, silently ignoring `nameModeOverride`. This pins that the radio-io
    // pathway now composes m×n site names the same way the anytone CSV pathway always did.
    const projectId = 'proj-anytone-mxn-radioio-namemode';
    const channel: Channel = {
      ...newChannel(projectId, 'Repeater Alpha'),
      callsign: 'GB3GL',
      rxFrequency: 438_800_000,
      txFrequency: 434_000_000,
      modeProfiles: [
        {
          mode: 'dmr' as const,
          colourCode: 1,
          timeslot: 2 as const,
          ownDigitalIdId: null,
          contactRef: null,
          rxGroupListId: null,
        },
      ],
    };
    const zone = {
      ...newZone(projectId, 'Zone A'),
      members: [{ kind: 'channel' as const, channelId: channel.id }],
    };
    const baseBuild = {
      ...newFormatBuild(projectId, 'anytone-at-d890uv'),
      defaultEgressFormatId: 'radio-io',
      defaultEgressProfileId: 'radio-io-at-d890uv',
      layout: {
        sections: [
          {
            kind: 'zoneGrouping' as const,
            zones: [{ id: zone.id, name: zone.name, channelIds: [channel.id] }],
          },
        ],
      },
    };
    const library = {
      channels: [channel],
      zones: [zone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const defaultModeRow = previewWireRows(baseBuild, library, 'channel')[0];
    // Default mode is callsign_name — the generated site name should include the callsign.
    expect(defaultModeRow?.generatedWireName).toContain('GB3GL');

    const nameOnlyBuild = {
      ...baseBuild,
      exportSettings: { ...baseBuild.exportSettings, nameModeOverride: 'name_only' as const },
    };
    const nameOnlyRow = previewWireRows(nameOnlyBuild, library, 'channel')[0];
    expect(nameOnlyRow?.generatedWireName).not.toContain('GB3GL');
    expect(nameOnlyRow?.generatedWireName).not.toBe(defaultModeRow?.generatedWireName);
  });

  it('keeps anytone airband channel generated wire name pure when override is set', () => {
    const projectId = 'proj-anytone-airband-purity';
    const air: Channel = {
      ...newChannel(projectId, 'Heathrow Tower Long Name'),
      callsign: 'EGLL',
      rxFrequency: 118_800_000,
      txFrequency: null,
      forbidTransmit: 'forbid',
      modeProfiles: [defaultModeProfile('am')],
    };
    const baseBuild = newFormatBuild(projectId, 'anytone-at-d890uv');
    const library = {
      channels: [air],
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const pureSuggestion = previewWireRows(baseBuild, library, 'channel', 'airband')[0]
      ?.generatedWireName;
    const overridden = {
      ...baseBuild,
      channelOverrides: [{ libraryEntityId: air.id, wireName: 'Pinned Airband' }],
    };
    const row = previewWireRows(overridden, library, 'channel', 'airband')[0];

    expect(pureSuggestion).toBeTruthy();
    expect(row?.generatedWireName).toBe(pureSuggestion);
    expect(row?.generatedWireName).not.toBe('Pinned Airband');
    expect(row?.effectiveWireName).toBe('Pinned Airband');
    expect(row?.hasWireNameOverride).toBe(true);
  });

  it('keeps dm32 m×n channel generated wire name pure when override is set', () => {
    const projectId = 'proj-dm32-mxn-purity';
    const channel = withExportEligibleDefaults({
      ...newChannel(projectId, 'Library Channel Name'),
      callsign: 'GB7XX',
      rxFrequency: 430_000_000,
      txFrequency: 430_000_000,
      modeProfiles: [defaultModeProfile('dmr')],
    });
    const zone = {
      ...newZone(projectId, 'Zone A'),
      members: [{ kind: 'channel' as const, channelId: channel.id }],
    };
    const baseBuild = {
      ...newFormatBuild(projectId, 'dm32-baofeng-dm32uv', 'DM32 purity'),
      layout: {
        sections: [
          {
            kind: 'zoneGrouping' as const,
            zones: [{ id: zone.id, name: zone.name, channelIds: [channel.id] }],
          },
        ],
      },
    };
    const library = {
      channels: [channel],
      zones: [zone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const pureSuggestion = previewWireRows(baseBuild, library, 'channel')[0]?.generatedWireName;
    const overridden = {
      ...baseBuild,
      channelOverrides: [{ libraryEntityId: channel.id, wireName: 'Pinned DM32' }],
    };
    const row = previewWireRows(overridden, library, 'channel')[0];

    expect(pureSuggestion).toBeTruthy();
    expect(row?.generatedWireName).toBe(pureSuggestion);
    expect(row?.generatedWireName).not.toBe('Pinned DM32');
    expect(row?.effectiveWireName).toBe('Pinned DM32');
    expect(row?.hasWireNameOverride).toBe(true);
  });

  it('keeps zone generated wire name pure when override is set', () => {
    const projectId = 'proj-zone-purity';
    const zone = newZone(projectId, 'Library Zone Name');
    const build = {
      ...newFormatBuild(projectId, 'opengd77-1701'),
      zoneOverrides: [{ libraryEntityId: zone.id, wireName: 'Pinned Override' }],
      exportSettings: { shortenNames: false },
    };
    const library = {
      channels: [],
      zones: [zone],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'zone');
    const row = rows.find((entry) => entry.libraryEntityId === zone.id);
    expect(row?.generatedWireName).toBe('Library Zone Name');
    expect(row?.effectiveWireName).toBe('Pinned Override');
    expect(row?.hasWireNameOverride).toBe(true);
  });

  it('keeps scan list generated wire name pure when override is set', () => {
    const projectId = 'proj-scan-purity';
    const scanList = newScanList(projectId, 'Library Scan Name');
    const build = {
      ...newFormatBuild(projectId, 'anytone-at-d890uv'),
      scanListOverrides: [{ libraryEntityId: scanList.id, wireName: 'Pinned Scan' }],
      exportSettings: { shortenNames: false },
    };
    const library = {
      channels: [],
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [scanList],
    };

    const rows = previewWireRows(build, library, 'scanList');
    const row = rows.find((entry) => entry.libraryEntityId === scanList.id);
    expect(row?.generatedWireName).toBe('Library Scan Name');
    expect(row?.effectiveWireName).toBe('Pinned Scan');
    expect(row?.hasWireNameOverride).toBe(true);
  });

  it('keeps RX group list generated wire name pure when override is set', () => {
    const projectId = 'proj-rxlist-purity';
    const list = newRxGroupList(projectId, 'Library RX List');
    const build = {
      ...newFormatBuild(projectId, 'opengd77-1701'),
      rxGroupListOverrides: [{ libraryEntityId: list.id, wireName: 'Pinned RX' }],
      exportSettings: { shortenNames: false },
    };
    const library = {
      channels: [],
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [list],
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'rxGroupList');
    const row = rows.find((entry) => entry.libraryEntityId === list.id);
    expect(row?.generatedWireName).toBe('Library RX List');
    expect(row?.effectiveWireName).toBe('Pinned RX');
    expect(row?.hasWireNameOverride).toBe(true);
  });

  it('keeps digital contact generated wire name pure when override is set', () => {
    const projectId = 'proj-digital-contact-purity';
    const contact = {
      ...newDigitalContact(projectId, 'Ada', 1234567),
      callsign: 'M7ABC',
    };
    const build = {
      ...newFormatBuild(projectId, 'opengd77-1701'),
      contactOverrides: [{ libraryEntityId: contact.id, wireName: 'Pinned Contact' }],
      exportSettings: {
        digitalContactExportNameMode: 'callsign-name' as const,
        shortenNames: false,
      },
    };
    const library = {
      channels: [],
      zones: [],
      talkGroups: [],
      digitalContacts: [contact],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'contact');
    const row = rows.find((entry) => entry.libraryEntityId === contact.id);
    expect(row?.generatedWireName).toBe(digitalContactExportBaseName(contact, 'callsign-name'));
    expect(row?.effectiveWireName).toBe('Pinned Contact');
    expect(row?.hasWireNameOverride).toBe(true);
  });

  it('keeps analog contact generated wire name pure when override is set', () => {
    const projectId = 'proj-analog-contact-purity';
    const contact = newAnalogContact(projectId, 'DTMF Pad');
    const build = {
      ...newFormatBuild(projectId, 'opengd77-1701'),
      contactOverrides: [{ libraryEntityId: contact.id, wireName: 'Pinned Analog' }],
      exportSettings: { shortenNames: false },
    };
    const library = {
      channels: [],
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [contact],
      rxGroupLists: [],
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'contact');
    const row = rows.find((entry) => entry.libraryEntityId === contact.id);
    expect(row?.generatedWireName).toBe(analogContactExportBaseName(contact));
    expect(row?.effectiveWireName).toBe('Pinned Analog');
    expect(row?.hasWireNameOverride).toBe(true);
  });

  it('hides AM airband channels on OpenGD77 DM-1701 wire preview', () => {
    const projectId = 'proj-dm1701-airband';
    const air: Channel = {
      ...newChannel(projectId, 'EGLL Tower'),
      rxFrequency: 118_975_000,
      modeProfiles: [defaultModeProfile('am')],
    };
    const fm = withExportEligibleDefaults({
      ...newChannel(projectId, '2m Local'),
      rxFrequency: 145_500_000,
      modeProfiles: [defaultModeProfile('fm')],
    });
    const build = {
      ...newRadioBuild('proj', 'baofeng-dm1701', 'DM-1701'),
      defaultEgressFormatId: 'opengd77',
      defaultEgressProfileId: 'opengd77-1701',
    };
    const library = {
      channels: [air, fm],
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };

    const rows = previewWireRows(build, library, 'channel');
    expect(rows.map((row) => row.libraryEntityId)).toEqual([fm.id]);
  });
});

describe('previewWireRows: flat-memory location labels', () => {
  it('labels KT-WP12 channel rows with their memory location, and leaves the RT95 alone', () => {
    const ch = withExportEligibleDefaults({
      ...newChannel('p1', 'Test', ''),
      rxFrequency: 145_500_000,
      txFrequency: 145_500_000,
    });
    const lib = {
      channels: [ch],
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
    const kt = newRadioBuildForProfile('p1', 'radio-io-kt-wp12').build;
    expect(previewWireRows(kt, lib, 'channel')[0]?.expansionNote).toBe('Location 1');
    const rt = newRadioBuildForProfile('p1', 'radio-io-rt95').build;
    expect(previewWireRows(rt, lib, 'channel')[0]?.expansionNote ?? '').not.toMatch(/Location/);
  });
});

describe('previewWireRows: stock RT95 name note (#1464)', () => {
  function library(channels: Channel[]) {
    return {
      channels,
      zones: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      scanLists: [],
    };
  }
  const named = (name: string): Channel =>
    withExportEligibleDefaults({
      ...newChannel('p1', name, ''),
      rxFrequency: 145_500_000,
      txFrequency: 145_500_000,
    });

  it('notes names the stock CPS would show as spaces, and only on the stock target', () => {
    const lib = library([named('Gb3'), named('GB3')]);
    for (const [profileId, expectNote] of [
      ['radio-io-rt95', true],
      ['radio-io-rt95-mm9pdy', false],
    ] as const) {
      const { build } = newRadioBuildForProfile('p1', profileId);
      const rows = previewWireRows(build, lib, 'channel');
      const lower = rows.find((r) => r.effectiveWireName === 'Gb3')!;
      const upper = rows.find((r) => r.effectiveWireName === 'GB3')!;
      expect(Boolean(lower.wireNameNote)).toBe(expectNote);
      expect(upper.wireNameNote).toBeUndefined();
    }
  });
});
