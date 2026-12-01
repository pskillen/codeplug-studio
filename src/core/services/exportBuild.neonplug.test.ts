import { describe, expect, it } from 'vitest';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import { unzipSync, strFromU8 } from 'fflate';
import {
  emptyLibrary,
  newAprsConfiguration,
  newChannel,
  newDigitalContact,
  newRadioBuildForProfile,
  newRxGroupList,
  newTalkGroup,
} from '@core/domain/factories.ts';
import type { Channel } from '@core/models/library.ts';
import type { DigitalChannelMode } from '@core/models/libraryTypes.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import { exportBuildZip } from './exportBuild.ts';
import type { NeonplugCodeplugData } from '@core/import-export/formats/neonplug/wireTypes.ts';
import { NEONPLUG_JSON_FILE_NAME } from '@core/import-export/formats/neonplug/serialise.ts';
import { buildNeonplugZip } from '@core/import-export/formats/neonplug/packageZip.ts';
import { NEONPLUG_APRS_GREENFIELD_WARNING } from '@core/import-export/formats/neonplug/aprsSettingsWire.ts';

const projectId = 'proj-neonplug-export';

function fmChannel(id: string, name: string, rxHz: number): Channel {
  return {
    ...newChannel(projectId, name),
    id,
    rxFrequency: rxHz,
    txFrequency: rxHz,
    power: 100,
    modeProfiles: [
      {
        mode: 'fm',
        rxTone: '88.5',
        txTone: '88.5',
        squelch: null,
        bandwidthKHz: 12.5,
      },
    ],
  };
}

function dmrChannel(id: string, name: string): Channel {
  return {
    ...newChannel(projectId, name),
    id,
    rxFrequency: 439_425_000,
    txFrequency: 430_425_000,
    power: 50,
    modeProfiles: [
      {
        mode: 'dmr',
        colourCode: 11,
        timeslot: 2,
        ownDigitalIdId: null,
        contactRef: null,
        rxGroupListId: null,
      },
    ],
  };
}

function libraryOf(...channels: Channel[]): LibrarySlice {
  return {
    ...emptyLibrary(),
    channels,
  };
}

function parseZip(zip: Uint8Array): NeonplugCodeplugData {
  const entries = unzipSync(zip);
  const raw = entries[NEONPLUG_JSON_FILE_NAME];
  expect(raw).toBeDefined();
  return JSON.parse(strFromU8(raw!)) as NeonplugCodeplugData;
}

