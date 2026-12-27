/**
 * Map assemble() projection channels → radio-boundary DTOs for Web Serial encode.
 * Applies RadioBuild export name settings (profile nameLimit, shortenNames, …).
 * When the radio target has MxNChannelExpansion, fans out via expandAllMxNChannels
 * (same projection as CPS export / wire preview).
 * No framing — integrations radio modules consume RadioChannelDto only.
 */

import type { AssembledBuild, AssembledChannel, LibrarySlice } from '@core/services/assemble.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { Channel, ChannelModeProfile, OwnDigitalId } from '@core/models/library.ts';
import type { ChannelMode } from '@core/models/libraryTypes.ts';
import { channelOwnIdOverride } from '@core/domain/ownDigitalIds.ts';
import type { ExpandedMxNChannelRow } from '@core/import-export/channelExpansion/mxnExpandAll.ts';
import { mxnSiteWireNameResolverForRadioTarget } from '@core/services/anytoneChannelExpansion.ts';
import { filterExpandedRowsByOverrides } from '@core/domain/formatBuildOverrides.ts';
import {
  resolveExportMemorySlotAssignments,
  type ExportMemorySlot,
} from '@core/domain/exportOrderOrSlot.ts';
import { mergeExportOptions } from '@core/import-export/exportSettingsMerge.ts';
import {
  buildChannelBehaviourContext,
  effectiveForbidTransmit,
  resolveEffectiveTxPermit,
} from '@core/import-export/channelBehaviourDefaults/index.ts';
import { getProfileExportLimits } from '@core/import-export/profileExportLimits.ts';
import type { FormatId } from '@core/import-export/types.ts';
import type {
  RadioChannelDto,
  RadioChannelMode,
  RadioChannelNxdnDto,
} from '@integrations/radio-io/radioChannelDto.ts';
import { channelToneToRadioTone } from '@app/lib/channelFields/channelToneToRadioTone.ts';
import type { ExpandedChannelWireRow } from '@core/import-export/channelExpansion/multiMode.ts';
import {
  channelRecordRuleForTarget,
  expandChannelsForTarget,
  type ChannelRecordRule,
} from '@core/import-export/channelExpansion/targetChannelRows.ts';
import { pushGeneralWarning, type ExportWarning } from '@core/import-export/exportWarning.ts';
import { resolveWireNames } from '@core/services/resolveWireNames.ts';
import { pushWireNameResolutionWarning } from '@core/import-export/channelExpansion/wireNameWarning.ts';
import { resolveDmrOperatingMode } from '@core/domain/dmrOperatingMode.ts';
import { resolveChannelPrimaryMode } from '@core/domain/modeProfiles.ts';

export interface RadioWireEgressIds {
  formatId: string;
  profileId: string;
}

/** What only some targets' channel projections do. */
export interface RadioChannelProjectionOptions {
  /**
   * Project NXDN profiles (`dto.nxdn`, NXDN-only channels). Set only for the MM9PDY AT-D890UV
   * target when the radio reports NXDN enabled; otherwise NXDN profiles are ignored.
   */
  nxdn?: boolean;
  /**
   * Resolve forbid transmit through the library's channel defaults too, and set `busyLock` (`dto.busyLock`).
   * Without it only the channel and the build count. Goes when the shared path passes the library for every radio.
   */
  libraryChannelDefaults?: boolean;
}

export interface AssembledChannelsToRadioDtosResult {
  dtos: RadioChannelDto[];
  warnings: ExportWarning[];
  /** Library channel each DTO came from, in the same order as `dtos`. */
  sourceChannelIds: string[];
}

