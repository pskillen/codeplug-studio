import {
  isM17Can,
  M17_CAN_ERROR,
  M17_DESTINATION_ERROR,
  normalizeM17Destination,
} from '@core/domain/m17Address.ts';
import {
  contactHasMode,
  DIGITAL_CONTACT_MODE_ORDER,
  migrateLegacyDigitalContact,
  normalizeContactModes,
} from '@core/domain/digitalContactModes.ts';
import {
  OWN_CALLSIGN_ERROR,
  OWN_DIGITAL_ID_PROTOCOLS,
  isCallsignOwnIdProtocol,
  normalizeOwnCallsign,
  ownDigitalIdValue,
} from '@core/domain/ownDigitalIds.ts';
import { forbidTransmitFromLegacyBoolean } from '@core/import-export/channelBehaviourDefaults/resolve.ts';
import { scanInclusionFromLegacyBoolean } from '@core/import-export/scanInclusion/index.ts';
import { normalizeChannelBehaviourDefaults } from '@core/domain/normalizeChannelBehaviourDefaults.ts';
import { isValidChannelPower } from '@core/domain/validation.ts';
import { normalizeZoneBehaviourDefaults } from '@core/domain/normalizeZoneBehaviourDefaults.ts';
import type {
  AnalogSquelchModeOverride,
  ChannelBehaviourDefaults,
  ForbidTransmitOverride,
  SendTalkerAliasOverride,
  TxPermitOverride,
} from '@core/models/channelBehaviourDefaults.ts';
import type { ZoneBehaviourDefaults } from '@core/models/zoneBehaviourDefaults.ts';
import { extractNeonplugDonorRetain } from '@core/import-export/formats/neonplug/donorRetain.ts';
import { parseNeonplugCodeplugJson } from '@core/import-export/formats/neonplug/merge.ts';
import type { CpsWireHydration } from '@core/models/cpsWireHydration.ts';
import type {
  BuildEntityOverride,
  BuildExportSettings,
  RadioBuild,
} from '@core/models/radioBuild.ts';
import type { EgressKind, EgressPath } from '@core/models/egressPath.ts';
import type { AprsChannelSlot, AprsConfiguration, ChannelAprsBinding } from '@core/models/aprs.ts';
import type { Satellite, SatelliteSource } from '@core/models/satellite.ts';
import type {
  SatelliteTransmitter,
  SatelliteTransmitterSource,
} from '@core/models/satelliteTransmitter.ts';
import {
  SATELLITE_TRANSMITTERS_MIN_SCHEMA,
  synthesizeLegacySatelliteTransmitters,
} from '@core/domain/satellite/legacySatelliteTransmitters.ts';
import type { ObserverPositionSource, TrackingSettings } from '@core/models/trackingSettings.ts';
import type {
  AprsPositionSource,
  AprsPttMode,
  AprsReportType,
  AprsSlotCallType,
  DMRTimeSlot,
} from '@core/models/libraryTypes.ts';
import { CHANNEL_POWER_ABOVE_HIGH } from '@core/models/library.ts';
import type {
  AnalogContact,
  Channel,
  ChannelModeProfile,
  ChannelModeProfileDMR,
  ChannelTone,
  DigitalContact,
  EntityRef,
  Library,
  OwnDigitalId,
  RxGroupList,
  RxGroupListMember,
  ScanInclusion,
  ScanList,
  SsbSideband,
  TalkGroup,
  Zone,
} from '@core/models/library.ts';
import type { ProjectMeta } from '@core/models/project.ts';
import type {
  GoogleDriveInterchange,
  LocalFileInterchange,
  ProjectInterchange,
} from '@core/models/interchange.ts';
import { STUDIO_SCHEMA_VERSION } from '@core/models/schemaVersion.ts';

/** Files below this schema carry the legacy APRS report-channel and zone export fields. */
const LEGACY_APRS_ZONE_FIELDS_BELOW_SCHEMA = 29;
/** From this schema a channel names a Digital ID (`ownDigitalIdId`) instead of a typed number. */
const OWN_DIGITAL_IDS_MIN_SCHEMA = 30;
import type {
  FlatMemoryLayout,
  TraitLayout,
  TraitLayoutSection,
  ZoneGroupingLayout,
  ScanListsLayout,
} from '@core/models/traitLayout.ts';
import { validateChannelOverrideKey } from '@core/import-export/channelExpansion/channelOverrideKey.ts';
import {
  libraryEntityIds,
  validateEntityRef,
  validateRxGroupListId,
  validateScanListId,
  validateScanListMembers,
  validateZoneMembers,
} from '@core/domain/validation.ts';
import { normalizeModeProfile } from '@core/domain/modeProfiles.ts';
import { normalizeChannel } from '@core/domain/normalizeChannel.ts';
import {
  normalizeAprsConfiguration,
  normalizeAprsConfigurationOrNull,
  normalizeOptionalChannelAprs,
} from '@core/domain/aprs/index.ts';
import { migrateAprsSingletonLibrary } from '@core/domain/migrateAprsSingleton.ts';
import { normalizeZoneMemberEntry } from '@core/domain/zoneMembers.ts';
import { migrateProjectAggregate } from '@core/domain/migrateZoneExportFields.ts';
import { parseOverrideArray } from '@core/domain/formatBuildOverrides.ts';
import { pruneStaleBuildReferences } from '@core/domain/pruneStaleBuildReferences.ts';
import { NATIVE_YAML_SCHEMA_VERSION, type ProjectAggregate } from '../../projectDocument.ts';
import {
  NativeYamlImportError,
  expectArray,
  expectBoolean,
  expectNullableBoolean,
  expectNullableNumber,
  expectNullableString,
  expectNumber,
  expectOptionalString,
  expectRecord,
  expectString,
  isRecord,
} from './errors.ts';

function parsePersistableRow(raw: Record<string, unknown>, label: string) {
  return {
    id: expectString(raw.id, `${label}.id`),
    projectId: expectString(raw.projectId, `${label}.projectId`),
    revision: expectNumber(raw.revision, `${label}.revision`),
    updatedAt: expectString(raw.updatedAt, `${label}.updatedAt`),
  };
}

function assertUniqueIds(rows: { id: string }[], label: string): void {
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.id)) {
      throw new NativeYamlImportError(`Duplicate ${label} id: ${row.id}`);
    }
    seen.add(row.id);
  }
}

function parseEntityRef(raw: unknown, label: string): EntityRef {
  const record = expectRecord(raw, label);
  const kind = expectString(record.kind, `${label}.kind`);
  if (
    kind !== 'channel' &&
    kind !== 'talkGroup' &&
    kind !== 'digitalContact' &&
    kind !== 'analogContact'
  ) {
    throw new NativeYamlImportError(`${label}.kind is invalid: ${kind}`);
  }
  return { kind, id: expectString(record.id, `${label}.id`) };
}

function parseNullableEntityRef(raw: unknown, label: string): EntityRef | null {
  if (raw === undefined || raw === null) return null;
  return parseEntityRef(raw, label);
}

function parseNullableDmrTimeslot(value: unknown, label: string): 1 | 2 | null {
  if (value === undefined || value === null) return null;
  if (value === 1 || value === 2) return value;
  throw new NativeYamlImportError(`${label} must be 1, 2, or null`);
}

function parseSsbSideband(raw: unknown, index: number): SsbSideband {
  const value = expectString(raw, `modeProfiles[${index}].ssbSideband`);
  if (value !== 'usb' && value !== 'lsb') {
    throw new NativeYamlImportError(`modeProfiles[${index}].ssbSideband is invalid: ${value}`);
  }
  return value;
}

function parseAnalogModeProfile(
  record: Record<string, unknown>,
  index: number,
  mode: string,
): ChannelModeProfile {
  const profile = {
    mode,
    squelch: expectNullableNumber(record.squelch, `modeProfiles[${index}].squelch`),
    rxTone: expectOptionalString(
      record.rxTone,
      `modeProfiles[${index}].rxTone`,
      'none',
    ) as ChannelTone,
    txTone: expectOptionalString(
      record.txTone,
      `modeProfiles[${index}].txTone`,
      'none',
    ) as ChannelTone,
    bandwidthKHz: expectNullableNumber(record.bandwidthKHz, `modeProfiles[${index}].bandwidthKHz`),
    analogSquelchMode: parseAnalogSquelchModeOverride(
      record.analogSquelchMode,
      `modeProfiles[${index}].analogSquelchMode`,
    ),
    ...(record.ssbSideband !== undefined && record.ssbSideband !== null
      ? { ssbSideband: parseSsbSideband(record.ssbSideband, index) }
      : {}),
  };
  return normalizeModeProfile(profile as ChannelModeProfile);
}

/**
 * Own-ID fields of a DMR or NXDN profile. Schema 30 names a Digital ID; older files carry the typed
 * number, which is kept under its legacy key and turned into a Digital ID by the aggregate migration.
 */
function parseOwnIdFields(
  record: Record<string, unknown>,
  index: number,
  legacyKey: 'dmrId' | 'unitId',
  studioSchemaVersion: number,
): { ownDigitalIdId: string | null } & Partial<Record<'dmrId' | 'unitId', number | null>> {
  const label = `modeProfiles[${index}]`;
  const hasLegacy = record[legacyKey] !== undefined;
  if (studioSchemaVersion >= OWN_DIGITAL_IDS_MIN_SCHEMA && hasLegacy) {
    throw new NativeYamlImportError(
      `${label}.${legacyKey} is replaced by ownDigitalIdId in schema ${OWN_DIGITAL_IDS_MIN_SCHEMA}`,
    );
  }
  return {
    ownDigitalIdId: expectNullableString(record.ownDigitalIdId, `${label}.ownDigitalIdId`),
    ...(hasLegacy
      ? { [legacyKey]: expectNullableNumber(record[legacyKey], `${label}.${legacyKey}`) }
      : {}),
  };
}

