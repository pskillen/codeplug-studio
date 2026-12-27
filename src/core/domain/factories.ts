import { newId } from '../models/ids.ts';
import type { DigitalChannelMode } from '../models/libraryTypes.ts';
import { contactIdFieldsForMode } from './digitalContactModes.ts';
import type { BuildEntityOverride, EgressPath, RadioBuild } from '../models/index.ts';
import type { ProjectMeta } from '../models/project.ts';
import type { Satellite } from '../models/satellite.ts';
import type { TrackingSettings } from '../models/trackingSettings.ts';
import { DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS } from '../models/channelBehaviourDefaults.ts';
import { DEFAULT_ZONE_BEHAVIOUR_DEFAULTS } from '../models/zoneBehaviourDefaults.ts';
import type {
  AnalogContact,
  Channel,
  DigitalContact,
  Library,
  OwnDigitalId,
  CallsignOwnDigitalId,
  CallsignOwnDigitalIdProtocol,
  NumericOwnDigitalId,
  NumericOwnDigitalIdProtocol,
  RxGroupList,
  ScanList,
  TalkGroup,
  Zone,
} from '../models/library.ts';
import { emptyTraitLayout } from '../models/traitLayout.ts';
import { initialRevision, isoNow } from '../models/revision.ts';
import { egressKindForFormatId } from '../models/egressPath.ts';
import {
  radioTargetFor,
  radioTargetIdForProfile,
  type CompatibleEgress,
} from '../radio-targets/index.ts';

export function emptyLibrary(): Library {
  return {
    channels: [],
    analogContacts: [],
    talkGroups: [],
    digitalContacts: [],
    ownDigitalIds: [],
    rxGroupLists: [],
    scanLists: [],
    zones: [],
    satellites: [],
    aprsConfiguration: null,
    channelDefaults: { ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS },
    zoneDefaults: { ...DEFAULT_ZONE_BEHAVIOUR_DEFAULTS },
  };
}

function emptyRadioBuildOverrides(): {
  channelOverrides: BuildEntityOverride[];
  zoneOverrides: BuildEntityOverride[];
  scanListOverrides: BuildEntityOverride[];
  talkGroupOverrides: BuildEntityOverride[];
  rxGroupListOverrides: BuildEntityOverride[];
  contactOverrides: BuildEntityOverride[];
  satelliteOverrides: BuildEntityOverride[];
} {
  return {
    channelOverrides: [],
    zoneOverrides: [],
    scanListOverrides: [],
    talkGroupOverrides: [],
    rxGroupListOverrides: [],
    contactOverrides: [],
    satelliteOverrides: [],
  };
}

export function newProjectMeta(name: string, projectId: string = newId()): ProjectMeta {
  const now = isoNow();
  return {
    id: projectId,
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    createdAt: now,
    name,
    description: '',
    notes: '',
    author: '',
  };
}

export function newRadioBuild(projectId: string, radioTargetId: string, name?: string): RadioBuild {
  const target = radioTargetFor(radioTargetId);
  if (!target) {
    throw new Error(`Unknown radio target: ${radioTargetId}`);
  }
  const now = isoNow();
  return {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    radioTargetId: target.id,
    name: name ?? target.label,
    layout: emptyTraitLayout(),
    ...emptyRadioBuildOverrides(),
    exportUnlinkedChannels: true,
    exportUnlinkedTalkGroups: true,
    exportUnlinkedRxGroupLists: true,
    exportUnlinkedDigitalContacts: true,
    exportUnlinkedAnalogContacts: true,
  };
}

export function newEgressPath(
  projectId: string,
  radioBuildId: string,
  compatible: CompatibleEgress,
): EgressPath {
  const now = isoNow();
  return {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    radioBuildId,
    formatId: compatible.formatId,
    profileId: compatible.profileId,
    kind: compatible.kind,
    label: compatible.label,
  };
}