/** Optional radio-native FK maps for TX-contact / RX-group indices. */
export interface RadioChannelFkMaps {
  contactIdByEntityId?: ReadonlyMap<string, number>;
  /** OpenGD77 TS clones: `${talkGroupId}:${slot}` → 1-based contact bank index. */
  contactIndexByTalkGroupSlot?: ReadonlyMap<string, number>;
  rxGroupIndexById?: ReadonlyMap<string, number>;
  /** Digital ID row id → 0-based operator radio-ID list index (AT-D890, DM-32UV). */
  dmrRadioIdIndexByOwnIdId?: ReadonlyMap<string, number>;
  /**
   * List index a DMR channel on Default points at. Set only when the library has a default DMR ID
   * and the target writes a radio-ID list; absent leaves the byte as before.
   */
  dmrDefaultRadioIdIndex?: number;
  /** AT-D890 MM9PDY NXDN: talk group / contact id → 0-based slot in the radio's NXDN list. */
  nxdnListIndexByEntityId?: ReadonlyMap<string, number>;
  /** AT-D890 MM9PDY NXDN: RX group list id → 0-based NXDN RX group list. */
  nxdnRxGroupIndexById?: ReadonlyMap<string, number>;
  /** OpenGD77 Web Serial: the library's Digital IDs, so a channel's choice resolves to its number. */
  ownDigitalIds?: readonly OwnDigitalId[];
}

/** Radio-ID list index for a DMR profile: its chosen Digital ID, else the default's slot. */
function resolveDmrRadioIdIndex(
  dmr: Extract<ChannelModeProfile, { mode: 'dmr' }>,
  maps?: RadioChannelFkMaps,
): number | undefined {
  if (!maps) return undefined;
  if (dmr.ownDigitalIdId) {
    const chosen = maps.dmrRadioIdIndexByOwnIdId?.get(dmr.ownDigitalIdId);
    if (chosen != null) return chosen;
  }
  return maps.dmrDefaultRadioIdIndex;
}

function resolveContactId(
  ref: { kind: string; id: string } | null | undefined,
  maps?: RadioChannelFkMaps,
  channelTimeslot?: 1 | 2,
): number | undefined {
  if (!ref || !maps) return undefined;
  if (ref.kind === 'talkGroup' && maps.contactIndexByTalkGroupSlot) {
    const slot = channelTimeslot === 2 ? 2 : 1;
    const keyed = maps.contactIndexByTalkGroupSlot.get(`${ref.id}:${slot}`);
    if (keyed != null && keyed > 0) return keyed;
  }
  if (!maps.contactIdByEntityId) return undefined;
  const id = maps.contactIdByEntityId.get(ref.id);
  return id != null && id > 0 ? id : undefined;
}

function resolveRxGroupIndex(
  rxGroupListId: string | null | undefined,
  maps?: RadioChannelFkMaps,
): number | undefined {
  if (!rxGroupListId || !maps?.rxGroupIndexById) return undefined;
  const idx = maps.rxGroupIndexById.get(rxGroupListId);
  return idx != null ? idx : undefined;
}

function bandwidthFromKHz(bandwidthKHz: number | null | undefined): 'FM' | 'NFM' {
  if (bandwidthKHz == null) return 'NFM';
  return bandwidthKHz <= 15 ? 'NFM' : 'FM';
}

/** CHIRP UV-17Pro family: AM has no wire bit — encode as FM wide (not NFM). */
function bandwidthFromAnalogProfile(
  analog: Pick<ChannelModeProfile, 'mode'> & { bandwidthKHz?: number | null },
): 'FM' | 'NFM' {
  if (analog.mode === 'am') return 'FM';
  return bandwidthFromKHz(analog.bandwidthKHz);
}

/**
 * Channel id to wire slot for a flat-memory build. The one numbering both the DTOs and every
 * slot-to-row map (zones, scan stamp) must use.
 */
export function channelSlotIndexMap(
  channels: readonly AssembledChannel[],
  channelMemorySlots?: readonly ExportMemorySlot[],
): Map<string, number> {
  if (channelMemorySlots && channelMemorySlots.length > 0) {
    const map = new Map<string, number>();
    for (const slot of channelMemorySlots) {
      if (slot.channelId != null) {
        map.set(slot.channelId, slot.slot);
      }
    }
    return map;
  }
  return resolveExportMemorySlotAssignments(
    channels.map((row) => ({
      channelId: row.entity.id,
      orderOrSlot: row.orderOrSlot,
    })),
  );
}

function isOpenGd77RadioIoEgress(profileId: string): boolean {
  return profileId === 'radio-io-opengd77-1701' || profileId === 'radio-io-opengd77-md9600';
}

export { isOpenGd77RadioIoEgress };

function isDmrProfile(
  profile: ChannelModeProfile,
): profile is Extract<ChannelModeProfile, { mode: 'dmr' }> {
  return profile.mode === 'dmr';
}