function parseModeProfile(
  raw: unknown,
  index: number,
  studioSchemaVersion: number,
): ChannelModeProfile {
  const record = expectRecord(raw, `modeProfiles[${index}]`);
  const mode = expectString(record.mode, `modeProfiles[${index}].mode`);

  switch (mode) {
    case 'fm':
    case 'am':
    case 'ssb':
    case 'ssb-usb':
    case 'ssb-lsb':
      return parseAnalogModeProfile(record, index, mode);
    case 'dmr':
      return normalizeModeProfile({
        mode: 'dmr',
        dmrMode:
          record.dmrMode !== undefined && record.dmrMode !== null
            ? (expectString(
                record.dmrMode,
                `modeProfiles[${index}].dmrMode`,
              ) as ChannelModeProfileDMR['dmrMode'])
            : null,
        colourCode: expectNullableNumber(record.colourCode, `modeProfiles[${index}].colourCode`),
        timeslot: parseNullableDmrTimeslot(record.timeslot, `modeProfiles[${index}].timeslot`),
        ...parseOwnIdFields(record, index, 'dmrId', studioSchemaVersion),
        contactRef: parseNullableEntityRef(record.contactRef, `modeProfiles[${index}].contactRef`),
        rxGroupListId: expectNullableString(
          record.rxGroupListId,
          `modeProfiles[${index}].rxGroupListId`,
        ),
        sendTalkerAlias: parseSendTalkerAliasOverride(
          record.sendTalkerAlias,
          `modeProfiles[${index}].sendTalkerAlias`,
        ),
      });
    case 'dstar':
      return {
        mode: 'dstar',
        urCall: expectOptionalString(record.urCall, `modeProfiles[${index}].urCall`, 'CQCQCQ'),
        rpt1Call: expectOptionalString(record.rpt1Call, `modeProfiles[${index}].rpt1Call`),
        rpt2Call: expectOptionalString(record.rpt2Call, `modeProfiles[${index}].rpt2Call`),
      };
    case 'ysf':
      return {
        mode: 'ysf',
        dgId: expectNullableNumber(record.dgId, `modeProfiles[${index}].dgId`),
        ...(record.rxDgId == null
          ? {}
          : { rxDgId: expectNumber(record.rxDgId, `modeProfiles[${index}].rxDgId`) }),
        ...(record.voiceMode == null
          ? {}
          : {
              voiceMode: parseEnumField(record.voiceMode, `modeProfiles[${index}].voiceMode`, [
                'dn',
                'vw',
              ] as const),
            }),
        wiresDtmfId: expectOptionalString(record.wiresDtmfId, `modeProfiles[${index}].wiresDtmfId`),
      };
    case 'nxdn':
      // Files written before the call target could be a contact name it `talkGroupRef`.
      return {
        mode: 'nxdn',
        rxRan: expectNullableNumber(record.rxRan, `modeProfiles[${index}].rxRan`),
        txRan: expectNullableNumber(record.txRan, `modeProfiles[${index}].txRan`),
        ...parseOwnIdFields(record, index, 'unitId', studioSchemaVersion),
        contactRef:
          parseNullableEntityRef(record.contactRef, `modeProfiles[${index}].contactRef`) ??
          parseNullableEntityRef(record.talkGroupRef, `modeProfiles[${index}].talkGroupRef`),
        rxGroupListId: expectNullableString(
          record.rxGroupListId,
          `modeProfiles[${index}].rxGroupListId`,
        ),
        nxdnRate:
          record.nxdnRate === undefined || record.nxdnRate === null
            ? null
            : parseEnumField(record.nxdnRate, `modeProfiles[${index}].nxdnRate`, [
                'nxdn48',
                'nxdn96',
              ] as const),
      };
    case 'tetra':
      return {
        mode: 'tetra',
        mcc: expectNullableNumber(record.mcc, `modeProfiles[${index}].mcc`),
        mnc: expectNullableNumber(record.mnc, `modeProfiles[${index}].mnc`),
        gssi: expectNullableNumber(record.gssi, `modeProfiles[${index}].gssi`),
        colorCode: expectNullableNumber(record.colorCode, `modeProfiles[${index}].colorCode`),
        talkGroupRef: parseNullableEntityRef(
          record.talkGroupRef,
          `modeProfiles[${index}].talkGroupRef`,
        ),
      };
    case 'm17': {
      const label = `modeProfiles[${index}]`;
      const can = expectNullableNumber(record.can, `${label}.can`);
      if (can !== null && !isM17Can(can)) {
        throw new NativeYamlImportError(`${label}.can: ${M17_CAN_ERROR}`);
      }
      const destination = normalizeM17Destination(
        record.destination === undefined
          ? ''
          : expectString(record.destination, `${label}.destination`),
      );
      if (destination === null) {
        throw new NativeYamlImportError(`${label}.destination: ${M17_DESTINATION_ERROR}`);
      }
      return {
        mode,
        can,
        playEveryCan:
          record.playEveryCan == null
            ? null
            : expectBoolean(record.playEveryCan, `${label}.playEveryCan`),
        destination,
        // Written only when a contact is picked, so a project without one reads and writes as before.
        ...(record.destinationRef == null
          ? {}
          : { destinationRef: parseEntityRef(record.destinationRef, `${label}.destinationRef`) }),
      };
    }
    case 'dpmr':
      return normalizeModeProfile({
        mode,
        addressing:
          record.addressing == null
            ? null
            : parseEnumField(record.addressing, `modeProfiles[${index}].addressing`, [
                'initial',
                'configured',
              ] as const),
        channelCode: expectNullableNumber(record.channelCode, `modeProfiles[${index}].channelCode`),
        commonId: expectNullableNumber(record.commonId, `modeProfiles[${index}].commonId`),
        calledId: expectNullableString(record.calledId, `modeProfiles[${index}].calledId`),
        ownId: expectNullableString(record.ownId, `modeProfiles[${index}].ownId`),
        squelchMode:
          record.squelchMode == null
            ? null
            : parseEnumField(record.squelchMode, `modeProfiles[${index}].squelchMode`, [
                'address',
                'all',
              ] as const),
      });
    case 'p25':
      return normalizeModeProfile({
        mode,
        rxNac: expectNullableNumber(record.rxNac, `modeProfiles[${index}].rxNac`),
        txNac: expectNullableNumber(record.txNac, `modeProfiles[${index}].txNac`),
        squelchMode:
          record.squelchMode == null
            ? null
            : parseEnumField(record.squelchMode, `modeProfiles[${index}].squelchMode`, [
                'all',
                'selective',
              ] as const),
        operatingMode:
          record.operatingMode == null
            ? null
            : parseEnumField(record.operatingMode, `modeProfiles[${index}].operatingMode`, [
                'direct',
                'repeater',
              ] as const),
        ownDigitalIdId: expectNullableString(
          record.ownDigitalIdId,
          `modeProfiles[${index}].ownDigitalIdId`,
        ),
        contactRef: parseNullableEntityRef(record.contactRef, `modeProfiles[${index}].contactRef`),
        rxGroupListId: expectNullableString(
          record.rxGroupListId,
          `modeProfiles[${index}].rxGroupListId`,
        ),
      });
    default:
      throw new NativeYamlImportError(`modeProfiles[${index}].mode is invalid: ${mode}`);
  }
}

const SCAN_INCLUSION_VALUES = ['default', 'skip', 'alwaysScan'] as const;

function parseScanInclusion(record: Record<string, unknown>, label: string): ScanInclusion {
  if (record.scanInclusion !== undefined && record.scanInclusion !== null) {
    const value = expectString(record.scanInclusion, `${label}.scanInclusion`);
    if (!(SCAN_INCLUSION_VALUES as readonly string[]).includes(value)) {
      throw new NativeYamlImportError(`${label}.scanInclusion is invalid: ${value}`);
    }
    return value as ScanInclusion;
  }
  if (record.scanSkip !== undefined && record.scanSkip !== null) {
    return scanInclusionFromLegacyBoolean(expectBoolean(record.scanSkip, `${label}.scanSkip`));
  }
  return 'default';
}

function parseEnumField<T extends string>(raw: unknown, label: string, allowed: readonly T[]): T {
  const value = expectString(raw, label);
  if (!(allowed as readonly string[]).includes(value)) {
    throw new NativeYamlImportError(`${label} is invalid: ${value}`);
  }
  return value as T;
}

function parseForbidTransmitField(raw: unknown, label: string): ForbidTransmitOverride {
  if (raw === undefined || raw === null) return 'default';
  if (typeof raw === 'boolean') return forbidTransmitFromLegacyBoolean(raw);
  return parseEnumField(raw, label, ['default', 'allow', 'forbid'] as const);
}

function parseTxPermitOverride(raw: unknown, label: string): TxPermitOverride {
  if (raw === undefined || raw === null) return 'default';
  return parseEnumField(raw, label, ['default', 'permitAlways', 'busyLock'] as const);
}

function parseSendTalkerAliasOverride(raw: unknown, label: string): SendTalkerAliasOverride {
  if (raw === undefined || raw === null) return 'default';
  return parseEnumField(raw, label, ['default', 'on', 'off'] as const);
}

function parseAnalogSquelchModeOverride(raw: unknown, label: string): AnalogSquelchModeOverride {
  if (raw === undefined || raw === null) return 'default';
  return parseEnumField(raw, label, ['default', 'carrier', 'tone'] as const);
}

function parseChannelBehaviourDefaults(raw: unknown, label: string): ChannelBehaviourDefaults {
  const record = expectRecord(raw, label);
  return normalizeChannelBehaviourDefaults({
    ...(record.forbidTransmit === undefined || record.forbidTransmit === null
      ? {}
      : {
          forbidTransmit: expectBoolean(record.forbidTransmit, `${label}.forbidTransmit`),
        }),
    ...(record.txPermit === undefined || record.txPermit === null
      ? {}
      : {
          txPermit: parseEnumField(record.txPermit, `${label}.txPermit`, [
            'permitAlways',
            'busyLock',
          ] as const),
        }),
    ...(record.sendTalkerAlias === undefined || record.sendTalkerAlias === null
      ? {}
      : {
          sendTalkerAlias: parseEnumField(record.sendTalkerAlias, `${label}.sendTalkerAlias`, [
            'on',
            'off',
          ] as const),
        }),
    ...(record.analogSquelchMode === undefined || record.analogSquelchMode === null
      ? {}
      : {
          analogSquelchMode: parseEnumField(
            record.analogSquelchMode,
            `${label}.analogSquelchMode`,
            ['carrier', 'tone'] as const,
          ),
        }),
  });
}

function parseZoneBehaviourDefaults(raw: unknown, label: string): ZoneBehaviourDefaults {
  const record = expectRecord(raw, label);
  return normalizeZoneBehaviourDefaults({
    ...(record.includeInZoneDerivedScanList === undefined ||
    record.includeInZoneDerivedScanList === null
      ? {}
      : {
          includeInZoneDerivedScanList: expectBoolean(
            record.includeInZoneDerivedScanList,
            `${label}.includeInZoneDerivedScanList`,
          ),
        }),
  });
}

const APRS_REPORT_TYPES = ['off', 'digital'] as const;
const APRS_PTT_MODES = ['off', 'on'] as const;
const APRS_SLOT_CALL_TYPES = ['private', 'group'] as const;
const APRS_POSITION_SOURCES = ['fixed', 'gps', 'beidou', 'galileo', 'allGnss'] as const;

function parseAprsReportType(raw: unknown, label: string): AprsReportType {
  const value = expectString(raw, label);
  if (!(APRS_REPORT_TYPES as readonly string[]).includes(value)) {
    throw new NativeYamlImportError(`${label} is invalid: ${value}`);
  }
  return value as AprsReportType;
}

function parseAprsPttMode(raw: unknown, label: string): AprsPttMode {
  const value = expectString(raw, label);
  if (!(APRS_PTT_MODES as readonly string[]).includes(value)) {
    throw new NativeYamlImportError(`${label} is invalid: ${value}`);
  }
  return value as AprsPttMode;
}

function parseAprsSlotCallType(raw: unknown, label: string): AprsSlotCallType {
  const value = expectString(raw, label);
  if (!(APRS_SLOT_CALL_TYPES as readonly string[]).includes(value)) {
    throw new NativeYamlImportError(`${label} is invalid: ${value}`);
  }
  return value as AprsSlotCallType;
}

