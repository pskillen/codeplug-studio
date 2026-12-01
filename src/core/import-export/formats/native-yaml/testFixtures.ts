import { DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS } from '@core/models/channelBehaviourDefaults.ts';
import { DEFAULT_ZONE_BEHAVIOUR_DEFAULTS } from '@core/models/zoneBehaviourDefaults.ts';
import type { ProjectAggregate } from '../../projectDocument.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import type {
  AnalogContact,
  Channel,
  DigitalContact,
  OwnDigitalId,
  RxGroupList,
  TalkGroup,
  Zone,
} from '@core/models/library.ts';
import type { AprsConfiguration } from '@core/models/aprs.ts';
import type { Satellite } from '@core/models/satellite.ts';
import type { TrackingSettings } from '@core/models/trackingSettings.ts';
import type { ProjectMeta } from '@core/models/project.ts';
import { initialRevision } from '@core/models/revision.ts';

export const FIXTURE_TIMESTAMP = '2026-07-02T10:00:00.000Z';
export const FIXTURE_PROJECT_ID = '11111111-1111-4111-8111-111111111111';
export const FIXTURE_CHANNEL_A_ID = '22222222-2222-4222-8222-222222222222';
export const FIXTURE_CHANNEL_B_ID = '33333333-3333-4333-8333-333333333333';
export const FIXTURE_ZONE_ID = '44444444-4444-4444-8444-444444444444';
export const FIXTURE_TG_ID = '55555555-5555-4555-8555-555555555555';
export const FIXTURE_DIGITAL_CONTACT_ID = '66666666-6666-4666-8666-666666666666';
export const FIXTURE_ANALOG_CONTACT_ID = '77777777-7777-4777-8777-777777777777';
export const FIXTURE_RX_LIST_ID = '88888888-8888-4888-8888-888888888888';
export const FIXTURE_BUILD_ID = '99999999-9999-4999-8999-999999999999';
export const FIXTURE_EGRESS_PATH_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const FIXTURE_RADIO_TARGET_ID = 'baofeng-dm1701';
export const FIXTURE_APRS_CONFIG_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const FIXTURE_SATELLITE_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
export const FIXTURE_TRACKING_SETTINGS_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
export const FIXTURE_CHILD_ZONE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const FIXTURE_PARENT_ZONE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const FIXTURE_SATELLITE_TRANSMITTER_ID = '12121212-1212-4212-8212-121212121212';
export const FIXTURE_DMR_OWN_ID = '13131313-1313-4313-8313-131313131313';
export const FIXTURE_NXDN_OWN_ID = '14141414-1414-4414-8414-141414141414';

function rowMeta(projectId: string, id: string) {
  return {
    id,
    projectId,
    revision: initialRevision(),
    updatedAt: FIXTURE_TIMESTAMP,
  };
}

export function fixtureProjectMeta(): ProjectMeta {
  return {
    ...rowMeta(FIXTURE_PROJECT_ID, FIXTURE_PROJECT_ID),
    createdAt: FIXTURE_TIMESTAMP,
    name: 'Fixture project',
    description: 'Export golden fixture',
    notes: '',
    author: 'test',
  };
}

export function minimalProjectAggregate(): ProjectAggregate {
  const meta = fixtureProjectMeta();
  const channelDefaults = { ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS };
  const zoneDefaults = { ...DEFAULT_ZONE_BEHAVIOUR_DEFAULTS };
  return {
    meta: { ...meta, channelDefaults, zoneDefaults },
    channels: [],
    zones: [],
    talkGroups: [],
    digitalContacts: [],
    ownDigitalIds: [],
    analogContacts: [],
    rxGroupLists: [],
    scanLists: [],
    satellites: [],
    channelDefaults,
    zoneDefaults,
    aprsConfiguration: null,
    radioBuilds: [],
    egressPaths: [],
    trackingSettings: null,
  };
}