function aprsFieldsFromChannel(channel: Channel): Partial<RadioChannelDto> {
  const aprs = channel.aprs;
  if (!aprs) return {};
  return {
    aprsReceive: aprs.receiveEnabled === true,
    aprsReportMode: aprs.reportType === 'digital' ? 'digital' : 'off',
    aprsDigitalPttMode: aprs.digitalPttMode === 'on' ? 'on' : 'off',
    ...(aprs.reportSlotIndex != null ? { aprsReportSlotIndex: aprs.reportSlotIndex } : {}),
  };
}

function isNxdnProfile(
  profile: ChannelModeProfile,
): profile is Extract<ChannelModeProfile, { mode: 'nxdn' }> {
  return profile.mode === 'nxdn';
}

const NXDN_RAN_MAX = 63;

/** `dto.nxdn` from a library NXDN profile. A RAN outside 0-63 is left out and counted. */
function nxdnFieldsFromProfile(
  profile: Extract<ChannelModeProfile, { mode: 'nxdn' }>,
  invalidRan: { count: number },
  fkMaps?: RadioChannelFkMaps,
): RadioChannelNxdnDto {
  const nxdn: RadioChannelNxdnDto = {};
  const ran = (value: number | null | undefined): number | undefined => {
    if (value == null) return undefined;
    if (Number.isInteger(value) && value >= 0 && value <= NXDN_RAN_MAX) return value;
    invalidRan.count++;
    return undefined;
  };
  const rxRan = ran(profile.rxRan);
  const txRan = ran(profile.txRan);
  if (rxRan != null) nxdn.rxRan = rxRan;
  if (txRan != null) nxdn.txRan = txRan;
  if (profile.nxdnRate != null) nxdn.rate = profile.nxdnRate;
  const target = profile.contactRef
    ? fkMaps?.nxdnListIndexByEntityId?.get(profile.contactRef.id)
    : undefined;
  if (target != null) nxdn.txTargetIndex = target;
  const rxGroup = profile.rxGroupListId
    ? fkMaps?.nxdnRxGroupIndexById?.get(profile.rxGroupListId)
    : undefined;
  if (rxGroup != null) nxdn.rxGroupIndex = rxGroup;
  return nxdn;
}

/**
 * Mode byte for a channel with an analogue and a digital profile. Same rule as the Anytone CSV
 * `Channel Type` (`formatAnytoneChannelTypeFromChannel`): primary FM or AM transmits analogue
 * (A+D TX A), any other primary transmits digital (D+A TX D).
 */
function mixedChannelMode(channel: Channel, txMode?: ChannelMode): RadioChannelMode {
  const tx = txMode ?? resolveChannelPrimaryMode(channel);
  return tx === 'fm' || tx === 'am' ? 'fixed-analog' : 'fixed-digital';
}

function digitalFieldsFromChannel(
  channel: Channel,
  fkMaps?: RadioChannelFkMaps,
  nxdnOptions?: { invalidRan: { count: number } },
): Partial<RadioChannelDto> {
  const dmr = channel.modeProfiles.find((p) => p.mode === 'dmr');
  const analog = channel.modeProfiles.find((p) => p.mode === 'fm' || p.mode === 'am');
  const nxdnProfile = nxdnOptions ? channel.modeProfiles.find(isNxdnProfile) : undefined;
  const nxdnFields: Partial<RadioChannelDto> =
    nxdnProfile && nxdnOptions
      ? { nxdn: nxdnFieldsFromProfile(nxdnProfile, nxdnOptions.invalidRan, fkMaps) }
      : {};
  // The mode byte follows the DMR rule; an NXDN profile counts as the digital half when there is
  // no DMR profile. With NXDN on, the record split leaves an NXDN record D-Digital alone.
  const digital = dmr ?? nxdnProfile;
  let mode: RadioChannelMode | undefined;
  if (digital && analog) mode = mixedChannelMode(channel);
  else if (digital) mode = 'digital';
  else if (analog) mode = 'analog';
  // The dual-mode firmware's per-channel marker (#2092), set where the NXDN fields are.
  const protocolFields: Partial<RadioChannelDto> =
    nxdnOptions && digital ? { digitalProtocol: dmr ? 'dmr' : 'nxdn' } : {};

  if (!dmr) {
    return {
      ...(mode ? { mode } : {}),
      ...nxdnFields,
      ...protocolFields,
      ...aprsFieldsFromChannel(channel),
    };
  }

  const timeslot = dmr.timeslot === 2 ? 2 : dmr.timeslot === 1 ? 1 : undefined;
  const txContactId = resolveContactId(dmr.contactRef, fkMaps, timeslot);
  const rxGroupIndex = resolveRxGroupIndex(dmr.rxGroupListId, fkMaps);
  const dmrRadioIdIndex = resolveDmrRadioIdIndex(dmr, fkMaps);
  return {
    mode: mode ?? 'digital',
    colorCode: dmr.colourCode ?? undefined,
    timeslot,
    dmrOperatingMode: resolveDmrOperatingMode(channel),
    ...(txContactId != null ? { txContactId } : {}),
    ...(rxGroupIndex != null ? { rxGroupIndex } : {}),
    ...(dmrRadioIdIndex != null ? { dmrRadioIdIndex } : {}),
    ...nxdnFields,
    ...protocolFields,
    ...aprsFieldsFromChannel(channel),
  };
}