function parseAprsPositionSource(raw: unknown, label: string): AprsPositionSource {
  const value = expectString(raw, label);
  if (!(APRS_POSITION_SOURCES as readonly string[]).includes(value)) {
    throw new NativeYamlImportError(`${label} is invalid: ${value}`);
  }
  return value as AprsPositionSource;
}

function parseNullableChannelEntityRef(raw: unknown, label: string): EntityRef | null {
  if (raw === undefined || raw === null) return null;
  const ref = parseEntityRef(raw, label);
  if (ref.kind !== 'channel') {
    throw new NativeYamlImportError(`${label}.kind must be channel for APRS refs`);
  }
  return ref;
}

function parseChannelAprsBinding(
  raw: unknown,
  label: string,
  studioSchemaVersion: number,
): ChannelAprsBinding | undefined {
  if (raw === undefined || raw === null) return undefined;
  const record = expectRecord(raw, label);
  const binding = {
    receiveEnabled: expectBoolean(record.receiveEnabled, `${label}.receiveEnabled`),
    reportType: parseAprsReportType(record.reportType, `${label}.reportType`),
    digitalPttMode: parseAprsPttMode(record.digitalPttMode, `${label}.digitalPttMode`),
    reportSlotIndex:
      record.reportSlotIndex !== undefined && record.reportSlotIndex !== null
        ? expectNullableNumber(record.reportSlotIndex, `${label}.reportSlotIndex`)
        : null,
    ...(studioSchemaVersion < LEGACY_APRS_ZONE_FIELDS_BELOW_SCHEMA &&
    record.reportChannelRef !== undefined
      ? {
          reportChannelRef: parseNullableChannelEntityRef(
            record.reportChannelRef,
            `${label}.reportChannelRef`,
          ),
        }
      : {}),
  };
  if (studioSchemaVersion < LEGACY_APRS_ZONE_FIELDS_BELOW_SCHEMA) {
    return binding as ChannelAprsBinding;
  }
  return normalizeOptionalChannelAprs(binding as ChannelAprsBinding);
}

function parseAprsChannelSlot(raw: unknown, index: number, labelPrefix: string): AprsChannelSlot {
  const label = `${labelPrefix}.channelSlots[${index}]`;
  const record = expectRecord(raw, label);
  const timeslotRaw = record.timeslot;
  let timeslot: DMRTimeSlot | null = null;
  if (timeslotRaw !== undefined && timeslotRaw !== null) {
    const slot = expectNumber(timeslotRaw, `${label}.timeslot`);
    if (slot !== 1 && slot !== 2) {
      throw new NativeYamlImportError(`${label}.timeslot must be 1 or 2`);
    }
    timeslot = slot as DMRTimeSlot;
  }
  return {
    channelRef: parseNullableChannelEntityRef(record.channelRef, `${label}.channelRef`),
    timeslot,
    targetDmrId: expectNullableNumber(record.targetDmrId, `${label}.targetDmrId`),
    callType: parseAprsSlotCallType(record.callType, `${label}.callType`),
  };
}

function parseAprsConfiguration(raw: unknown, label: string): AprsConfiguration {
  const record = expectRecord(raw, label);
  const fixedLocationRaw = record.fixedLocation;
  let fixedLocation: AprsConfiguration['fixedLocation'] = null;
  if (fixedLocationRaw !== undefined && fixedLocationRaw !== null) {
    const loc = expectRecord(fixedLocationRaw, `${label}.fixedLocation`);
    fixedLocation = {
      lat: expectNumber(loc.lat, `${label}.fixedLocation.lat`),
      lon: expectNumber(loc.lon, `${label}.fixedLocation.lon`),
    };
  }
  return normalizeAprsConfiguration({
    ...parsePersistableRow(record, label),
    name: expectString(record.name, `${label}.name`),
    comment: expectString(record.comment, `${label}.comment`),
    manualTxIntervalSec: expectNullableNumber(
      record.manualTxIntervalSec,
      `${label}.manualTxIntervalSec`,
    ),
    autoTxIntervalSec: expectNullableNumber(record.autoTxIntervalSec, `${label}.autoTxIntervalSec`),
    positionSource: parseAprsPositionSource(record.positionSource, `${label}.positionSource`),
    fixedLocation,
    channelSlots: expectArray(record.channelSlots, `${label}.channelSlots`).map((slot, slotIndex) =>
      parseAprsChannelSlot(slot, slotIndex, label),
    ),
  });
}

function parseChannel(raw: unknown, index: number, studioSchemaVersion: number): Channel {
  const record = expectRecord(raw, `library.channels[${index}]`);
  const locationRaw = record.location;
  let location: Channel['location'] = null;
  if (locationRaw !== undefined && locationRaw !== null) {
    const loc = expectRecord(locationRaw, `library.channels[${index}].location`);
    location = {
      lat: expectNumber(loc.lat, `library.channels[${index}].location.lat`),
      lon: expectNumber(loc.lon, `library.channels[${index}].location.lon`),
    };
  }

  const aprsBinding =
    record.aprs !== undefined && record.aprs !== null
      ? parseChannelAprsBinding(record.aprs, `library.channels[${index}].aprs`, studioSchemaVersion)
      : undefined;

  const powerLabel = `library.channels[${index}].power`;
  const power = expectNullableNumber(record.power, powerLabel);
  if (!isValidChannelPower(power)) {
    throw new NativeYamlImportError(
      `${powerLabel} must be null, a number from 0 to 100 inclusive, or ${CHANNEL_POWER_ABOVE_HIGH} (Above High)`,
    );
  }

  return {
    ...parsePersistableRow(record, `library.channels[${index}]`),
    name: expectString(record.name, `library.channels[${index}].name`),
    callsign: expectString(record.callsign, `library.channels[${index}].callsign`),
    rxFrequency: expectNullableNumber(record.rxFrequency, `library.channels[${index}].rxFrequency`),
    txFrequency: expectNullableNumber(record.txFrequency, `library.channels[${index}].txFrequency`),
    location,
    useLocation: expectBoolean(record.useLocation, `library.channels[${index}].useLocation`),
    maidenheadLocator: expectNullableString(
      record.maidenheadLocator,
      `library.channels[${index}].maidenheadLocator`,
    ),
    power,
    scanInclusion: parseScanInclusion(record, `library.channels[${index}]`),
    forbidTransmit: parseForbidTransmitField(
      record.forbidTransmit,
      `library.channels[${index}].forbidTransmit`,
    ),
    txPermit: parseTxPermitOverride(record.txPermit, `library.channels[${index}].txPermit`),
    comment: expectString(record.comment, `library.channels[${index}].comment`),
    ...(record.scanListId !== undefined && record.scanListId !== null
      ? {
          scanListId: expectNullableString(
            record.scanListId,
            `library.channels[${index}].scanListId`,
          ),
        }
      : {}),
    ...(record.abbreviation !== undefined && record.abbreviation !== null
      ? {
          abbreviation: expectString(
            record.abbreviation,
            `library.channels[${index}].abbreviation`,
          ),
        }
      : {}),
    ...(record.hideFromInternalMap !== undefined && record.hideFromInternalMap !== null
      ? {
          hideFromInternalMap: expectBoolean(
            record.hideFromInternalMap,
            `library.channels[${index}].hideFromInternalMap`,
          ),
        }
      : {}),
    ...(record.primaryMode !== undefined && record.primaryMode !== null
      ? {
          primaryMode: expectString(
            record.primaryMode,
            `library.channels[${index}].primaryMode`,
          ) as Channel['primaryMode'],
        }
      : { primaryMode: null }),
    modeProfiles: expectArray(record.modeProfiles, `library.channels[${index}].modeProfiles`).map(
      (profile, profileIndex) => parseModeProfile(profile, profileIndex, studioSchemaVersion),
    ),
    ...(aprsBinding !== undefined ? { aprs: aprsBinding } : {}),
    // Legacy channel-level behavioural fields — migrated onto mode profiles by normalizeChannel
    // after APRS singleton migration (do not normalize here or reportChannelRef is lost).
    ...(record.sendTalkerAlias !== undefined && record.sendTalkerAlias !== null
      ? {
          sendTalkerAlias: parseSendTalkerAliasOverride(
            record.sendTalkerAlias,
            `library.channels[${index}].sendTalkerAlias`,
          ),
        }
      : {}),
    ...(record.analogSquelchMode !== undefined && record.analogSquelchMode !== null
      ? {
          analogSquelchMode: parseAnalogSquelchModeOverride(
            record.analogSquelchMode,
            `library.channels[${index}].analogSquelchMode`,
          ),
        }
      : {}),
  } as Channel;
}

function parseZone(raw: unknown, index: number, studioSchemaVersion: number): Zone {
  const record = expectRecord(raw, `library.zones[${index}]`);
  const zone: Zone = {
    ...parsePersistableRow(record, `library.zones[${index}]`),
    name: expectString(record.name, `library.zones[${index}].name`),
    members: expectArray(record.members, `library.zones[${index}].members`).map((member) =>
      normalizeZoneMemberEntry(member),
    ),
    comment: expectString(record.comment, `library.zones[${index}].comment`),
    ...(record.omitFromExport !== undefined && record.omitFromExport !== null
      ? {
          omitFromExport: expectBoolean(
            record.omitFromExport,
            `library.zones[${index}].omitFromExport`,
          ),
        }
      : {}),
    ...(record.order !== undefined && record.order !== null
      ? {
          order: (() => {
            const order = expectNumber(record.order, `library.zones[${index}].order`);
            if (!Number.isFinite(order) || order < 1) {
              throw new NativeYamlImportError(
                `library.zones[${index}].order must be a finite number >= 1`,
              );
            }
            return Math.trunc(order);
          })(),
        }
      : {}),
  };

  if (studioSchemaVersion >= LEGACY_APRS_ZONE_FIELDS_BELOW_SCHEMA) {
    return zone;
  }

  return {
    ...zone,
    ...(record.exportScratchChannel !== undefined && record.exportScratchChannel !== null
      ? {
          exportScratchChannel: expectBoolean(
            record.exportScratchChannel,
            `library.zones[${index}].exportScratchChannel`,
          ),
        }
      : {}),
    ...(record.exportScanList !== undefined && record.exportScanList !== null
      ? {
          exportScanList: expectBoolean(
            record.exportScanList,
            `library.zones[${index}].exportScanList`,
          ),
        }
      : {}),
    ...(record.scanCarrierFrequencyHz !== undefined
      ? {
          scanCarrierFrequencyHz: expectNullableNumber(
            record.scanCarrierFrequencyHz,
            `library.zones[${index}].scanCarrierFrequencyHz`,
          ),
        }
      : {}),
  } as Zone;
}