export function fullLibraryAggregate(): ProjectAggregate {
  const meta = fixtureProjectMeta();
  const projectId = FIXTURE_PROJECT_ID;

  const talkGroup: TalkGroup = {
    ...rowMeta(projectId, FIXTURE_TG_ID),
    mode: 'dmr',
    name: 'Scotland',
    digitalId: 950,
    comment: 'TG fixture',
    abbreviation: 'Sco',
  };

  const digitalContact: DigitalContact = {
    ...rowMeta(projectId, FIXTURE_DIGITAL_CONTACT_ID),
    modes: ['dmr'],
    name: 'MM0HAM',
    digitalId: 1234567,
    callsign: 'MM0HAM',
    city: 'Edinburgh',
    state: 'Scotland',
    country: 'United Kingdom',
    remarks: '',
    comment: '',
  };

  const analogContact: AnalogContact = {
    ...rowMeta(projectId, FIXTURE_ANALOG_CONTACT_ID),
    name: 'EchoLink',
    code: '12345',
    comment: '',
  };

  const channelA: Channel = {
    ...rowMeta(projectId, FIXTURE_CHANNEL_A_ID),
    name: 'GB3DA Demo',
    callsign: 'GB3DA',
    rxFrequency: 430_912_500,
    txFrequency: 430_912_500,
    location: { lat: 55.9533, lon: -3.1883 },
    useLocation: true,
    maidenheadLocator: 'IO85vs',
    power: 25,
    scanInclusion: 'default',
    forbidTransmit: 'default',
    txPermit: 'default',
    comment: 'Analog FM',
    primaryMode: null,
    scanListId: undefined,
    modeProfiles: [
      {
        mode: 'fm',
        squelch: 50,
        rxTone: '88.5',
        txTone: 'none',
        bandwidthKHz: 12.5,
        analogSquelchMode: 'default',
      },
    ],
  };

  const channelB: Channel = {
    ...rowMeta(projectId, FIXTURE_CHANNEL_B_ID),
    name: 'DMR Scotland',
    callsign: 'GB7GL',
    rxFrequency: 439_087_500,
    txFrequency: 430_587_500,
    location: null,
    useLocation: false,
    maidenheadLocator: null,
    power: null,
    scanInclusion: 'skip',
    forbidTransmit: 'default',
    txPermit: 'default',
    comment: '',
    primaryMode: null,
    scanListId: undefined,
    modeProfiles: [
      {
        mode: 'dmr',
        colourCode: 1,
        timeslot: 2,
        ownDigitalIdId: FIXTURE_DMR_OWN_ID,
        dmrMode: null,
        contactRef: { kind: 'digitalContact', id: FIXTURE_DIGITAL_CONTACT_ID },
        rxGroupListId: FIXTURE_RX_LIST_ID,
        sendTalkerAlias: 'default',
      },
    ],
    aprs: {
      receiveEnabled: true,
      reportType: 'digital',
      digitalPttMode: 'on',
      reportSlotIndex: 1,
    },
  };

  const ownDigitalIds: OwnDigitalId[] = [
    {
      ...rowMeta(projectId, FIXTURE_DMR_OWN_ID),
      name: 'Home',
      protocol: 'dmr',
      number: 2351123,
      isDefault: true,
    },
    {
      ...rowMeta(projectId, FIXTURE_NXDN_OWN_ID),
      name: 'Home NXDN',
      protocol: 'nxdn',
      number: 1234,
      isDefault: true,
    },
  ];

  const aprsConfiguration: AprsConfiguration = {
    ...rowMeta(projectId, FIXTURE_APRS_CONFIG_ID),
    name: 'Home APRS',
    comment: 'Fixture APRS',
    manualTxIntervalSec: null,
    autoTxIntervalSec: 300,
    positionSource: 'gps',
    fixedLocation: null,
    channelSlots: [
      {
        channelRef: { kind: 'channel', id: FIXTURE_CHANNEL_B_ID },
        timeslot: 1,
        targetDmrId: 234999,
        callType: 'group',
      },
    ],
  };

  const satellite: Satellite = {
    ...rowMeta(projectId, FIXTURE_SATELLITE_ID),
    name: 'ISS (ZARYA)',
    noradId: 25544,
    enabled: true,
    source: 'celestrak',
    tleLine1: '1 25544U 98067A   24045.51782528  .00016717 00000-0   30589-3 0  9993',
    tleLine2: '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.4956032 430001',
    epoch: '2024-02-14T12:25:40.104Z',
    classification: 'U',
    inclinationDeg: 51.6416,
    raanDeg: 247.4627,
    eccentricity: 0.0006703,
    argPerigeeDeg: 130.536,
    meanAnomalyDeg: 325.0288,
    meanMotionRevPerDay: 15.4956032,
    bstar: 0.00030589,
    elementSetNumber: 999,
    revolutionNumber: 43000,
    transmitters: [
      {
        id: FIXTURE_SATELLITE_TRANSMITTER_ID,
        label: 'FM Voice Repeater',
        mode: 'FM',
        uplinkHz: 145_990_000,
        downlinkHz: 437_800_000,
        uplinkToneHz: 67.0,
        downlinkToneHz: null,
        source: 'manual',
        satnogsUuid: null,
        satnogsAlive: null,
        satnogsStatus: null,
        satnogsSyncedAt: null,
        dismissed: false,
        includeInWrite: true,
      },
    ],
  };

  const trackingSettings: TrackingSettings = {
    ...rowMeta(projectId, FIXTURE_TRACKING_SETTINGS_ID),
    positionSource: 'maidenhead',
    location: { lat: 55.9533, lon: -3.1883 },
    maidenheadLocator: 'IO85vs',
  };

  const zone: Zone = {
    ...rowMeta(projectId, FIXTURE_ZONE_ID),
    name: 'Edinburgh',
    members: [{ kind: 'channel', channelId: FIXTURE_CHANNEL_A_ID }],
    comment: 'Zone fixture',
  };

  const rxGroupList: RxGroupList = {
    ...rowMeta(projectId, FIXTURE_RX_LIST_ID),
    name: 'Scotland TG list',
    members: [{ ref: { kind: 'talkGroup', id: FIXTURE_TG_ID }, timeSlotOverride: 2 }],
  };

  const channelDefaults = { ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS };
  const zoneDefaults = { ...DEFAULT_ZONE_BEHAVIOUR_DEFAULTS };

  return {
    meta: { ...meta, channelDefaults, zoneDefaults },
    channels: [channelA, channelB],
    zones: [zone],
    talkGroups: [talkGroup],
    digitalContacts: [digitalContact],
    ownDigitalIds,
    analogContacts: [analogContact],
    rxGroupLists: [rxGroupList],
    scanLists: [],
    satellites: [satellite],
    channelDefaults,
    zoneDefaults,
    aprsConfiguration,
    radioBuilds: [],
    egressPaths: [],
    trackingSettings,
  };
}