/** The DMR number a channel explicitly chose (never the default), for targets that write it per channel. */
function resolveDmrOwnIdNumber(
  dmr: Extract<ChannelModeProfile, { mode: 'dmr' }>,
  maps?: RadioChannelFkMaps,
): number | undefined {
  if (!maps?.ownDigitalIds) return undefined;
  return channelOwnIdOverride(dmr, maps.ownDigitalIds)?.number;
}

function digitalFieldsFromExpandedWireRow(
  expansion: ExpandedChannelWireRow,
  channel: Channel,
  fkMaps?: RadioChannelFkMaps,
): Partial<RadioChannelDto> {
  const dmr = isDmrProfile(expansion.modeProfile) ? expansion.modeProfile : null;

  if (!dmr) {
    // FM/AM is analogue; an NXDN or M17 record is the digital kind (the bytes come from the file).
    return {
      mode: expansion.mode === 'fm' || expansion.mode === 'am' ? 'analog' : 'digital',
      ...aprsFieldsFromChannel(channel),
    };
  }

  const timeslot = dmr.timeslot === 2 ? 2 : dmr.timeslot === 1 ? 1 : undefined;
  const txContactId = resolveContactId(dmr.contactRef, fkMaps, timeslot);
  const rxGroupIndex = resolveRxGroupIndex(dmr.rxGroupListId, fkMaps);
  const dmrRadioIdIndex = resolveDmrRadioIdIndex(dmr, fkMaps);
  const ownDmrId = resolveDmrOwnIdNumber(dmr, fkMaps);
  return {
    mode: 'digital',
    colorCode: dmr.colourCode ?? undefined,
    timeslot,
    dmrOperatingMode: resolveDmrOperatingMode(channel),
    ...(txContactId != null ? { txContactId } : {}),
    ...(rxGroupIndex != null ? { rxGroupIndex } : {}),
    ...(dmrRadioIdIndex != null ? { dmrRadioIdIndex } : {}),
    ...(ownDmrId != null ? { dmrId: ownDmrId } : {}),
    ...aprsFieldsFromChannel(channel),
  };
}

function digitalFieldsFromProjection(
  projection: ExpandedMxNChannelRow,
  channel: Channel,
  fkMaps?: RadioChannelFkMaps,
): Partial<RadioChannelDto> {
  const analog = channel.modeProfiles.find((p) => p.mode === 'fm' || p.mode === 'am');
  const dmr = isDmrProfile(projection.modeProfile) ? projection.modeProfile : null;
  let mode: RadioChannelMode | undefined;
  if (dmr && analog) mode = mixedChannelMode(channel, projection.txMode);
  else if (dmr) mode = 'digital';
  else if (analog) mode = 'analog';

  if (!dmr) {
    return { ...(mode ? { mode } : {}), ...aprsFieldsFromChannel(channel) };
  }

  const timeslot = dmr.timeslot === 2 ? 2 : dmr.timeslot === 1 ? 1 : undefined;
  const txContactId = resolveContactId(projection.txContactRef ?? dmr.contactRef, fkMaps);
  const rxGroupIndex = resolveRxGroupIndex(projection.rxGroupListId, fkMaps);
  const dmrRadioIdIndex = resolveDmrRadioIdIndex(dmr, fkMaps);
  return {
    mode: mode ?? 'digital',
    colorCode: dmr.colourCode ?? undefined,
    timeslot,
    dmrOperatingMode: resolveDmrOperatingMode(channel),
    ...(txContactId != null ? { txContactId } : {}),
    ...(rxGroupIndex != null ? { rxGroupIndex } : {}),
    ...(dmrRadioIdIndex != null ? { dmrRadioIdIndex } : {}),
    ...aprsFieldsFromChannel(channel),
  };
}