function parseTalkGroup(raw: unknown, index: number): TalkGroup {
  const record = expectRecord(raw, `library.talkGroups[${index}]`);
  return {
    ...parsePersistableRow(record, `library.talkGroups[${index}]`),
    mode: expectString(record.mode, `library.talkGroups[${index}].mode`) as TalkGroup['mode'],
    name: expectString(record.name, `library.talkGroups[${index}].name`),
    digitalId: expectNumber(record.digitalId, `library.talkGroups[${index}].digitalId`),
    comment: expectString(record.comment, `library.talkGroups[${index}].comment`),
    ...(record.abbreviation !== undefined && record.abbreviation !== null
      ? {
          abbreviation: expectString(
            record.abbreviation,
            `library.talkGroups[${index}].abbreviation`,
          ),
        }
      : {}),
  };
}

function parseOwnDigitalId(raw: unknown, index: number): OwnDigitalId {
  const label = `library.ownDigitalIds[${index}]`;
  const record = expectRecord(raw, label);
  const protocol = parseEnumField(record.protocol, `${label}.protocol`, OWN_DIGITAL_ID_PROTOCOLS);
  const base = {
    ...parsePersistableRow(record, label),
    name: expectOptionalString(record.name, `${label}.name`),
    isDefault: expectBoolean(record.isDefault, `${label}.isDefault`),
  };
  if (isCallsignOwnIdProtocol(protocol)) {
    const callsign = normalizeOwnCallsign(
      protocol,
      expectString(record.callsign, `${label}.callsign`),
    );
    if (callsign === null) {
      throw new NativeYamlImportError(`${label}.callsign: ${OWN_CALLSIGN_ERROR[protocol]}`);
    }
    return { ...base, protocol, callsign };
  }
  return { ...base, protocol, number: expectNumber(record.number, `${label}.number`) };
}

/**
 * Schema 32: a contact has `modes` (one or more) and an ID field per numeric mode. A file from
 * an older Studio has one `mode` with its ID in `digitalId`; it becomes a contact with that one
 * mode and the ID in the mode's own field (`migrateLegacyDigitalContact`).
 */
function parseDigitalContact(raw: unknown, index: number): DigitalContact {
  const label = `library.digitalContacts[${index}]`;
  const record = expectRecord(raw, label);
  const row = {
    ...parsePersistableRow(record, label),
    name: expectString(record.name, `${label}.name`),
    digitalId: expectNumber(record.digitalId, `${label}.digitalId`),
    callsign: expectOptionalString(record.callsign, `${label}.callsign`),
    city: expectOptionalString(record.city, `${label}.city`),
    state: expectOptionalString(record.state, `${label}.state`),
    country: expectOptionalString(record.country, `${label}.country`),
    remarks: expectOptionalString(record.remarks, `${label}.remarks`),
    comment: expectString(record.comment, `${label}.comment`),
  };
  if (record.modes === undefined || record.modes === null) {
    return migrateLegacyDigitalContact({
      ...row,
      mode: parseEnumField(record.mode, `${label}.mode`, DIGITAL_CONTACT_MODE_ORDER),
    });
  }
  if (!Array.isArray(record.modes) || record.modes.length === 0) {
    throw new NativeYamlImportError(`${label}.modes must list at least one mode`);
  }
  const modes = normalizeContactModes(
    record.modes.map((mode, modeIndex) =>
      parseEnumField(mode, `${label}.modes[${modeIndex}]`, DIGITAL_CONTACT_MODE_ORDER),
    ),
  );
  const p25Id = expectNullableNumber(record.p25Id, `${label}.p25Id`);
  const nxdnId = expectNullableNumber(record.nxdnId, `${label}.nxdnId`);
  return {
    ...row,
    modes,
    ...(p25Id != null ? { p25Id } : {}),
    ...(nxdnId != null ? { nxdnId } : {}),
  };
}

function parseAnalogContact(raw: unknown, index: number): AnalogContact {
  const record = expectRecord(raw, `library.analogContacts[${index}]`);
  return {
    ...parsePersistableRow(record, `library.analogContacts[${index}]`),
    name: expectString(record.name, `library.analogContacts[${index}].name`),
    code: expectString(record.code, `library.analogContacts[${index}].code`),
    comment: expectString(record.comment, `library.analogContacts[${index}].comment`),
  };
}

function parseRxGroupListMember(raw: unknown, index: number, listIndex: number): RxGroupListMember {
  const record = expectRecord(raw, `library.rxGroupLists[${listIndex}].members[${index}]`);
  const slot = record.timeSlotOverride;
  let timeSlotOverride: RxGroupListMember['timeSlotOverride'];
  if (slot === undefined) {
    timeSlotOverride = undefined;
  } else if (slot === null) {
    timeSlotOverride = null;
  } else if (slot === 1 || slot === 2) {
    timeSlotOverride = slot;
  } else {
    throw new NativeYamlImportError(
      `library.rxGroupLists[${listIndex}].members[${index}].timeSlotOverride must be 1, 2, or null`,
    );
  }

  return {
    ref: parseEntityRef(record.ref, `library.rxGroupLists[${listIndex}].members[${index}].ref`),
    ...(timeSlotOverride !== undefined ? { timeSlotOverride } : {}),
  };
}

function parseRxGroupList(raw: unknown, index: number): RxGroupList {
  const record = expectRecord(raw, `library.rxGroupLists[${index}]`);
  return {
    ...parsePersistableRow(record, `library.rxGroupLists[${index}]`),
    name: expectString(record.name, `library.rxGroupLists[${index}].name`),
    members: expectArray(record.members, `library.rxGroupLists[${index}].members`).map(
      (member, memberIndex) => parseRxGroupListMember(member, memberIndex, index),
    ),
  };
}

function parseScanList(raw: unknown, index: number): ScanList {
  const record = expectRecord(raw, `library.scanLists[${index}]`);
  return {
    ...parsePersistableRow(record, `library.scanLists[${index}]`),
    name: expectString(record.name, `library.scanLists[${index}].name`),
    memberChannelIds: expectArray(
      record.memberChannelIds,
      `library.scanLists[${index}].memberChannelIds`,
    ).map((channelId, channelIndex) =>
      expectString(channelId, `library.scanLists[${index}].memberChannelIds[${channelIndex}]`),
    ),
  };
}

function parseSatelliteSource(raw: unknown, label: string): SatelliteSource {
  const value = expectString(raw, label);
  if (value !== 'celestrak' && value !== 'amsat') {
    throw new NativeYamlImportError(`${label} is invalid: ${value}`);
  }
  return value;
}

function parseSatelliteTransmitterSource(raw: unknown, label: string): SatelliteTransmitterSource {
  const value = expectString(raw, label);
  if (value !== 'manual' && value !== 'satnogs') {
    throw new NativeYamlImportError(`${label} is invalid: ${value}`);
  }
  return value;
}

function parseSatelliteTransmitter(raw: unknown, label: string): SatelliteTransmitter {
  const record = expectRecord(raw, label);
  return {
    id: expectString(record.id, `${label}.id`),
    label: expectString(record.label, `${label}.label`),
    mode: expectNullableString(record.mode, `${label}.mode`),
    uplinkHz: expectNullableNumber(record.uplinkHz, `${label}.uplinkHz`),
    downlinkHz: expectNullableNumber(record.downlinkHz, `${label}.downlinkHz`),
    uplinkToneHz: expectNullableNumber(record.uplinkToneHz, `${label}.uplinkToneHz`),
    downlinkToneHz: expectNullableNumber(record.downlinkToneHz, `${label}.downlinkToneHz`),
    source: parseSatelliteTransmitterSource(record.source, `${label}.source`),
    satnogsUuid: expectNullableString(record.satnogsUuid, `${label}.satnogsUuid`),
    satnogsAlive: expectNullableBoolean(record.satnogsAlive, `${label}.satnogsAlive`),
    satnogsStatus: expectNullableString(record.satnogsStatus, `${label}.satnogsStatus`),
    satnogsSyncedAt: expectNullableString(record.satnogsSyncedAt, `${label}.satnogsSyncedAt`),
    dismissed: expectBoolean(record.dismissed, `${label}.dismissed`),
    // No existing saved document has `includeInWrite` in it yet (the field didn't exist when
    // they were written) — default to `true` when absent rather than requiring the key.
    includeInWrite:
      record.includeInWrite === undefined
        ? true
        : expectBoolean(record.includeInWrite, `${label}.includeInWrite`),
  };
}

/**
 * Prior to schema v26, `Satellite` carried bare `uplinkHz`/`downlinkHz`/`uplinkToneHz`/
 * `downlinkToneHz` scalars instead of a `transmitters` array. Synthesize a single manual
 * transmitter from those legacy fields (or an empty array when all four were unset) so
 * pre-migration projects keep importing. Synthesis itself lives in
 * `@core/domain/satellite/legacySatelliteTransmitters.ts`, shared with the IndexedDB row
 * reader (`src/integrations/persistence/satelliteRow.ts`) — a satellite already persisted to a
 * browser's local project never passes through this file-import parser.
 */
function parseLegacySatelliteTransmitters(
  record: Record<string, unknown>,
  label: string,
): SatelliteTransmitter[] {
  return synthesizeLegacySatelliteTransmitters({
    uplinkHz: expectNullableNumber(record.uplinkHz, `${label}.uplinkHz`),
    downlinkHz: expectNullableNumber(record.downlinkHz, `${label}.downlinkHz`),
    uplinkToneHz: expectNullableNumber(record.uplinkToneHz, `${label}.uplinkToneHz`),
    downlinkToneHz: expectNullableNumber(record.downlinkToneHz, `${label}.downlinkToneHz`),
  });
}

function parseSatellite(raw: unknown, index: number, studioSchemaVersion: number): Satellite {
  const label = `library.satellites[${index}]`;
  const record = expectRecord(raw, label);
  return {
    ...parsePersistableRow(record, label),
    name: expectString(record.name, `${label}.name`),
    noradId: expectNumber(record.noradId, `${label}.noradId`),
    ...(record.tracked === undefined
      ? {}
      : { tracked: expectBoolean(record.tracked, `${label}.tracked`) }),
    enabled: expectBoolean(record.enabled, `${label}.enabled`),
    source: parseSatelliteSource(record.source, `${label}.source`),
    tleLine1: expectString(record.tleLine1, `${label}.tleLine1`),
    tleLine2: expectString(record.tleLine2, `${label}.tleLine2`),
    epoch: expectString(record.epoch, `${label}.epoch`),
    classification: expectString(record.classification, `${label}.classification`),
    inclinationDeg: expectNumber(record.inclinationDeg, `${label}.inclinationDeg`),
    raanDeg: expectNumber(record.raanDeg, `${label}.raanDeg`),
    eccentricity: expectNumber(record.eccentricity, `${label}.eccentricity`),
    argPerigeeDeg: expectNumber(record.argPerigeeDeg, `${label}.argPerigeeDeg`),
    meanAnomalyDeg: expectNumber(record.meanAnomalyDeg, `${label}.meanAnomalyDeg`),
    meanMotionRevPerDay: expectNumber(record.meanMotionRevPerDay, `${label}.meanMotionRevPerDay`),
    bstar: expectNumber(record.bstar, `${label}.bstar`),
    elementSetNumber: expectNumber(record.elementSetNumber, `${label}.elementSetNumber`),
    revolutionNumber: expectNumber(record.revolutionNumber, `${label}.revolutionNumber`),
    transmitters:
      studioSchemaVersion < SATELLITE_TRANSMITTERS_MIN_SCHEMA
        ? parseLegacySatelliteTransmitters(record, label)
        : expectArray(record.transmitters, `${label}.transmitters`).map((row, transmitterIndex) =>
            parseSatelliteTransmitter(row, `${label}.transmitters[${transmitterIndex}]`),
          ),
  };
}