export function projectWithRadioBuildAggregate(): ProjectAggregate {
  const base = fullLibraryAggregate();
  const build: RadioBuild = {
    ...rowMeta(FIXTURE_PROJECT_ID, FIXTURE_BUILD_ID),
    radioTargetId: FIXTURE_RADIO_TARGET_ID,
    name: 'OpenGD77 1701',
    layout: {
      sections: [
        {
          kind: 'zoneGrouping',
          zones: [
            {
              id: FIXTURE_ZONE_ID,
              name: 'Edinburgh',
              channelIds: [FIXTURE_CHANNEL_A_ID, FIXTURE_CHANNEL_B_ID],
            },
          ],
        },
        {
          kind: 'flatMemory',
          channelIds: [FIXTURE_CHANNEL_B_ID, FIXTURE_CHANNEL_A_ID],
          scanFlags: {
            [FIXTURE_CHANNEL_A_ID]: false,
            [FIXTURE_CHANNEL_B_ID]: true,
          },
        },
      ],
    },
    channelOverrides: [
      {
        libraryEntityId: FIXTURE_CHANNEL_A_ID,
        wireName: 'GB3DA Demo',
      },
      {
        libraryEntityId: FIXTURE_CHANNEL_B_ID,
        wireName: 'GB7GL Scot',
      },
    ],
    zoneOverrides: [{ libraryEntityId: FIXTURE_ZONE_ID, wireName: 'Edinburgh' }],
    scanListOverrides: [],
    satelliteOverrides: [],
    talkGroupOverrides: [{ libraryEntityId: FIXTURE_TG_ID, wireName: 'Scotland' }],
    rxGroupListOverrides: [{ libraryEntityId: FIXTURE_RX_LIST_ID, wireName: 'Scotland TG' }],
    contactOverrides: [{ libraryEntityId: FIXTURE_DIGITAL_CONTACT_ID, wireName: 'MM0HAM' }],
    exportUnlinkedChannels: true,
    exportUnlinkedTalkGroups: true,
    exportUnlinkedRxGroupLists: true,
  };

  const egressPath: EgressPath = {
    ...rowMeta(FIXTURE_PROJECT_ID, FIXTURE_EGRESS_PATH_ID),
    radioBuildId: FIXTURE_BUILD_ID,
    formatId: 'opengd77',
    profileId: 'opengd77-1701',
    kind: 'cps-file',
  };

  return {
    ...base,
    radioBuilds: [build],
    egressPaths: [egressPath],
  };
}

export function nestedZonesAggregate(): ProjectAggregate {
  const base = fullLibraryAggregate();
  const projectId = FIXTURE_PROJECT_ID;
  const childZone: Zone = {
    ...rowMeta(projectId, FIXTURE_CHILD_ZONE_ID),
    name: 'Glasgow',
    members: [{ kind: 'channel', channelId: FIXTURE_CHANNEL_A_ID }],
    comment: '',
  };
  const parentZone: Zone = {
    ...rowMeta(projectId, FIXTURE_PARENT_ZONE_ID),
    name: 'Scotland',
    members: [
      { kind: 'zone', zoneId: FIXTURE_CHILD_ZONE_ID },
      { kind: 'channel', channelId: FIXTURE_CHANNEL_B_ID },
    ],
    comment: 'Nested fixture',
  };
  return {
    ...base,
    zones: [childZone, parentZone, ...base.zones],
  };
}

/** Glasgow nests PMR446; PMR446 is omitFromExport (nested-only building block). */
export function glasgowPmrNestedAggregate(): ProjectAggregate {
  const base = fullLibraryAggregate();
  const projectId = FIXTURE_PROJECT_ID;
  const pmrZone: Zone = {
    ...rowMeta(projectId, FIXTURE_CHILD_ZONE_ID),
    name: 'PMR446',
    omitFromExport: true,
    members: [{ kind: 'channel', channelId: FIXTURE_CHANNEL_A_ID }],
    comment: '',
  };
  const glasgowZone: Zone = {
    ...rowMeta(projectId, FIXTURE_PARENT_ZONE_ID),
    name: 'Glasgow',
    members: [
      { kind: 'channel', channelId: FIXTURE_CHANNEL_B_ID },
      { kind: 'zone', zoneId: FIXTURE_CHILD_ZONE_ID },
    ],
    comment: '',
  };
  return {
    ...base,
    zones: [pmrZone, glasgowZone],
  };
}