function truncateToRadioCapacity(
  dtos: RadioChannelDto[],
  egress: RadioWireEgressIds,
  warnings: ExportWarning[],
): RadioChannelDto[] {
  const limits = getProfileExportLimits(egress.formatId as FormatId, egress.profileId);
  const maxSlots = limits?.maxChannels;
  if (typeof maxSlots === 'number' && dtos.length > maxSlots) {
    pushGeneralWarning(
      warnings,
      `Expanded channel count ${dtos.length} exceeds radio capacity ${maxSlots}; truncating`,
    );
    return dtos.slice(0, maxSlots);
  }
  return dtos;
}

/**
 * Lean 1:1 map — used for non-MxN radios (UV-5R Mini, …).
 * Slot: `orderOrSlot` when set, else stable 1-based index in assemble order.
 * Empty / missing RX frequency → skipped (not written as empty slots).
 */
export function assembledChannelsToRadioDtos(
  channels: readonly AssembledChannel[],
  build: RadioBuild,
  egress: RadioWireEgressIds,
  library: LibrarySlice | null,
): RadioChannelDto[] {
  return assembledChannelsToRadioDtosWithWarnings(
    channels,
    build,
    egress,
    undefined,
    undefined,
    library,
  ).dtos;
}

/** Where the channel DTOs for one Write come from: the target's shared channel expansion. */
interface ProjectChannelsArgs {
  assembled: Pick<AssembledBuild, 'channels' | 'channelMemorySlots' | 'profileId'> &
    Partial<AssembledBuild>;
  build: RadioBuild;
  /** `null` drops the library's channel defaults: only for callers with no library to hand. */
  library: LibrarySlice | null;
  egress: RadioWireEgressIds;
  fkMaps?: RadioChannelFkMaps;
  options?: RadioChannelProjectionOptions;
  /** Treat an RX-list/talk-group target as one record per channel (the lean 1:1 map). */
  leanOnly?: boolean;
}

function radioTargetRule(build: RadioBuild, leanOnly?: boolean): ChannelRecordRule {
  const rule = channelRecordRuleForTarget(build.radioTargetId);
  return leanOnly && rule === 'mixedWithTalkGroupFanOut' ? 'mixedOnePerChannel' : rule;
}

function emptyLibraryFor(channels: readonly AssembledChannel[]): LibrarySlice {
  return {
    channels: channels.map((row) => row.entity),
    zones: [],
    talkGroups: [],
    digitalContacts: [],
    analogContacts: [],
    rxGroupLists: [],
    scanLists: [],
  };
}

function channelDtoBase(
  entity: Channel,
  analog: ChannelModeProfile | undefined,
  rxOnly: boolean,
): RadioChannelDto {
  const rxHz = entity.rxFrequency ?? 0;
  return {
    slotIndex: 0,
    empty: false,
    wireName: '',
    rxHz,
    txHz: entity.txFrequency ?? rxHz,
    rxTone: channelToneToRadioTone(analog && 'rxTone' in analog ? analog.rxTone : 'none'),
    txTone: channelToneToRadioTone(analog && 'txTone' in analog ? analog.txTone : 'none'),
    powerPercent: entity.power,
    bandwidth: bandwidthFromAnalogProfile(analog ?? { mode: 'fm', bandwidthKHz: null }),
    ...(analog && 'squelch' in analog ? { squelchPercent: analog.squelch } : {}),
    ...(rxOnly ? { rxOnly: true } : {}),
  };
}

/**
 * Map the target's channel records to DTOs. Every record the shared expansion produced is
 * one DTO (frequency permitting), so the Write count, the zones and the file export agree.
 */