function parseObserverPositionSource(raw: unknown, label: string): ObserverPositionSource {
  const value = expectString(raw, label);
  if (value !== 'geolocation' && value !== 'maidenhead' && value !== 'address' && value !== 'map') {
    throw new NativeYamlImportError(`${label} is invalid: ${value}`);
  }
  return value;
}

function parseTrackingSettings(raw: unknown, label: string): TrackingSettings {
  const record = expectRecord(raw, label);
  const locationRaw = record.location;
  let location: TrackingSettings['location'] = null;
  if (locationRaw !== undefined && locationRaw !== null) {
    const loc = expectRecord(locationRaw, `${label}.location`);
    location = {
      lat: expectNumber(loc.lat, `${label}.location.lat`),
      lon: expectNumber(loc.lon, `${label}.location.lon`),
    };
  }
  return {
    ...parsePersistableRow(record, label),
    positionSource: parseObserverPositionSource(record.positionSource, `${label}.positionSource`),
    location,
    maidenheadLocator: expectNullableString(record.maidenheadLocator, `${label}.maidenheadLocator`),
  };
}

function parseLibrary(raw: unknown, studioSchemaVersion: number): Library {
  const record = expectRecord(raw, 'library');
  const channels = expectArray(record.channels, 'library.channels').map((row, index) =>
    parseChannel(row, index, studioSchemaVersion),
  );
  const zones = expectArray(record.zones, 'library.zones').map((row, index) =>
    parseZone(row, index, studioSchemaVersion),
  );
  const talkGroups = expectArray(record.talkGroups, 'library.talkGroups').map((row, index) =>
    parseTalkGroup(row, index),
  );
  const digitalContacts = expectArray(record.digitalContacts, 'library.digitalContacts').map(
    (row, index) => parseDigitalContact(row, index),
  );
  const analogContacts = expectArray(record.analogContacts, 'library.analogContacts').map(
    (row, index) => parseAnalogContact(row, index),
  );
  const rxGroupLists = expectArray(record.rxGroupLists, 'library.rxGroupLists').map((row, index) =>
    parseRxGroupList(row, index),
  );
  const scanLists =
    record.scanLists === undefined || record.scanLists === null
      ? []
      : expectArray(record.scanLists, 'library.scanLists').map((row, index) =>
          parseScanList(row, index),
        );
  const ownDigitalIds =
    record.ownDigitalIds === undefined || record.ownDigitalIds === null
      ? []
      : expectArray(record.ownDigitalIds, 'library.ownDigitalIds').map((row, index) =>
          parseOwnDigitalId(row, index),
        );
  const satellites =
    record.satellites === undefined || record.satellites === null
      ? []
      : expectArray(record.satellites, 'library.satellites').map((row, index) =>
          parseSatellite(row, index, studioSchemaVersion),
        );
  // Singleton `aprsConfiguration` landed in schema v17. Compare against that floor — not
  // `STUDIO_SCHEMA_VERSION` — so v17 YAML keeps its slots after later schema bumps (v18+).
  const APRS_SINGLETON_MIN_SCHEMA = 17;
  const aprsConfiguration =
    studioSchemaVersion >= APRS_SINGLETON_MIN_SCHEMA
      ? record.aprsConfiguration === undefined || record.aprsConfiguration === null
        ? null
        : normalizeAprsConfigurationOrNull(
            parseAprsConfiguration(record.aprsConfiguration, 'library.aprsConfiguration'),
          )
      : null;
  const legacyAprsConfigurations =
    studioSchemaVersion < APRS_SINGLETON_MIN_SCHEMA &&
    record.aprsConfigurations !== undefined &&
    record.aprsConfigurations !== null
      ? expectArray(record.aprsConfigurations, 'library.aprsConfigurations').map((row, index) =>
          parseAprsConfiguration(row, `library.aprsConfigurations[${index}]`),
        )
      : [];

  const parsedLibrary = {
    channels,
    zones,
    talkGroups,
    digitalContacts,
    analogContacts,
    rxGroupLists,
    scanLists,
    ownDigitalIds,
    satellites,
    aprsConfiguration,
    aprsConfigurations: legacyAprsConfigurations,
  };

  const migratedLibrary = migrateAprsSingletonLibrary({
    ...parsedLibrary,
    channelDefaults: normalizeChannelBehaviourDefaults(),
    zoneDefaults: normalizeZoneBehaviourDefaults(),
  });
  const channelDefaults =
    record.channelDefaults === undefined || record.channelDefaults === null
      ? normalizeChannelBehaviourDefaults()
      : parseChannelBehaviourDefaults(record.channelDefaults, 'library.channelDefaults');
  const zoneDefaults =
    record.zoneDefaults === undefined || record.zoneDefaults === null
      ? normalizeZoneBehaviourDefaults()
      : parseZoneBehaviourDefaults(record.zoneDefaults, 'library.zoneDefaults');
  return {
    ...migratedLibrary,
    channelDefaults,
    zoneDefaults,
    channels: migratedLibrary.channels.map(normalizeChannel),
  };
}

function parseOverrideField(
  record: Record<string, unknown>,
  key: string,
  label: string,
): BuildEntityOverride[] {
  if (record[key] !== undefined && record[key] !== null) {
    return parseOverrideArray(record[key], `${label}.${key}`);
  }
  return [];
}

function parseCpsWireHydration(raw: unknown, label: string): CpsWireHydration {
  const record = expectRecord(raw, label);
  const formatId = expectString(record.formatId, `${label}.formatId`);
  const capturedAt = expectString(record.capturedAt, `${label}.capturedAt`);
  const sourceFileName =
    record.sourceFileName !== undefined && record.sourceFileName !== null
      ? expectString(record.sourceFileName, `${label}.sourceFileName`)
      : undefined;

  if (formatId === 'neonplug') {
    const retainRaw = expectRecord(record.retain, `${label}.retain`);
    try {
      const data = parseNeonplugCodeplugJson({
        version: '1.0.0',
        exportDate: capturedAt,
        channels: [],
        zones: [],
        scanLists: [],
        contacts: [],
        rxGroups: [],
        ...retainRaw,
      });
      return extractNeonplugDonorRetain(data, { sourceFileName, capturedAt });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new NativeYamlImportError(`${label}.retain is invalid: ${message}`);
    }
  }

  // Unknown format families: keep opaque retain for forward compatibility.
  return {
    formatId,
    capturedAt,
    ...(sourceFileName !== undefined ? { sourceFileName } : {}),
    retain: record.retain ?? null,
  };
}