export function newEgressPathFromIds(
  projectId: string,
  radioBuildId: string,
  formatId: string,
  profileId: string,
  label?: string,
): EgressPath {
  const now = isoNow();
  return {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    radioBuildId,
    formatId,
    profileId,
    kind: egressKindForFormatId(formatId),
    label,
  };
}

/** Seed every compatible egress for a radio build (create-time). */
export function seedEgressPathsForBuild(build: RadioBuild): EgressPath[] {
  const target = radioTargetFor(build.radioTargetId);
  if (!target) {
    throw new Error(`Unknown radio target: ${build.radioTargetId}`);
  }
  return target.compatibleEgress.map((compatible) =>
    newEgressPath(build.projectId, build.id, compatible),
  );
}

function withDefaultEgressIdentity(
  build: RadioBuild,
  egress: Pick<EgressPath, 'id' | 'formatId' | 'profileId'>,
): RadioBuild {
  return {
    ...build,
    defaultEgressPathId: egress.id,
    defaultEgressFormatId: egress.formatId,
    defaultEgressProfileId: egress.profileId,
  };
}

/**
 * Create a radio build + all seeded egress paths for a catalog target.
 * Sets `defaultEgressPathId` to the first (preferred) egress.
 */
export function newRadioBuildWithEgresses(
  projectId: string,
  radioTargetId: string,
  name?: string,
): { build: RadioBuild; egressPaths: EgressPath[] } {
  const build = newRadioBuild(projectId, radioTargetId, name);
  const egressPaths = seedEgressPathsForBuild(build);
  const defaultEgress = egressPaths[0];
  return {
    build: defaultEgress ? withDefaultEgressIdentity(build, defaultEgress) : build,
    egressPaths,
  };
}

/**
 * Test / migration helper: create RadioBuild (+ egresses) from a legacy profile id.
 * Prefer {@link newRadioBuildWithEgresses} with an explicit `radioTargetId` in new code.
 */
export function newRadioBuildForProfile(
  projectId: string,
  profileId: string,
  name?: string,
): { build: RadioBuild; egress: EgressPath; egressPaths: EgressPath[] } {
  const radioTargetId = radioTargetIdForProfile(profileId);
  if (!radioTargetId) {
    throw new Error(`Unknown trait profile / no radio target: ${profileId}`);
  }
  const { build, egressPaths } = newRadioBuildWithEgresses(projectId, radioTargetId, name);
  const egress = egressPaths.find((path) => path.profileId === profileId) ?? egressPaths[0];
  if (!egress) {
    throw new Error(`No egress seeded for profile ${profileId}`);
  }
  return {
    build: withDefaultEgressIdentity(build, egress),
    egress,
    egressPaths,
  };
}

/**
 * @deprecated Use {@link newRadioBuildForProfile} or {@link newRadioBuildWithEgresses}.
 * Returns only the RadioBuild (drops formatId/profileId); callers that need egress
 * must use the new helpers.
 */
export function newFormatBuild(projectId: string, profileId: string, name?: string): RadioBuild {
  return newRadioBuildForProfile(projectId, profileId, name).build;
}

export function newChannel(projectId: string, name: string, callsign = ''): Channel {
  const now = isoNow();
  return {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    name,
    callsign,
    rxFrequency: null,
    txFrequency: null,
    location: null,
    useLocation: false,
    maidenheadLocator: null,
    power: null,
    scanInclusion: 'default',
    forbidTransmit: 'default',
    txPermit: 'default',
    comment: '',
    primaryMode: null,
    modeProfiles: [],
  };
}

/**
 * A new channel copying every RF and library field of `source`, with a fresh id and revision
 * and " (copy)" appended to the name.
 */