function projectChannelsToRadioDtos(args: ProjectChannelsArgs): AssembledChannelsToRadioDtosResult {
  const { assembled, build, egress, fkMaps, options } = args;
  const warnings: ExportWarning[] = [];
  const rule = radioTargetRule(build, args.leanOnly);
  const library = args.library ?? emptyLibraryFor(assembled.channels);
  const merged = mergeExportOptions(
    build,
    egress.formatId,
    { profileId: egress.profileId },
    library,
  );
  const withLibraryDefaults = options?.libraryChannelDefaults === true;
  const behaviour = withLibraryDefaults
    ? buildChannelBehaviourContext(library.channelDefaults, build.exportSettings)
    : merged.channelBehaviourContext;
  const perChannelNames = rule === 'mixedOnePerChannel' || rule === 'dmrNxdnSplit';
  const resolutions = perChannelNames
    ? new Map(
        resolveWireNames({
          build,
          library,
          entityKind: 'channel',
          formatId: egress.formatId,
          profileId: egress.profileId,
        }).map((resolution) => [resolution.libraryEntityId, resolution]),
      )
    : null;

  const rows = filterExpandedRowsByOverrides(
    expandChannelsForTarget({
      assembled: assembled as AssembledBuild,
      library,
      radioTargetId: build.radioTargetId,
      options: { ...merged, profileId: merged.profileId ?? egress.profileId },
      warnings,
      resolveSiteWireName: mxnSiteWireNameResolverForRadioTarget(build.radioTargetId),
      resolveWireName: (row) => {
        const resolution = resolutions?.get(row.entity.id);
        if (!resolution) return row.wireNameOverride?.trim() || row.wireName;
        pushWireNameResolutionWarning(warnings, {
          entityKind: 'Channel',
          remediation: resolution.remediation,
          original: resolution.override ?? resolution.libraryName,
          exported: resolution.effective,
          limit: resolution.limit,
          profileId: egress.profileId,
        });
        return resolution.effective;
      },
      nxdn: options?.nxdn === true,
    }),
    build.channelOverrides,
  );

  const assembledById = new Map(assembled.channels.map((row) => [row.entity.id, row]));
  const sourcesSeen = new Set<string>();
  const split = rows.some((row) => {
    const seen = sourcesSeen.has(row.sourceChannelId);
    sourcesSeen.add(row.sourceChannelId);
    return seen;
  });
  const slotByChannelId = channelSlotIndexMap(assembled.channels, assembled.channelMemorySlots);
  const sequentialSlots = rule === 'onePerMode' || rule === 'mixedWithTalkGroupFanOut' || split;
  const nxdnOptions = options?.nxdn === true ? { invalidRan: { count: 0 } } : undefined;
  let nxdnWithAnalog = 0;
  const dtos: RadioChannelDto[] = [];
  const sourceChannelIds: string[] = [];
  let slotIndex = 1;

  rows.forEach((row, index) => {
    const source = assembledById.get(row.sourceChannelId);
    if (!source) return;
    const entity = source.entity;
    const rxHz = entity.rxFrequency;
    if (rxHz == null || rxHz <= 0) return;
    const rxOnly = effectiveForbidTransmit(entity, behaviour);
    const slot = sequentialSlots ? slotIndex : (slotByChannelId.get(entity.id) ?? index + 1);
    let dto: RadioChannelDto;

    if (rule === 'onePerMode') {
      const profileAnalog =
        row.modeProfile.mode === 'fm' || row.modeProfile.mode === 'am' ? row.modeProfile : null;
      dto = {
        ...channelDtoBase(entity, profileAnalog ?? undefined, rxOnly),
        location: entity.location,
        useLocation: entity.useLocation,
        ...digitalFieldsFromExpandedWireRow(row, entity, fkMaps),
      };
    } else if (rule === 'mixedWithTalkGroupFanOut') {
      const analog = entity.modeProfiles.find((p) => p.mode === 'fm' || p.mode === 'am');
      dto = {
        ...channelDtoBase(entity, analog, rxOnly),
        ...digitalFieldsFromProjection(row, entity, fkMaps),
      };
    } else {
      // One record holding the modes it lists; the record's transmit mode is its "main" mode.
      const record: Channel = {
        ...entity,
        modeProfiles: row.recordProfiles,
        primaryMode: row.txMode,
      };
      const analog = record.modeProfiles.find((p) => p.mode === 'fm' || p.mode === 'am');
      dto = {
        ...channelDtoBase(entity, analog, rxOnly),
        ...digitalFieldsFromChannel(record, fkMaps, nxdnOptions),
      };
      // An FM + NXDN channel with no DMR profile comes out as its FM record plus its NXDN record.
      if (
        nxdnOptions &&
        analog &&
        !record.modeProfiles.some(isDmrProfile) &&
        entity.modeProfiles.some(isNxdnProfile)
      ) {
        nxdnWithAnalog++;
      }
    }
    const busyLock =
      withLibraryDefaults && resolveEffectiveTxPermit(entity, behaviour) === 'busyLock';
    dtos.push({
      ...dto,
      ...(busyLock ? { busyLock: true } : {}),
      slotIndex: slot,
      wireName: row.wireName,
    });
    sourceChannelIds.push(entity.id);
    slotIndex += 1;
  });

  if (nxdnOptions) {
    pushNxdnProjectionWarnings(warnings, {
      nxdnWithAnalog,
      invalidRan: nxdnOptions.invalidRan.count,
    });
  }
  const kept = truncateToRadioCapacity(dtos, egress, warnings);
  return {
    dtos: kept,
    warnings,
    sourceChannelIds: sourceChannelIds.slice(0, kept.length),
  };
}