function parseExportSettings(raw: unknown, label: string): BuildExportSettings | undefined {
  if (raw === undefined || raw === null) return undefined;
  const record = expectRecord(raw, label);
  const settings: BuildExportSettings = {};
  if (record.defaultScanInclusion !== undefined && record.defaultScanInclusion !== null) {
    const value = expectString(record.defaultScanInclusion, `${label}.defaultScanInclusion`);
    if (value !== 'skip' && value !== 'scan') {
      throw new NativeYamlImportError(`${label}.defaultScanInclusion is invalid: ${value}`);
    }
    settings.defaultScanInclusion = value;
  }
  if (record.shortenNames !== undefined && record.shortenNames !== null) {
    settings.shortenNames = expectBoolean(record.shortenNames, `${label}.shortenNames`);
  }
  if (record.maxNameLength !== undefined) {
    settings.maxNameLength = expectNullableNumber(record.maxNameLength, `${label}.maxNameLength`);
  }
  if (record.nameModeOverride !== undefined && record.nameModeOverride !== null) {
    settings.nameModeOverride = expectString(
      record.nameModeOverride,
      `${label}.nameModeOverride`,
    ) as BuildExportSettings['nameModeOverride'];
  }
  if (record.useChannelAbbreviation !== undefined && record.useChannelAbbreviation !== null) {
    settings.useChannelAbbreviation = expectBoolean(
      record.useChannelAbbreviation,
      `${label}.useChannelAbbreviation`,
    );
  }
  if (record.useTalkGroupAbbreviation !== undefined && record.useTalkGroupAbbreviation !== null) {
    settings.useTalkGroupAbbreviation = expectBoolean(
      record.useTalkGroupAbbreviation,
      `${label}.useTalkGroupAbbreviation`,
    );
  }
  if (
    record.exportZoneDerivedScanLists !== undefined &&
    record.exportZoneDerivedScanLists !== null
  ) {
    settings.exportZoneDerivedScanLists = expectBoolean(
      record.exportZoneDerivedScanLists,
      `${label}.exportZoneDerivedScanLists`,
    );
  }
  if (
    record.multiTalkGroupExportNameMode !== undefined &&
    record.multiTalkGroupExportNameMode !== null
  ) {
    settings.multiTalkGroupExportNameMode = expectString(
      record.multiTalkGroupExportNameMode,
      `${label}.multiTalkGroupExportNameMode`,
    ) as BuildExportSettings['multiTalkGroupExportNameMode'];
  }
  if (
    record.digitalContactExportNameMode !== undefined &&
    record.digitalContactExportNameMode !== null
  ) {
    const value = expectString(
      record.digitalContactExportNameMode,
      `${label}.digitalContactExportNameMode`,
    );
    if (value !== 'name' && value !== 'callsign' && value !== 'callsign-name') {
      throw new NativeYamlImportError(`${label}.digitalContactExportNameMode is invalid: ${value}`);
    }
    settings.digitalContactExportNameMode = value;
  }
  if (record.expandModes !== undefined && record.expandModes !== null) {
    settings.expandModes = expectBoolean(record.expandModes, `${label}.expandModes`);
  }
  if (record.expandRxGroupLists !== undefined && record.expandRxGroupLists !== null) {
    settings.expandRxGroupLists = expectBoolean(
      record.expandRxGroupLists,
      `${label}.expandRxGroupLists`,
    );
  }
  if (record.expandRxGroupListMembers !== undefined && record.expandRxGroupListMembers !== null) {
    const value = expectString(
      record.expandRxGroupListMembers,
      `${label}.expandRxGroupListMembers`,
    );
    if (value !== 'all' && value !== 'talkGroupsOnly') {
      throw new NativeYamlImportError(`${label}.expandRxGroupListMembers is invalid: ${value}`);
    }
    settings.expandRxGroupListMembers = value;
  }
  if (record.exportScratchChannels !== undefined && record.exportScratchChannels !== null) {
    settings.exportScratchChannels = expectBoolean(
      record.exportScratchChannels,
      `${label}.exportScratchChannels`,
    );
  }
  if (record.defaultForbidTransmit !== undefined && record.defaultForbidTransmit !== null) {
    settings.defaultForbidTransmit = parseEnumField(
      record.defaultForbidTransmit,
      `${label}.defaultForbidTransmit`,
      ['allow', 'forbid'] as const,
    );
  }
  if (record.defaultTxPermit !== undefined && record.defaultTxPermit !== null) {
    settings.defaultTxPermit = parseEnumField(record.defaultTxPermit, `${label}.defaultTxPermit`, [
      'permitAlways',
      'busyLock',
    ] as const);
  }
  if (record.defaultSendTalkerAlias !== undefined && record.defaultSendTalkerAlias !== null) {
    settings.defaultSendTalkerAlias = parseEnumField(
      record.defaultSendTalkerAlias,
      `${label}.defaultSendTalkerAlias`,
      ['on', 'off'] as const,
    );
  }
  if (record.defaultAnalogSquelchMode !== undefined && record.defaultAnalogSquelchMode !== null) {
    settings.defaultAnalogSquelchMode = parseEnumField(
      record.defaultAnalogSquelchMode,
      `${label}.defaultAnalogSquelchMode`,
      ['carrier', 'tone'] as const,
    );
  }
  if (
    record.defaultIncludeInZoneDerivedScanList !== undefined &&
    record.defaultIncludeInZoneDerivedScanList !== null
  ) {
    settings.defaultIncludeInZoneDerivedScanList = expectBoolean(
      record.defaultIncludeInZoneDerivedScanList,
      `${label}.defaultIncludeInZoneDerivedScanList`,
    );
  }
  if (
    record.hideChannelsOutsideFrequencyRange !== undefined &&
    record.hideChannelsOutsideFrequencyRange !== null
  ) {
    settings.hideChannelsOutsideFrequencyRange = expectBoolean(
      record.hideChannelsOutsideFrequencyRange,
      `${label}.hideChannelsOutsideFrequencyRange`,
    );
  }
  if (record.scanListLookBackASeconds !== undefined && record.scanListLookBackASeconds !== null) {
    settings.scanListLookBackASeconds = expectNumber(
      record.scanListLookBackASeconds,
      `${label}.scanListLookBackASeconds`,
    );
  }
  if (record.scanListLookBackBSeconds !== undefined && record.scanListLookBackBSeconds !== null) {
    settings.scanListLookBackBSeconds = expectNumber(
      record.scanListLookBackBSeconds,
      `${label}.scanListLookBackBSeconds`,
    );
  }
  if (
    record.scanListDropoutDelaySeconds !== undefined &&
    record.scanListDropoutDelaySeconds !== null
  ) {
    settings.scanListDropoutDelaySeconds = expectNumber(
      record.scanListDropoutDelaySeconds,
      `${label}.scanListDropoutDelaySeconds`,
    );
  }
  if (record.scanListDwellTimeSeconds !== undefined && record.scanListDwellTimeSeconds !== null) {
    settings.scanListDwellTimeSeconds = expectNumber(
      record.scanListDwellTimeSeconds,
      `${label}.scanListDwellTimeSeconds`,
    );
  }
  if (record.assignMm9pdyStepKeys !== undefined && record.assignMm9pdyStepKeys !== null) {
    settings.assignMm9pdyStepKeys = expectBoolean(
      record.assignMm9pdyStepKeys,
      `${label}.assignMm9pdyStepKeys`,
    );
  }
  if (record.rt95ZoneKey !== undefined && record.rt95ZoneKey !== null) {
    const zk = expectRecord(record.rt95ZoneKey, `${label}.rt95ZoneKey`);
    const group = expectNumber(zk.group, `${label}.rt95ZoneKey.group`);
    const key = expectNumber(zk.key, `${label}.rt95ZoneKey.key`);
    if (group !== 1 && group !== 2) {
      throw new NativeYamlImportError(`${label}.rt95ZoneKey.group must be 1 or 2`);
    }
    if (!Number.isInteger(key) || key < 1 || key > 6) {
      throw new NativeYamlImportError(`${label}.rt95ZoneKey.key must be 1 to 6`);
    }
    settings.rt95ZoneKey = { group, key: key as 1 | 2 | 3 | 4 | 5 | 6 };
  }
  if (record.channelDistanceUnit !== undefined && record.channelDistanceUnit !== null) {
    const value = expectString(record.channelDistanceUnit, `${label}.channelDistanceUnit`);
    if (value !== 'km' && value !== 'mi') {
      throw new NativeYamlImportError(`${label}.channelDistanceUnit is invalid: ${value}`);
    }
    settings.channelDistanceUnit = value;
  }
  if (record.idDatabaseFields !== undefined && record.idDatabaseFields !== null) {
    const value = expectString(record.idDatabaseFields, `${label}.idDatabaseFields`);
    if (value !== 'essentials' && value !== 'all') {
      throw new NativeYamlImportError(`${label}.idDatabaseFields is invalid: ${value}`);
    }
    settings.idDatabaseFields = value;
  }
  return Object.keys(settings).length > 0 ? settings : undefined;
}

/** Parse one persisted radio build (#654) — no formatId/profileId; see {@link EgressPath}. */
function parseRadioBuild(raw: unknown, index: number): RadioBuild {
  const record = expectRecord(raw, `radioBuilds[${index}]`);
  const label = `radioBuilds[${index}]`;

  return {
    ...parsePersistableRow(record, label),
    radioTargetId: expectString(record.radioTargetId, `${label}.radioTargetId`),
    name: expectString(record.name, `${label}.name`),
    layout: parseTraitLayout(record.layout),
    channelOverrides: parseOverrideField(record, 'channelOverrides', label),
    zoneOverrides: parseOverrideField(record, 'zoneOverrides', label),
    scanListOverrides: parseOverrideField(record, 'scanListOverrides', label),
    talkGroupOverrides: parseOverrideField(record, 'talkGroupOverrides', label),
    rxGroupListOverrides: parseOverrideField(record, 'rxGroupListOverrides', label),
    contactOverrides: parseOverrideField(record, 'contactOverrides', label),
    satelliteOverrides: parseOverrideField(record, 'satelliteOverrides', label),
    ...(record.exportUnlinkedChannels !== undefined && record.exportUnlinkedChannels !== null
      ? {
          exportUnlinkedChannels: expectBoolean(
            record.exportUnlinkedChannels,
            `${label}.exportUnlinkedChannels`,
          ),
        }
      : {}),
    ...(record.exportUnlinkedTalkGroups !== undefined && record.exportUnlinkedTalkGroups !== null
      ? {
          exportUnlinkedTalkGroups: expectBoolean(
            record.exportUnlinkedTalkGroups,
            `${label}.exportUnlinkedTalkGroups`,
          ),
        }
      : {}),
    ...(record.exportUnlinkedRxGroupLists !== undefined &&
    record.exportUnlinkedRxGroupLists !== null
      ? {
          exportUnlinkedRxGroupLists: expectBoolean(
            record.exportUnlinkedRxGroupLists,
            `${label}.exportUnlinkedRxGroupLists`,
          ),
        }
      : {}),
    ...(record.exportUnlinkedDigitalContacts !== undefined &&
    record.exportUnlinkedDigitalContacts !== null
      ? {
          exportUnlinkedDigitalContacts: expectBoolean(
            record.exportUnlinkedDigitalContacts,
            `${label}.exportUnlinkedDigitalContacts`,
          ),
        }
      : {}),
    ...(record.exportUnlinkedAnalogContacts !== undefined &&
    record.exportUnlinkedAnalogContacts !== null
      ? {
          exportUnlinkedAnalogContacts: expectBoolean(
            record.exportUnlinkedAnalogContacts,
            `${label}.exportUnlinkedAnalogContacts`,
          ),
        }
      : {}),
    ...(record.exportSettings !== undefined && record.exportSettings !== null
      ? { exportSettings: parseExportSettings(record.exportSettings, `${label}.exportSettings`) }
      : {}),
    ...(record.defaultEgressPathId !== undefined && record.defaultEgressPathId !== null
      ? {
          defaultEgressPathId: expectString(
            record.defaultEgressPathId,
            `${label}.defaultEgressPathId`,
          ),
        }
      : {}),
    ...(record.defaultEgressFormatId !== undefined && record.defaultEgressFormatId !== null
      ? {
          defaultEgressFormatId: expectString(
            record.defaultEgressFormatId,
            `${label}.defaultEgressFormatId`,
          ),
        }
      : {}),
    ...(record.defaultEgressProfileId !== undefined && record.defaultEgressProfileId !== null
      ? {
          defaultEgressProfileId: expectString(
            record.defaultEgressProfileId,
            `${label}.defaultEgressProfileId`,
          ),
        }
      : {}),
  };
}

const EGRESS_KINDS: readonly EgressKind[] = ['cps-file', 'web-serial'];

/** Parse one persisted egress pathway under a {@link RadioBuild} (#654). */
function parseEgressPath(raw: unknown, index: number): EgressPath {
  const record = expectRecord(raw, `egressPaths[${index}]`);
  const label = `egressPaths[${index}]`;
  const kind = expectString(record.kind, `${label}.kind`);
  if (!(EGRESS_KINDS as readonly string[]).includes(kind)) {
    throw new NativeYamlImportError(`${label}.kind is invalid: ${kind}`);
  }

  return {
    ...parsePersistableRow(record, label),
    radioBuildId: expectString(record.radioBuildId, `${label}.radioBuildId`),
    formatId: expectString(record.formatId, `${label}.formatId`),
    profileId: expectString(record.profileId, `${label}.profileId`),
    kind: kind as EgressKind,
    ...(record.label !== undefined && record.label !== null
      ? { label: expectString(record.label, `${label}.label`) }
      : {}),
    ...(record.hydration !== undefined && record.hydration !== null
      ? { hydration: parseCpsWireHydration(record.hydration, `${label}.hydration`) }
      : {}),
  };
}

function parseScanMemberInclusion(raw: unknown, label: string): Record<string, 'include' | 'skip'> {
  const record = expectRecord(raw, label);
  const result: Record<string, 'include' | 'skip'> = {};
  // Keys are library channel UUIDs and/or expansion projection keys (same space as channelOverrides).
  for (const [memberKey, value] of Object.entries(record)) {
    result[memberKey] = parseEnumField(value, `${label}.${memberKey}`, [
      'include',
      'skip',
    ] as const);
  }
  return result;
}