export function duplicateChannel(projectId: string, source: Channel): Channel {
  const copyName = `${source.name.trim() || 'Untitled channel'} (copy)`;
  const copy = newChannel(projectId, copyName, source.callsign);
  return {
    ...copy,
    abbreviation: source.abbreviation,
    rxFrequency: source.rxFrequency,
    txFrequency: source.txFrequency,
    power: source.power,
    scanInclusion: source.scanInclusion,
    scanListId: source.scanListId,
    forbidTransmit: source.forbidTransmit,
    txPermit: source.txPermit,
    comment: source.comment,
    location: source.location,
    useLocation: source.useLocation,
    maidenheadLocator: source.maidenheadLocator,
    hideFromInternalMap: source.hideFromInternalMap,
    modeProfiles: source.modeProfiles.map((profile) => ({ ...profile })),
    primaryMode: source.primaryMode ?? null,
    aprs: source.aprs ? { ...source.aprs } : undefined,
  };
}

export function newTalkGroup(
  projectId: string,
  name: string,
  digitalId: number,
  mode: TalkGroup['mode'] = 'dmr',
): TalkGroup {
  const now = isoNow();
  return {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    mode,
    name,
    digitalId,
    comment: '',
  };
}

export function newDigitalContact(
  projectId: string,
  name: string,
  digitalId: number,
  mode: DigitalChannelMode = 'dmr',
): DigitalContact {
  const now = isoNow();
  return {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    name,
    // `digitalId` is the ID for `mode`: it lands in that mode's own field.
    ...contactIdFieldsForMode(mode, digitalId),
    callsign: '',
    city: '',
    state: '',
    country: '',
    remarks: '',
    comment: '',
  };
}

export function newAnalogContact(projectId: string, name: string, code = ''): AnalogContact {
  const now = isoNow();
  return {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    name,
    code,
    comment: '',
  };
}

export function newRxGroupList(projectId: string, name: string): RxGroupList {
  const now = isoNow();
  return {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    name,
    members: [],
  };
}

export function newScanList(projectId: string, name: string): ScanList {
  const now = isoNow();
  return {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    name,
    memberChannelIds: [],
  };
}

export { newAprsConfiguration } from './aprs/index.ts';

/** A blank Digital ID. The save path decides `isDefault` (the first ID of a protocol is default). */
export function newOwnDigitalId(
  projectId: string,
  protocol?: NumericOwnDigitalIdProtocol,
  name?: string,
  number?: number,
): NumericOwnDigitalId;
export function newOwnDigitalId(
  projectId: string,
  protocol: CallsignOwnDigitalIdProtocol,
  name?: string,
  callsign?: string,
): CallsignOwnDigitalId;
export function newOwnDigitalId(
  projectId: string,
  ...args:
    | [protocol?: NumericOwnDigitalIdProtocol, name?: string, number?: number]
    | [protocol: CallsignOwnDigitalIdProtocol, name?: string, callsign?: string]
): OwnDigitalId {
  const base = {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: isoNow(),
    name: args[1] ?? '',
    isDefault: false,
  };
  if (args[0] === 'm17' || args[0] === 'ysf')
    return { ...base, protocol: args[0], callsign: args[2] ?? '' };
  return { ...base, protocol: args[0] ?? 'dmr', number: typeof args[2] === 'number' ? args[2] : 0 };
}

export function newZone(projectId: string, name: string): Zone {
  const now = isoNow();
  return {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    name,
    members: [],
    comment: '',
  };
}

/** Test/seed helper — decoded fields correspond to the fixture TLE lines. */
export function newSatellite(
  projectId: string,
  name: string,
  noradId: number,
  overrides: Partial<Satellite> = {},
): Satellite {
  const now = isoNow();
  return {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    name,
    noradId,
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
    transmitters: [],
    ...overrides,
  };
}

export function newTrackingSettings(
  projectId: string,
  overrides: Partial<TrackingSettings> = {},
): TrackingSettings {
  const now = isoNow();
  return {
    id: newId(),
    projectId,
    revision: initialRevision(),
    updatedAt: now,
    positionSource: 'maidenhead',
    location: null,
    maidenheadLocator: null,
    ...overrides,
  };
}