/** 1-based DTO slot numbers per library channel, in the order the radio holds them. */
export function numbersBySourceChannelIdFromDtos(
  result: Pick<AssembledChannelsToRadioDtosResult, 'dtos' | 'sourceChannelIds'>,
): Map<string, number[]> {
  const map = new Map<string, number[]>();
  result.dtos.forEach((dto, index) => {
    const sourceId = result.sourceChannelIds[index];
    if (sourceId == null) return;
    const list = map.get(sourceId) ?? [];
    list.push(dto.slotIndex);
    map.set(sourceId, list);
  });
  return map;
}

/**
 * Map assembled channels with the lean 1:1 rule (one record per channel). Kept for callers
 * that hold only the channels; real Writes go through `expandAssembledChannelsToRadioDtos`.
 * `channels` may be a build-scoped subset of the library: pass `library` so name resolution
 * matches preview and file export exactly.
 */
export function assembledChannelsToRadioDtosWithWarnings(
  channels: readonly AssembledChannel[],
  build: RadioBuild,
  egress: RadioWireEgressIds,
  fkMaps: RadioChannelFkMaps | undefined,
  channelMemorySlots: readonly ExportMemorySlot[] | undefined,
  library: LibrarySlice | null,
  options?: RadioChannelProjectionOptions,
): AssembledChannelsToRadioDtosResult {
  return projectChannelsToRadioDtos({
    assembled: {
      channels: [...channels],
      channelMemorySlots: [...(channelMemorySlots ?? [])],
      profileId: egress.profileId,
    },
    build,
    library,
    egress,
    fkMaps,
    options,
    leanOnly: true,
  });
}

function pushNxdnProjectionWarnings(
  warnings: ExportWarning[],
  counts: { nxdnWithAnalog: number; invalidRan: number },
): void {
  if (counts.nxdnWithAnalog > 0) {
    pushGeneralWarning(
      warnings,
      `${counts.nxdnWithAnalog} channel(s) have analogue and NXDN settings. They are written as separate analogue and NXDN channels, because the radio's NXDN channels are digital only.`,
    );
  }
  if (counts.invalidRan > 0) {
    pushGeneralWarning(
      warnings,
      `${counts.invalidRan} NXDN RAN value(s) are outside 0-63 and were not written.`,
    );
  }
}

/**
 * The channel DTOs a Write sends: the target's shared channel expansion (the same records the
 * Channels preview lists and the file export writes), one DTO per record.
 */
export function expandAssembledChannelsToRadioDtos(
  assembled: AssembledBuild,
  build: RadioBuild,
  library: LibrarySlice,
  egress: RadioWireEgressIds,
  fkMaps?: RadioChannelFkMaps,
  options?: RadioChannelProjectionOptions,
): AssembledChannelsToRadioDtosResult {
  return projectChannelsToRadioDtos({ assembled, build, library, egress, fkMaps, options });
}