function parseTraitSection(raw: unknown, index: number): TraitLayoutSection {
  const record = expectRecord(raw, `layout.sections[${index}]`);
  const kind = expectString(record.kind, `layout.sections[${index}].kind`);
  if (kind === 'zoneGrouping') {
    const zones = expectArray(record.zones, `layout.sections[${index}].zones`).map(
      (zoneRaw, zoneIndex) => {
        const zone = expectRecord(zoneRaw, `layout.sections[${index}].zones[${zoneIndex}]`);
        return {
          id: expectString(zone.id, `layout.sections[${index}].zones[${zoneIndex}].id`),
          name: expectString(zone.name, `layout.sections[${index}].zones[${zoneIndex}].name`),
          channelIds: expectArray(
            zone.channelIds,
            `layout.sections[${index}].zones[${zoneIndex}].channelIds`,
          ).map((id, idIndex) =>
            expectString(
              id,
              `layout.sections[${index}].zones[${zoneIndex}].channelIds[${idIndex}]`,
            ),
          ),
          ...(zone.exportScratchChannel !== undefined && zone.exportScratchChannel !== null
            ? {
                exportScratchChannel: expectBoolean(
                  zone.exportScratchChannel,
                  `layout.sections[${index}].zones[${zoneIndex}].exportScratchChannel`,
                ),
              }
            : {}),
          ...(zone.exportScanList !== undefined && zone.exportScanList !== null
            ? {
                exportScanList: expectBoolean(
                  zone.exportScanList,
                  `layout.sections[${index}].zones[${zoneIndex}].exportScanList`,
                ),
              }
            : {}),
          ...(zone.scanCarrierFrequencyHz !== undefined
            ? {
                scanCarrierFrequencyHz: expectNullableNumber(
                  zone.scanCarrierFrequencyHz,
                  `layout.sections[${index}].zones[${zoneIndex}].scanCarrierFrequencyHz`,
                ),
              }
            : {}),
          ...(zone.scanMemberInclusion !== undefined && zone.scanMemberInclusion !== null
            ? {
                scanMemberInclusion: parseScanMemberInclusion(
                  zone.scanMemberInclusion,
                  `layout.sections[${index}].zones[${zoneIndex}].scanMemberInclusion`,
                ),
              }
            : {}),
        };
      },
    );
    return { kind: 'zoneGrouping', zones } satisfies ZoneGroupingLayout;
  }
  if (kind === 'scanLists') {
    const scanLists = expectArray(record.scanLists, `layout.sections[${index}].scanLists`).map(
      (listRaw, listIndex) => {
        const list = expectRecord(listRaw, `layout.sections[${index}].scanLists[${listIndex}]`);
        return {
          id: expectString(list.id, `layout.sections[${index}].scanLists[${listIndex}].id`),
          name: expectString(list.name, `layout.sections[${index}].scanLists[${listIndex}].name`),
          channelIds: expectArray(
            list.channelIds,
            `layout.sections[${index}].scanLists[${listIndex}].channelIds`,
          ).map((id, idIndex) =>
            expectString(
              id,
              `layout.sections[${index}].scanLists[${listIndex}].channelIds[${idIndex}]`,
            ),
          ),
        };
      },
    );
    return { kind: 'scanLists', scanLists } satisfies ScanListsLayout;
  }
  if (kind === 'flatMemory') {
    const channelIds = expectArray(record.channelIds, `layout.sections[${index}].channelIds`).map(
      (id, idIndex) => expectString(id, `layout.sections[${index}].channelIds[${idIndex}]`),
    );
    const scanFlagsRaw = expectRecord(record.scanFlags, `layout.sections[${index}].scanFlags`);
    const scanFlags: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(scanFlagsRaw)) {
      scanFlags[key] = expectBoolean(value, `layout.sections[${index}].scanFlags.${key}`);
    }
    return { kind: 'flatMemory', channelIds, scanFlags } satisfies FlatMemoryLayout;
  }
  throw new NativeYamlImportError(`layout.sections[${index}].kind is invalid: ${kind}`);
}

function parseTraitLayout(raw: unknown): TraitLayout {
  const record = expectRecord(raw, 'layout');
  return {
    sections: expectArray(record.sections, 'layout.sections').map((section, index) =>
      parseTraitSection(section, index),
    ),
  };
}

function parseProjectInterchange(raw: unknown): ProjectInterchange | undefined {
  if (raw === undefined || raw === null) return undefined;
  const record = expectRecord(raw, 'project.interchange');
  const interchange: ProjectInterchange = {};

  if (record.localFile !== undefined && record.localFile !== null) {
    const local = expectRecord(record.localFile, 'project.interchange.localFile');
    interchange.localFile = {
      fileName: expectString(local.fileName, 'project.interchange.localFile.fileName'),
      exportedAt: expectString(local.exportedAt, 'project.interchange.localFile.exportedAt'),
    } satisfies LocalFileInterchange;
  }

  if (record.googleDrive !== undefined && record.googleDrive !== null) {
    const drive = expectRecord(record.googleDrive, 'project.interchange.googleDrive');
    interchange.googleDrive = {
      folderId: expectString(drive.folderId, 'project.interchange.googleDrive.folderId'),
      folderName:
        drive.folderName === undefined || drive.folderName === null
          ? undefined
          : expectString(drive.folderName, 'project.interchange.googleDrive.folderName'),
      fileId: expectString(drive.fileId, 'project.interchange.googleDrive.fileId'),
      fileName: expectString(drive.fileName, 'project.interchange.googleDrive.fileName'),
      exportedAt: expectString(drive.exportedAt, 'project.interchange.googleDrive.exportedAt'),
    } satisfies GoogleDriveInterchange;
  }

  return Object.keys(interchange).length > 0 ? interchange : {};
}

function parseProjectMeta(raw: unknown): ProjectMeta {
  const record = expectRecord(raw, 'project');
  const interchange =
    record.interchange === undefined ? undefined : parseProjectInterchange(record.interchange);
  return {
    ...parsePersistableRow(record, 'project'),
    name: expectString(record.name, 'project.name'),
    description: expectString(record.description, 'project.description'),
    notes: expectString(record.notes, 'project.notes'),
    author: expectString(record.author, 'project.author'),
    createdAt: expectString(record.createdAt, 'project.createdAt'),
    ...(record.satelliteLibraryLastUpdated === undefined
      ? {}
      : {
          satelliteLibraryLastUpdated: expectNullableString(
            record.satelliteLibraryLastUpdated,
            'project.satelliteLibraryLastUpdated',
          ),
        }),
    ...(interchange !== undefined ? { interchange } : {}),
    ...(record.channelDefaults !== undefined && record.channelDefaults !== null
      ? {
          channelDefaults: parseChannelBehaviourDefaults(
            record.channelDefaults,
            'project.channelDefaults',
          ),
        }
      : {}),
    ...(record.zoneDefaults !== undefined && record.zoneDefaults !== null
      ? {
          zoneDefaults: parseZoneBehaviourDefaults(record.zoneDefaults, 'project.zoneDefaults'),
        }
      : {}),
  };
}

function assertProjectId(rows: { projectId: string }[], projectId: string, label: string): void {
  for (const row of rows) {
    if (row.projectId !== projectId) {
      throw new NativeYamlImportError(
        `${label} projectId ${row.projectId} does not match project.id ${projectId}`,
      );
    }
  }
}

function validateForeignKeys(
  library: Library,
  radioBuilds: RadioBuild[],
  egressPaths: EgressPath[],
): void {
  const ids = libraryEntityIds(library);

  const seenOwnIds = new Set<string>();
  for (const protocol of OWN_DIGITAL_ID_PROTOCOLS) {
    const rows = library.ownDigitalIds.filter((row) => row.protocol === protocol);
    if (rows.filter((row) => row.isDefault).length > 1) {
      throw new NativeYamlImportError(
        `library.ownDigitalIds has more than one default ${protocol.toUpperCase()} Digital ID`,
      );
    }
    for (const row of rows) {
      const value = ownDigitalIdValue(row);
      const key = `${protocol}:${value}`;
      if (seenOwnIds.has(key)) {
        throw new NativeYamlImportError(
          `library.ownDigitalIds lists ${protocol.toUpperCase()} ID ${value} more than once`,
        );
      }
      seenOwnIds.add(key);
    }
  }

  for (const zone of library.zones) {
    try {
      validateZoneMembers(zone.id, zone.members, library);
    } catch (error) {
      throw new NativeYamlImportError(error instanceof Error ? error.message : String(error));
    }
  }

  for (const channel of library.channels) {
    if (channel.scanListId) {
      try {
        validateScanListId(channel.scanListId, library);
      } catch (error) {
        throw new NativeYamlImportError(error instanceof Error ? error.message : String(error));
      }
    }
    for (const profile of channel.modeProfiles) {
      if (
        (profile.mode === 'dmr' || profile.mode === 'nxdn' || profile.mode === 'p25') &&
        profile.ownDigitalIdId
      ) {
        const target = library.ownDigitalIds.find((row) => row.id === profile.ownDigitalIdId);
        if (!target || target.protocol !== profile.mode) {
          throw new NativeYamlImportError(
            `Channel "${channel.name}" ${profile.mode.toUpperCase()} profile names ownDigitalIdId ${profile.ownDigitalIdId}, which is not a ${profile.mode.toUpperCase()} Digital ID`,
          );
        }
      }
      if (profile.mode === 'dmr') {
        if (profile.contactRef) {
          try {
            validateEntityRef(profile.contactRef, library);
          } catch (error) {
            throw new NativeYamlImportError(error instanceof Error ? error.message : String(error));
          }
        }
        if (profile.rxGroupListId) {
          try {
            validateRxGroupListId(profile.rxGroupListId, library);
          } catch (error) {
            throw new NativeYamlImportError(error instanceof Error ? error.message : String(error));
          }
        }
      }
      if (profile.mode === 'nxdn' || profile.mode === 'p25') {
        if (profile.contactRef) {
          try {
            validateEntityRef(profile.contactRef, library);
          } catch (error) {
            throw new NativeYamlImportError(error instanceof Error ? error.message : String(error));
          }
        }
        if (profile.rxGroupListId) {
          try {
            validateRxGroupListId(profile.rxGroupListId, library);
          } catch (error) {
            throw new NativeYamlImportError(error instanceof Error ? error.message : String(error));
          }
        }
      }
      if (profile.mode === 'm17' && profile.destinationRef) {
        try {
          validateEntityRef(profile.destinationRef, library);
        } catch (error) {
          throw new NativeYamlImportError(error instanceof Error ? error.message : String(error));
        }
        const target = library.digitalContacts.find((row) => row.id === profile.destinationRef?.id);
        if (
          profile.destinationRef.kind !== 'digitalContact' ||
          !target ||
          !contactHasMode(target, 'm17')
        ) {
          throw new NativeYamlImportError(
            `Channel "${channel.name}" M17 profile names destinationRef ${profile.destinationRef.id}, which is not an M17 contact`,
          );
        }
      }
      if (profile.mode === 'tetra') {
        if (profile.talkGroupRef) {
          try {
            validateEntityRef(profile.talkGroupRef, library);
          } catch (error) {
            throw new NativeYamlImportError(error instanceof Error ? error.message : String(error));
          }
        }
      }
    }
  }

  for (const list of library.rxGroupLists) {
    for (const member of list.members) {
      try {
        validateEntityRef(member.ref, library);
      } catch (error) {
        throw new NativeYamlImportError(error instanceof Error ? error.message : String(error));
      }
    }
  }

  for (const list of library.scanLists) {
    try {
      validateScanListMembers(list.memberChannelIds, library);
    } catch (error) {
      throw new NativeYamlImportError(error instanceof Error ? error.message : String(error));
    }
  }

  if (library.aprsConfiguration) {
    for (const slot of library.aprsConfiguration.channelSlots) {
      if (slot.channelRef) {
        try {
          validateEntityRef(slot.channelRef, library);
        } catch (error) {
          throw new NativeYamlImportError(error instanceof Error ? error.message : String(error));
        }
      }
    }
  }

  // Orphan / out-of-range Channel.aprs.reportSlotIndex is a soft warning — hard-failing
  // here blocks Drive conflict preview and overwrite of a healthy local project when the
  // remote YAML has empty slots or a missing config. See collectAprsValidationWarnings.

  for (const build of radioBuilds) {
    for (const section of build.layout.sections) {
      if (section.kind === 'zoneGrouping') {
        for (const zone of section.zones) {
          if (!ids.zoneIds.has(zone.id)) {
            throw new NativeYamlImportError(`Trait layout zone ${zone.id} not found in library`);
          }
          for (const channelId of zone.channelIds) {
            if (!ids.channelIds.has(channelId)) {
              throw new NativeYamlImportError(
                `Trait layout channel ${channelId} not found in library`,
              );
            }
          }
        }
      }
      if (section.kind === 'flatMemory') {
        for (const channelId of section.channelIds) {
          if (!ids.channelIds.has(channelId)) {
            throw new NativeYamlImportError(
              `Trait layout channel ${channelId} not found in library`,
            );
          }
        }
        for (const channelId of Object.keys(section.scanFlags)) {
          if (!ids.channelIds.has(channelId)) {
            throw new NativeYamlImportError(
              `Trait layout scanFlags key ${channelId} not found in library`,
            );
          }
        }
      }
      if (section.kind === 'scanLists') {
        for (const scanList of section.scanLists) {
          for (const channelId of scanList.channelIds) {
            if (!ids.channelIds.has(channelId)) {
              throw new NativeYamlImportError(
                `Trait layout channel ${channelId} not found in library`,
              );
            }
          }
        }
      }
    }

    const scanListIds = new Set(library.scanLists.map((list) => list.id));
    for (const section of build.layout.sections) {
      if (section.kind === 'scanLists') {
        for (const scanList of section.scanLists) {
          scanListIds.add(scanList.id);
        }
      }
    }

    for (const override of build.channelOverrides) {
      try {
        validateChannelOverrideKey(override.libraryEntityId, library);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message.startsWith('Invalid channel override key:')) {
          throw new NativeYamlImportError(message);
        }
        throw new NativeYamlImportError(
          `Build channel override ${override.libraryEntityId} not found in library`,
        );
      }
    }
    for (const override of build.zoneOverrides) {
      if (!ids.zoneIds.has(override.libraryEntityId)) {
        throw new NativeYamlImportError(
          `Build zone override ${override.libraryEntityId} not found in library`,
        );
      }
    }
    for (const override of build.talkGroupOverrides) {
      if (!ids.talkGroupIds.has(override.libraryEntityId)) {
        throw new NativeYamlImportError(
          `Build talk group override ${override.libraryEntityId} not found in library`,
        );
      }
    }
    for (const override of build.rxGroupListOverrides) {
      if (!ids.rxGroupListIds.has(override.libraryEntityId)) {
        throw new NativeYamlImportError(
          `Build RX group list override ${override.libraryEntityId} not found in library`,
        );
      }
    }
    for (const override of build.contactOverrides) {
      const contactId = override.libraryEntityId;
      if (!ids.digitalContactIds.has(contactId) && !ids.analogContactIds.has(contactId)) {
        throw new NativeYamlImportError(`Build contact override ${contactId} not found in library`);
      }
    }
  }

  const radioBuildIds = new Set(radioBuilds.map((build) => build.id));
  for (const egress of egressPaths) {
    if (!radioBuildIds.has(egress.radioBuildId)) {
      throw new NativeYamlImportError(
        `Egress path radioBuildId ${egress.radioBuildId} not found in radioBuilds`,
      );
    }
  }
}