describe('exportBuildZip neonplug', () => {
  it('exports DM32UV channels with sequential numbers into a .neonplug ZIP', () => {
    const chFm = fmChannel('ch-fm', 'GB3AO', 145_600_000);
    const chDmr = dmrChannel('ch-dmr', 'GB7EM');
    const { build, egress } = newRadioBuildForProfile(projectId, 'neonplug-dm32uv', 'Neon DM32');
    const { zip, files, warnings } = exportBuildZip({
      build,
      egress,
      library: libraryOf(chFm, chDmr),
      options: { shortenNames: false },
    });

    expect(Object.keys(files)).toEqual([NEONPLUG_JSON_FILE_NAME]);
    expect(
      warnings.every((w) => !/truncat|exceeds \d+ characters/i.test(formatExportWarning(w))),
    ).toBe(true);

    const data = parseZip(zip);
    expect(data.version).toBe('1.0.0');
    expect(data.radioInfo.model).toBe('DP570UV');
    expect(data.zones).toEqual([]);
    expect(data.contacts).toEqual([]);
    expect(data.channels).toHaveLength(2);
    expect(data.channels[0]).toMatchObject({
      number: 1,
      name: 'GB3AO',
      mode: 'Analog',
      rxFrequency: 145.6,
      power: 'High',
      rxCtcssDcs: { type: 'CTCSS', value: 88.5 },
      contactId: 0,
    });
    expect(data.channels[1]).toMatchObject({
      number: 2,
      name: 'GB7EM',
      mode: 'Digital',
      colorCode: 11,
      slotOperation: 1,
      power: 'Medium',
      contactId: 0,
    });
  });

  it('writes DMR contacts only: an NXDN or P25 contact is never a DMR contact with its number', () => {
    const { build, egress } = newRadioBuildForProfile(projectId, 'neonplug-dm32uv', 'Neon DM32');
    const several = {
      ...newDigitalContact(projectId, 'Bo Both', 2_340_002, 'dmr'),
      modes: ['dmr', 'nxdn'] as DigitalChannelMode[],
      nxdnId: 45_678,
    };
    const { zip, warnings } = exportBuildZip({
      build,
      egress,
      library: {
        ...libraryOf(dmrChannel('ch-dmr', 'GB7EM')),
        talkGroups: [newTalkGroup(projectId, 'NX Wide', 64_999, 'nxdn')],
        digitalContacts: [
          newDigitalContact(projectId, 'Alice DMR', 2_340_001, 'dmr'),
          newDigitalContact(projectId, 'Nora NXDN', 41_234, 'nxdn'),
          newDigitalContact(projectId, 'Pete P25', 7_654_321, 'p25'),
          several,
        ],
      },
      options: { shortenNames: false },
    });
    expect(parseZip(zip).contacts.map((contact) => [contact.name, contact.dmrId])).toEqual([
      ['Alice DMR', 2_340_001],
      ['Bo Both', 2_340_002],
    ]);
    expect(warnings.map(formatExportWarning).some((line) => line.includes('are not DMR'))).toBe(
      true,
    );
  });

  it('exports UV5R-Mini using flat-memory slot numbers', () => {
    const ch1 = fmChannel('ch-1', 'First', 145_500_000);
    const ch2 = fmChannel('ch-2', 'Second', 433_500_000);
    const { build: baseBuild, egress } = newRadioBuildForProfile(
      projectId,
      'neonplug-uv5rmini',
      'Neon UV5R',
    );
    const build = {
      ...baseBuild,
      channelOverrides: [
        { libraryEntityId: ch2.id, orderOrSlot: 2 },
        { libraryEntityId: ch1.id, orderOrSlot: 5 },
      ],
    };

    const { zip } = exportBuildZip({
      build,
      egress,
      library: libraryOf(ch1, ch2),
      options: { shortenNames: false },
    });

    const data = parseZip(zip);
    expect(data.radioInfo.model).toBe('UV5R-Mini');
    expect(data.channels.map((c) => ({ number: c.number, name: c.name }))).toEqual([
      { number: 2, name: 'Second' },
      { number: 5, name: 'First' },
    ]);
  });

  it('merges Studio projection into a donor .neonplug base', () => {
    const chFm = fmChannel('ch-fm', 'GB3AO', 145_600_000);
    const { build, egress } = newRadioBuildForProfile(projectId, 'neonplug-dm32uv', 'Neon DM32');
    const baseBody = JSON.stringify({
      version: '1.0.0',
      exportDate: '2020-01-01T00:00:00.000Z',
      channels: [{ number: 99, name: 'OLD' }],
      zones: [{ number: 1, name: 'OldZone', channelNumbers: [99] }],
      scanLists: [],
      contacts: [],
      rxGroups: [],
      radioIds: [{ index: 0, dmrId: '2345678', name: 'Op' }],
      quickContacts: [{ index: 1 }],
      messages: ['Keep me'],
      digitalEmergencies: [],
      analogEmergencies: [],
      encryptionKeys: [],
      digitalEmergencyConfig: { countIndex: 2 },
      radioSettings: { powerOnDisplayLine1: 'RADIO' },
      radioInfo: { model: 'DP570UV', firmware: 'donor-fw' },
    });
    const baseNeonplugBytes = buildNeonplugZip({ [NEONPLUG_JSON_FILE_NAME]: baseBody });

    const { zip, warnings } = exportBuildZip({
      build,
      egress,
      library: libraryOf(chFm),
      options: { shortenNames: false },
      baseNeonplugBytes,
    });

    const data = parseZip(zip);
    expect(data.radioSettings).toEqual({ powerOnDisplayLine1: 'RADIO' });
    expect(data.radioIds).toEqual([{ index: 0, dmrId: '2345678', name: 'Op' }]);
    expect(data.messages).toEqual(['Keep me']);
    expect(data.radioInfo.firmware).toBe('donor-fw');
    expect(data.channels).toHaveLength(1);
    expect(data.channels[0]?.name).toBe('GB3AO');
    expect(data.zones).toEqual([]);
    expect(data.exportDate).not.toBe('2020-01-01T00:00:00.000Z');
    expect(warnings.every((w) => !/UV5R-Mini/.test(formatExportWarning(w)))).toBe(true);
  });

  it('merges using egress hydration when no session donor bytes', () => {
    const chFm = fmChannel('ch-fm', 'GB3AO', 145_600_000);
    const { build, egress: baseEgress } = newRadioBuildForProfile(
      projectId,
      'neonplug-dm32uv',
      'Neon DM32',
    );
    const egress = {
      ...baseEgress,
      hydration: {
        formatId: 'neonplug' as const,
        sourceFileName: 'radio.neonplug',
        capturedAt: '2026-07-20T12:00:00.000Z',
        retain: {
          radioIds: [{ index: 0, dmrId: '111', dmrIdValue: 111, dmrIdBytes: [111], name: 'Me' }],
          quickContacts: [],
          messages: ['stored'],
          digitalEmergencies: [],
          analogEmergencies: [],
          encryptionKeys: [],
          digitalEmergencyConfig: null,
          radioSettings: { powerOnDisplayLine1: 'STORED' },
          radioInfo: { model: 'DP570UV', firmware: 'hydrated' },
        },
      },
    };

    const { zip } = exportBuildZip({
      build,
      egress,
      library: libraryOf(chFm),
      options: { shortenNames: false },
    });

    const data = parseZip(zip);
    expect(data.radioSettings).toEqual({ powerOnDisplayLine1: 'STORED' });
    expect(data.messages).toEqual(['stored']);
    expect(data.radioInfo.firmware).toBe('hydrated');
    expect(data.channels[0]?.name).toBe('GB3AO');
  });

  it('exports expanded talk-group channels into a .neonplug ZIP by default', () => {
    const tg1 = { ...newTalkGroup(projectId, 'TG1', 101), id: 'tg-1' };
    const tg2 = { ...newTalkGroup(projectId, 'TG2', 102), id: 'tg-2' };
    const rgl = {
      ...newRxGroupList(projectId, 'Local'),
      id: 'rgl-1',
      members: [
        { ref: { kind: 'talkGroup' as const, id: tg1.id } },
        { ref: { kind: 'talkGroup' as const, id: tg2.id } },
      ],
    };
    const channel: Channel = {
      ...newChannel(projectId, 'Glasgow'),
      id: 'ch-1',
      rxFrequency: 438_800_000,
      txFrequency: 434_000_000,
      power: 50,
      modeProfiles: [
        {
          mode: 'dmr',
          colourCode: 1,
          timeslot: 1,
          ownDigitalIdId: null,
          contactRef: null,
          rxGroupListId: rgl.id,
        },
      ],
    };
    const { build, egress } = newRadioBuildForProfile(projectId, 'neonplug-dm32uv', 'Neon Expand');
    const library: LibrarySlice = {
      ...emptyLibrary(),
      channels: [channel],
      talkGroups: [tg1, tg2],
      rxGroupLists: [rgl],
    };

    const { zip } = exportBuildZip({
      build,
      egress,
      library,
      options: { shortenNames: false },
    });

    const data = parseZip(zip);
    expect(data.channels).toHaveLength(3);
    expect(data.channels[0]?.rxGroupListId).toBe(0);
    expect(data.channels[2]?.name).toMatch(/Scratch/i);
  });

  it('warns on greenfield when library has APRS config and leaves radioSettings null', () => {
    const ch = dmrChannel('ch-dmr', 'GB7EM');
    const { build, egress } = newRadioBuildForProfile(projectId, 'neonplug-dm32uv', 'Neon APRS');
    const library: LibrarySlice = {
      ...emptyLibrary(),
      channels: [ch],
      aprsConfiguration: {
        ...newAprsConfiguration(projectId, 'Home'),
        autoTxIntervalSec: 180,
        channelSlots: [
          {
            channelRef: { kind: 'channel', id: ch.id },
            timeslot: 1,
            targetDmrId: 23551,
            callType: 'group',
          },
        ],
      },
    };

    const { zip, warnings } = exportBuildZip({
      build,
      egress,
      library,
      options: { shortenNames: false },
    });

    const data = parseZip(zip);
    expect(data.radioSettings).toBeNull();
    expect(warnings.map((w) => formatExportWarning(w))).toContain(NEONPLUG_APRS_GREENFIELD_WARNING);
  });

  it('patches donor radioSettings APRS fields on merge-export', () => {
    const ch = dmrChannel('ch-dmr', 'GB7EM');
    const { build, egress } = newRadioBuildForProfile(
      projectId,
      'neonplug-dm32uv',
      'Neon APRS Merge',
    );
    const library: LibrarySlice = {
      ...emptyLibrary(),
      channels: [ch],
      aprsConfiguration: {
        ...newAprsConfiguration(projectId, 'Home'),
        autoTxIntervalSec: 180,
        positionSource: 'fixed',
        fixedLocation: { lat: 55.9, lon: -3.2 },
        channelSlots: [
          {
            channelRef: { kind: 'channel', id: ch.id },
            timeslot: 1,
            targetDmrId: 23551,
            callType: 'group',
          },
          {
            channelRef: null,
            timeslot: null,
            targetDmrId: 23551,
            callType: 'group',
          },
        ],
      },
    };

    const baseBody = JSON.stringify({
      version: '1.0.0',
      exportDate: '2020-01-01T00:00:00.000Z',
      channels: [],
      zones: [],
      scanLists: [],
      contacts: [],
      rxGroups: [],
      radioIds: [],
      quickContacts: [],
      messages: [],
      digitalEmergencies: [],
      analogEmergencies: [],
      encryptionKeys: [],
      digitalEmergencyConfig: null,
      radioSettings: {
        powerOnDisplayLine1: 'RADIO',
        aprsRepeaterActiveDelay: 3,
        aprsUploadId: 1,
        aprsReportChannel1: 99,
      },
      radioInfo: { model: 'DP570UV', firmware: 'donor-fw' },
    });
    const baseNeonplugBytes = buildNeonplugZip({ [NEONPLUG_JSON_FILE_NAME]: baseBody });

    const { zip, warnings } = exportBuildZip({
      build,
      egress,
      library,
      options: { shortenNames: false },
      baseNeonplugBytes,
    });

    const data = parseZip(zip);
    const settings = data.radioSettings as Record<string, unknown>;
    expect(settings.powerOnDisplayLine1).toBe('RADIO');
    expect(settings.aprsRepeaterActiveDelay).toBe(3);
    expect(settings.aprsScheduledSendTime).toBe(6);
    expect(settings.aprsFixedBeacon).toBe(true);
    expect(settings.aprsReportChannel1).toBe(1);
    expect(settings.aprsReportChannel2).toBe(0);
    expect(settings.aprsCallType).toBe(true);
    expect(settings.aprsUploadId).toBe(23551);
    expect(settings.latitudeDirection).toBe('N');
    expect(settings.longitudeDirection).toBe('W');
    expect(warnings.map((w) => formatExportWarning(w))).not.toContain(
      NEONPLUG_APRS_GREENFIELD_WARNING,
    );
  });
});