export interface ValidateDocumentResult {
  aggregate: ProjectAggregate;
  warnings: string[];
}

/**
 * Parse the legacy pre-#654 `formatBuilds[]` envelope key. Builds are no longer
 * migrated on import — the array is only inspected to report how many rows are
 * being dropped; radioBuilds/egressPaths always come back empty.
 */
function legacyFormatBuildsWarning(document: Record<string, unknown>): string | null {
  if (document.formatBuilds === undefined) return null;
  const legacy = expectArray(document.formatBuilds, 'formatBuilds');
  if (legacy.length === 0) return null;
  return (
    `Ignoring ${legacy.length} legacy format build(s) from this document — builds are no ` +
    'longer part of native YAML interchange; recreate radio builds and egress paths in ' +
    'Builds after import (#654).'
  );
}

/** Validate a parsed YAML tree and return a project aggregate plus import warnings. */
export function validateDocument(raw: unknown): ValidateDocumentResult {
  const document = expectRecord(raw, 'document');

  if (document.schemaVersion !== NATIVE_YAML_SCHEMA_VERSION) {
    throw new NativeYamlImportError(
      `Unsupported schemaVersion: ${String(document.schemaVersion)} (expected ${NATIVE_YAML_SCHEMA_VERSION})`,
    );
  }

  const studioSchemaVersion = document.studioSchemaVersion;
  if (
    studioSchemaVersion !== STUDIO_SCHEMA_VERSION &&
    studioSchemaVersion !== 33 &&
    studioSchemaVersion !== 32 &&
    studioSchemaVersion !== 31 &&
    studioSchemaVersion !== 30 &&
    studioSchemaVersion !== 29 &&
    studioSchemaVersion !== 28 &&
    studioSchemaVersion !== 27 &&
    studioSchemaVersion !== 26 &&
    studioSchemaVersion !== 25 &&
    studioSchemaVersion !== 24 &&
    studioSchemaVersion !== 23 &&
    studioSchemaVersion !== 22 &&
    studioSchemaVersion !== 21 &&
    studioSchemaVersion !== 20 &&
    studioSchemaVersion !== 19 &&
    studioSchemaVersion !== 18 &&
    studioSchemaVersion !== 17 &&
    studioSchemaVersion !== 16 &&
    studioSchemaVersion !== 15 &&
    studioSchemaVersion !== 14 &&
    studioSchemaVersion !== 13 &&
    studioSchemaVersion !== 12 &&
    studioSchemaVersion !== 10 &&
    studioSchemaVersion !== 9 &&
    studioSchemaVersion !== 8 &&
    studioSchemaVersion !== 7 &&
    studioSchemaVersion !== 6 &&
    studioSchemaVersion !== 5 &&
    studioSchemaVersion !== 4 &&
    studioSchemaVersion !== 3 &&
    studioSchemaVersion !== 2
  ) {
    throw new NativeYamlImportError(
      `Unsupported studioSchemaVersion: ${String(studioSchemaVersion)} (expected ${STUDIO_SCHEMA_VERSION}, 33, 32, 31, 30, 29, 28, 27, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 10, 9, 8, 7, 6, 5, 4, 3, or 2)`,
    );
  }

  const project = parseProjectMeta(document.project);
  const library = parseLibrary(document.library, studioSchemaVersion);
  const trackingSettings =
    document.trackingSettings === undefined || document.trackingSettings === null
      ? null
      : parseTrackingSettings(document.trackingSettings, 'trackingSettings');

  const warnings: string[] = [];
  let radioBuilds: RadioBuild[];
  let egressPaths: EgressPath[];
  if (document.radioBuilds !== undefined) {
    radioBuilds = expectArray(document.radioBuilds, 'radioBuilds').map((row, index) =>
      parseRadioBuild(row, index),
    );
    egressPaths =
      document.egressPaths === undefined
        ? []
        : expectArray(document.egressPaths, 'egressPaths').map((row, index) =>
            parseEgressPath(row, index),
          );
  } else {
    const warning = legacyFormatBuildsWarning(document);
    if (warning) warnings.push(warning);
    radioBuilds = [];
    egressPaths = [];
  }

  const allRows = [
    project,
    ...library.channels,
    ...library.zones,
    ...library.talkGroups,
    ...library.digitalContacts,
    ...library.analogContacts,
    ...library.rxGroupLists,
    ...library.scanLists,
    ...library.satellites,
    ...(library.aprsConfiguration ? [library.aprsConfiguration] : []),
    ...radioBuilds,
    ...egressPaths,
    ...(trackingSettings ? [trackingSettings] : []),
  ];

  assertProjectId(allRows, project.id, 'row');
  assertUniqueIds(library.channels, 'library.channels');
  assertUniqueIds(library.zones, 'library.zones');
  assertUniqueIds(library.talkGroups, 'library.talkGroups');
  assertUniqueIds(library.digitalContacts, 'library.digitalContacts');
  assertUniqueIds(library.analogContacts, 'library.analogContacts');
  assertUniqueIds(library.rxGroupLists, 'library.rxGroupLists');
  assertUniqueIds(library.scanLists, 'library.scanLists');
  assertUniqueIds(library.satellites, 'library.satellites');
  if (library.aprsConfiguration) {
    assertUniqueIds([library.aprsConfiguration], 'library.aprsConfiguration');
  }
  assertUniqueIds(radioBuilds, 'radioBuilds');
  assertUniqueIds(egressPaths, 'egressPaths');
  if (trackingSettings) {
    assertUniqueIds([trackingSettings], 'trackingSettings');
  }

  // Build layouts and overrides can lag behind library deletes; drop stale ids rather
  // than refuse a project Studio itself wrote. See pruneStaleBuildReferences.
  radioBuilds = radioBuilds.map((build) => {
    const pruned = pruneStaleBuildReferences(build, library);
    if (pruned.removed.length > 0) {
      warnings.push(
        `Radio build "${build.name}": dropped references to deleted library entries — ${pruned.removed.join('; ')}`,
      );
    }
    return pruned.build;
  });

  validateForeignKeys(library, radioBuilds, egressPaths);

  const channelDefaults = normalizeChannelBehaviourDefaults(
    library.channelDefaults ?? project.channelDefaults,
  );
  const zoneDefaults = normalizeZoneBehaviourDefaults(library.zoneDefaults ?? project.zoneDefaults);

  const aggregate = migrateProjectAggregate({
    meta: { ...project, channelDefaults, zoneDefaults },
    channelDefaults,
    zoneDefaults,
    channels: library.channels,
    zones: library.zones,
    talkGroups: library.talkGroups,
    digitalContacts: library.digitalContacts,
    analogContacts: library.analogContacts,
    rxGroupLists: library.rxGroupLists,
    scanLists: library.scanLists,
    ownDigitalIds: library.ownDigitalIds,
    satellites: library.satellites,
    aprsConfiguration: library.aprsConfiguration,
    radioBuilds,
    egressPaths,
    trackingSettings,
  });

  return { aggregate, warnings };
}

export function isNativeYamlDocument(raw: unknown): boolean {
  return isRecord(raw) && 'schemaVersion' in raw && 'project' in raw;
}
