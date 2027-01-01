import { channelDisplayLabel } from '@core/domain/channelNaming.ts';
import type { BuildEntityOverride, RadioBuild } from '@core/models/radioBuild.ts';
import { resolveBuildDefaultEgress } from '@core/radio-targets/index.ts';
import type {
  AnalogContact,
  Channel,
  DigitalContact,
  RxGroupList,
  ScanInclusion,
  ScanList,
  TalkGroup,
  Zone,
} from '@core/models/library.ts';
import type { ZoneGroupingLayout, ScanListsLayout } from '@core/models/traitLayout.ts';
import {
  isEntityExcluded,
  isEntityForceIncluded,
  overrideByEntityId,
  overrideOrderOrSlot,
  resolveOverrideWireName,
} from '@core/domain/formatBuildOverrides.ts';
import { defaultChannelWireName, type ChannelExportNameMode } from '@core/domain/channelNaming.ts';
import { mergeExportOptions } from '@core/import-export/exportSettingsMerge.ts';
import { channelInAnyZoneMembership } from '@core/domain/zoneMembership.ts';
import {
  resolveEffectiveZoneChannelIds,
  collectZoneFlattenWarnings,
} from '@core/domain/zoneHierarchy.ts';
import {
  orderChannelIdsByLayoutHint,
  withSyncedZoneGrouping,
} from '@core/domain/zoneGroupingLayout.ts';
import {
  buildUsesFlatMemoryList,
  chirpMemoryChannelIds,
  migrateFlatMemoryLayoutToOrderOrSlot,
  resolveChirpChannelMemorySlots,
  type ExportMemorySlot,
} from '@core/domain/exportOrderOrSlot.ts';
import {
  channelEligibleForRadio,
  collectPartialModeDropWarnings,
  formatChannelEligibilityWarning,
  listIneligibleChannels,
  projectChannelForRadioTarget,
  resolveChannelEligibilityOptions,
} from '@core/domain/channelEligibility.ts';
import { migrateFormatBuild } from '@core/domain/migrateFormatBuild.ts';
import { sortZonesByExportOrder } from '@core/domain/zoneOrder.ts';
import type { Library, OwnDigitalId } from '@core/models/library.ts';
import type { AprsConfiguration } from '@core/models/aprs.ts';
import type { ChannelBehaviourDefaults } from '@core/models/channelBehaviourDefaults.ts';
import type { ZoneBehaviourDefaults } from '@core/models/zoneBehaviourDefaults.ts';
import {
  pushGeneralWarning,
  pushUnlinkedWarning,
  type ExportWarning,
} from '@core/import-export/exportWarning.ts';

/** Library entities needed for export projection — vendor-neutral slice. */
export interface LibrarySlice {
  channels: Channel[];
  zones: Zone[];
  talkGroups: TalkGroup[];
  digitalContacts: DigitalContact[];
  analogContacts: AnalogContact[];
  rxGroupLists: RxGroupList[];
  scanLists: ScanList[];
  /** The operator's own DMR and NXDN IDs; absent = none. */
  ownDigitalIds?: OwnDigitalId[];
  aprsConfiguration?: AprsConfiguration | null;
  channelDefaults?: ChannelBehaviourDefaults;
  zoneDefaults?: ZoneBehaviourDefaults;
}

export function librarySliceFrom(library: Library): LibrarySlice {
  return {
    channels: library.channels,
    zones: library.zones,
    talkGroups: library.talkGroups,
    digitalContacts: library.digitalContacts,
    analogContacts: library.analogContacts,
    rxGroupLists: library.rxGroupLists,
    scanLists: library.scanLists,
    ownDigitalIds: library.ownDigitalIds,
    aprsConfiguration: library.aprsConfiguration,
    channelDefaults: library.channelDefaults,
    zoneDefaults: library.zoneDefaults,
  };
}

export interface AssembledEntity<T> {
  entity: T;
  wireName: string;
  /** Set when the build has an explicit wire name override for this entity. */
  wireNameOverride?: string;
}

export interface AssembledChannel {
  entity: Channel;
  wireName: string;
  /** Set when the build has an explicit channel wire name override. */
  wireNameOverride?: string;
  /**
   * Per-build scan inclusion when set on `channelOverrides`.
   * Wins over library `Channel.scanInclusion` at export.
   */
  scanInclusionOverride?: ScanInclusion;
  /** CPS scan list wire name from `Channel.scanListId` — `None` when unset. */
  scanListWireName?: string;
  /** 1-based CPS slot (`No.` column) when build override sets orderOrSlot. */
  orderOrSlot?: number;
}

export interface AssembledScanList {
  scanListId: string;
  wireName: string;
  /** Set when the build has an explicit scan-list wire name override. */
  wireNameOverride?: string;
  memberChannelIds: string[];
}

export interface AssembledZone {
  zoneId: string;
  wireName: string;
  /** Set when the build has an explicit zone wire name override. */
  wireNameOverride?: string;
  /** Ordered channel ids — wire names resolved at serialise/expansion time. */
  memberChannelIds: string[];
}

/** Export projection from library + format build before wire serialisation. */
export interface AssembledBuild {
  buildId: string;
  formatId: string;
  profileId: string;
  buildName: string;
  channels: AssembledChannel[];
  zones: AssembledZone[];
  scanLists: AssembledScanList[];
  talkGroups: AssembledEntity<TalkGroup>[];
  digitalContacts: AssembledEntity<DigitalContact>[];
  analogContacts: AssembledEntity<AnalogContact>[];
  rxGroupLists: AssembledEntity<RxGroupList>[];
  /** Set by exportBuild for adapters that need raw library access (e.g. DM32 RX expansion). */
  library?: LibrarySlice;
  /** Zone grouping layout section when build has one — used for DM32 scan/scratch export. */
  zoneGrouping?: ZoneGroupingLayout;
  /** Dedicated scan lists layout when build has one — Anytone ScanList.CSV. */
  scanListsLayout?: ScanListsLayout;
  /** CHIRP flat-memory slots (blank slots have `channelId: null`). */
  channelMemorySlots?: ExportMemorySlot[];
  /** Resolved active APRS config for the single global row; null when none selected. */
  aprsConfiguration?: AprsConfiguration | null;
  /** All library Digital IDs; exports pick the default and channel overrides from these. */
  ownDigitalIds?: OwnDigitalId[];
}

/**
 * The build without the digital contacts that none of its channels and RX lists call. For a Write
 * that leaves the library's contacts out but must still reach everyone its channels do.
 */
export function withOnlyCalledContacts(assembled: AssembledBuild): AssembledBuild {
  const called = new Set<string>();
  const add = (ref: { kind: string; id: string } | null | undefined) => {
    if (ref?.kind === 'digitalContact') called.add(ref.id);
  };
  for (const channel of assembled.channels) {
    for (const profile of channel.entity.modeProfiles) {
      if ('contactRef' in profile) add(profile.contactRef);
      if ('destinationRef' in profile) add(profile.destinationRef);
    }
  }
  for (const list of assembled.rxGroupLists) for (const m of list.entity.members) add(m.ref);
  return {
    ...assembled,
    digitalContacts: assembled.digitalContacts.filter((row) => called.has(row.entity.id)),
  };
}

export interface AssembleOptions {
  /** Egress format id — defaults to the radio target's default compatible egress. */
  formatId?: string;
  /** Egress profile id — defaults to the radio target's default compatible egress. */
  profileId?: string;
}

/** Resolve the effective formatId/profileId for assemble output when not given via options. */
function resolveEgressIds(
  build: RadioBuild,
  options?: AssembleOptions,
): { formatId: string; profileId: string } {
  const fallback = resolveBuildDefaultEgress(build);
  const formatId = options?.formatId ?? fallback?.formatId;
  const profileId = options?.profileId ?? fallback?.profileId;
  if (!formatId || !profileId) {
    throw new Error(`No compatible egress found for radio target: ${build.radioTargetId}`);
  }
  return { formatId, profileId };
}

function zoneMap(library: LibrarySlice): Map<string, Zone> {
  return new Map(library.zones.map((z) => [z.id, z]));
}

function collectReferencedIds(channels: Channel[]): {
  talkGroupIds: Set<string>;
  digitalContactIds: Set<string>;
  analogContactIds: Set<string>;
  rxGroupListIds: Set<string>;
} {
  const talkGroupIds = new Set<string>();
  const digitalContactIds = new Set<string>();
  const analogContactIds = new Set<string>();
  const rxGroupListIds = new Set<string>();

  for (const channel of channels) {
    for (const profile of channel.modeProfiles) {
      if (profile.mode === 'dmr') {
        if (profile.contactRef?.kind === 'digitalContact') {
          digitalContactIds.add(profile.contactRef.id);
        }
        if (profile.contactRef?.kind === 'analogContact') {
          analogContactIds.add(profile.contactRef.id);
        }
        if (profile.contactRef?.kind === 'talkGroup') {
          talkGroupIds.add(profile.contactRef.id);
        }
        if (profile.rxGroupListId) {
          rxGroupListIds.add(profile.rxGroupListId);
        }
      }
      if (profile.mode === 'nxdn' || profile.mode === 'p25') {
        if (profile.contactRef?.kind === 'digitalContact') {
          digitalContactIds.add(profile.contactRef.id);
        }
        if (profile.contactRef?.kind === 'talkGroup') {
          talkGroupIds.add(profile.contactRef.id);
        }
        if (profile.rxGroupListId) {
          rxGroupListIds.add(profile.rxGroupListId);
        }
      }
      if (profile.mode === 'tetra') {
        if (profile.talkGroupRef?.kind === 'talkGroup') {
          talkGroupIds.add(profile.talkGroupRef.id);
        }
      }
      if (profile.mode === 'm17' && profile.destinationRef?.kind === 'digitalContact') {
        digitalContactIds.add(profile.destinationRef.id);
      }
    }
  }

  return { talkGroupIds, digitalContactIds, analogContactIds, rxGroupListIds };
}

function expandRefsFromRxLists(
  library: LibrarySlice,
  rxGroupListIds: Set<string>,
  talkGroupIds: Set<string>,
  digitalContactIds: Set<string>,
  analogContactIds: Set<string>,
): void {
  for (const listId of rxGroupListIds) {
    const list = library.rxGroupLists.find((r) => r.id === listId);
    if (!list) continue;
    for (const member of list.members) {
      switch (member.ref.kind) {
        case 'talkGroup':
          talkGroupIds.add(member.ref.id);
          break;
        case 'digitalContact':
          digitalContactIds.add(member.ref.id);
          break;
        case 'analogContact':
          analogContactIds.add(member.ref.id);
          break;
        default:
          break;
      }
    }
  }
}

function zoneGroupingSections(build: RadioBuild): ZoneGroupingLayout[] {
  return build.layout.sections.filter((s): s is ZoneGroupingLayout => s.kind === 'zoneGrouping');
}

function scanListsSections(build: RadioBuild): ScanListsLayout[] {
  return build.layout.sections.filter((s): s is ScanListsLayout => s.kind === 'scanLists');
}

function resolveChannelScanListWireName(
  channel: { scanListId?: string | null },
  scanListById: Map<string, AssembledScanList>,
): string {
  const scanListId = channel.scanListId?.trim();
  if (!scanListId) return 'None';
  return scanListById.get(scanListId)?.wireName ?? 'None';
}

function assembleScanLists(
  build: RadioBuild,
  library: LibrarySlice,
  exportedChannelIds: Set<string>,
): AssembledScanList[] {
  const layoutEntries = scanListsSections(build).flatMap((section) => section.scanLists);
  const sources =
    library.scanLists.length > 0
      ? library.scanLists.map((list) => ({
          id: list.id,
          name: list.name,
          channelIds: list.memberChannelIds,
        }))
      : layoutEntries;

  if (sources.length === 0) return [];

  const overrides = build.scanListOverrides ?? [];
  const assembled: AssembledScanList[] = [];

  for (const entry of sources) {
    if (isEntityExcluded(overrides, entry.id)) continue;
    const memberChannelIds = entry.channelIds.filter((id) => exportedChannelIds.has(id));
    if (memberChannelIds.length === 0 && !overrideByEntityId(overrides).has(entry.id)) {
      continue;
    }
    const wireNameOverride = overrideByEntityId(overrides).get(entry.id)?.wireName?.trim();
    assembled.push({
      scanListId: entry.id,
      wireName: resolveOverrideWireName(overrides, entry.id, entry.name),
      wireNameOverride,
      memberChannelIds,
    });
  }

  return assembled;
}

export { channelInAnyZoneMembership } from '@core/domain/zoneMembership.ts';

/** Channel ids that appear in at least one exporting standalone zone (nested flatten included). */
export function exportReachableChannelIds(build: RadioBuild, library: LibrarySlice): Set<string> {
  if (buildUsesFlatMemoryList(build)) {
    return new Set(chirpMemoryChannelIds(build, library));
  }

  const zonesById = zoneMap(library);
  const overrides = build.zoneOverrides;
  const ids = new Set<string>();
  const sections = zoneGroupingSections(build);

  const addFromZone = (zone: Zone) => {
    for (const channelId of resolveEffectiveZoneChannelIds(zone, library.zones)) {
      ids.add(channelId);
    }
  };

  if (sections.length > 0) {
    for (const section of sections) {
      for (const zoneEntry of section.zones) {
        if (isEntityExcluded(overrides, zoneEntry.id)) continue;
        const libraryZone = zonesById.get(zoneEntry.id);
        if (libraryZone && zoneExportsStandalone(libraryZone, overrides)) addFromZone(libraryZone);
      }
    }
  } else {
    for (const zone of library.zones) {
      if (isEntityExcluded(overrides, zone.id)) continue;
      if (zoneExportsStandalone(zone, overrides)) addFromZone(zone);
    }
  }

  return ids;
}

/** Channel ids linked via build zone layout and/or library zone membership. */
export function zoneLinkedChannelIds(build: RadioBuild, library: LibrarySlice): Set<string> {
  return exportReachableChannelIds(build, library);
}

function withExportInclusionDefaults(build: RadioBuild): RadioBuild {
  return {
    ...build,
    exportUnlinkedChannels: build.exportUnlinkedChannels ?? true,
    exportUnlinkedTalkGroups: build.exportUnlinkedTalkGroups ?? true,
    exportUnlinkedRxGroupLists: build.exportUnlinkedRxGroupLists ?? true,
    exportUnlinkedDigitalContacts: build.exportUnlinkedDigitalContacts ?? true,
    exportUnlinkedAnalogContacts: build.exportUnlinkedAnalogContacts ?? true,
  };
}

function assembleChannels(
  build: RadioBuild,
  library: LibrarySlice,
  formatId: string,
  profileId: string,
): AssembledChannel[] {
  const overrides = build.channelOverrides;
  /** Flat-memory radios only export the memory list — no “orphan” inclusion toggle. */
  const includeUnlinked = !buildUsesFlatMemoryList(build) && build.exportUnlinkedChannels !== false;
  const exportReachable = exportReachableChannelIds(build, library);
  const exportOptions = mergeExportOptions(build, formatId, { profileId }, library);
  const nameModeOverride = exportOptions.nameModeOverride as ChannelExportNameMode | undefined;
  const assembled: AssembledChannel[] = [];
  for (const entity of library.channels) {
    if (isEntityExcluded(overrides, entity.id)) continue;
    if (
      !channelEligibleForRadio(entity, build.radioTargetId, resolveChannelEligibilityOptions(build))
    )
      continue;
    const hasOverride = overrideByEntityId(overrides).has(entity.id);
    const reachable = exportReachable.has(entity.id);
    if (!reachable && !hasOverride) {
      if (!includeUnlinked || channelInAnyZoneMembership(entity.id, library)) continue;
    }
    const override = overrideByEntityId(overrides).get(entity.id);
    const wireNameOverride = override?.wireName?.trim();
    const { entity: projected } = projectChannelForRadioTarget(entity, build.radioTargetId);
    const generated = defaultChannelWireName(projected, { nameModeOverride });
    assembled.push({
      entity: projected,
      wireName: wireNameOverride ?? generated,
      wireNameOverride,
      scanInclusionOverride: override?.scanInclusion,
    });
  }
  return assembled;
}

function zoneExportsStandalone(zone: Zone, overrides: BuildEntityOverride[]): boolean {
  if (isEntityForceIncluded(overrides, zone.id)) return true;
  return zone.omitFromExport !== true;
}

function assembleZones(
  build: RadioBuild,
  library: LibrarySlice,
  exportedChannelIds: Set<string>,
): AssembledZone[] {
  const overrides = build.zoneOverrides;
  const sections = zoneGroupingSections(build);
  const layoutEntryById = new Map(
    sections.flatMap((section) => section.zones.map((entry) => [entry.id, entry] as const)),
  );

  const candidates = sortZonesByExportOrder(
    library.zones.filter(
      (zone) => !isEntityExcluded(overrides, zone.id) && zoneExportsStandalone(zone, overrides),
    ),
    overrides,
  );

  const assembled: AssembledZone[] = [];
  for (const libraryZone of candidates) {
    const layoutEntry = layoutEntryById.get(libraryZone.id);
    const effectiveIds = resolveEffectiveZoneChannelIds(libraryZone, library.zones);
    const memberChannelIds = (
      layoutEntry ? orderChannelIdsByLayoutHint(effectiveIds, layoutEntry.channelIds) : effectiveIds
    ).filter((id) => exportedChannelIds.has(id));
    if (memberChannelIds.length === 0 && !overrideByEntityId(overrides).has(libraryZone.id)) {
      continue;
    }
    const wireNameOverride = overrideByEntityId(overrides).get(libraryZone.id)?.wireName?.trim();
    assembled.push({
      zoneId: libraryZone.id,
      wireName: resolveOverrideWireName(overrides, libraryZone.id, libraryZone.name),
      wireNameOverride,
      memberChannelIds,
    });
  }
  return assembled;
}

function assembleEntityList<T extends { id: string; name: string }>(
  overrides: BuildEntityOverride[],
  libraryEntities: T[],
  candidateIds: Set<string>,
  includeUnlinkedLibrary: boolean,
): AssembledEntity<T>[] {
  const byId = new Map(libraryEntities.map((entity) => [entity.id, entity]));
  const overrideMap = overrideByEntityId(overrides);
  const ids = new Set(candidateIds);
  if (includeUnlinkedLibrary) {
    for (const entity of libraryEntities) {
      ids.add(entity.id);
    }
  }
  for (const row of overrides) {
    ids.add(row.libraryEntityId);
  }

  const assembled: AssembledEntity<T>[] = [];
  for (const entityId of ids) {
    if (isEntityExcluded(overrides, entityId)) continue;
    const entity = byId.get(entityId);
    if (!entity) continue;
    const referenced = candidateIds.has(entityId);
    const hasOverride = overrideMap.has(entityId);
    if (!referenced && !hasOverride && !includeUnlinkedLibrary) continue;
    const wireNameOverride = overrideMap.get(entityId)?.wireName?.trim();
    assembled.push({
      entity,
      wireName: resolveOverrideWireName(overrides, entity.id, entity.name),
      wireNameOverride,
    });
  }
  return assembled;
}

function resolveAprsConfiguration(library: LibrarySlice): AprsConfiguration | null {
  return library.aprsConfiguration ?? null;
}

export function aprsConfigurationWarnings(
  _build: RadioBuild,
  library: LibrarySlice,
  assembled: AssembledBuild,
): ExportWarning[] {
  const warnings: ExportWarning[] = [];
  const hasDigitalAprsChannel = library.channels.some(
    (channel) => channel.aprs?.reportType === 'digital',
  );
  if (hasDigitalAprsChannel && !assembled.aprsConfiguration) {
    pushGeneralWarning(
      warnings,
      'One or more channels have digital APRS reporting but no APRS configuration exists in the library',
      'APRS settings',
    );
  }
  return warnings;
}

/** Warnings when library channels are omitted for unsupported mode or frequency range. */
export function exportChannelEligibilityWarnings(
  build: RadioBuild,
  library: LibrarySlice,
): ExportWarning[] {
  const eligibleOptions = resolveChannelEligibilityOptions(build);
  const candidates = library.channels.filter(
    (channel) => !isEntityExcluded(build.channelOverrides, channel.id),
  );
  const warnings = formatChannelEligibilityWarning(
    listIneligibleChannels(build, candidates, eligibleOptions),
  );
  warnings.push(
    ...collectPartialModeDropWarnings(build.radioTargetId, candidates, eligibleOptions),
  );
  return warnings;
}

/** Warnings when orphan library entities are included in export. */
export function exportInclusionWarnings(
  build: RadioBuild,
  library: LibrarySlice,
  assembled: AssembledBuild,
): ExportWarning[] {
  const warnings: ExportWarning[] = [];
  const normalized = withExportInclusionDefaults(build);

  if (normalized.exportUnlinkedChannels !== false) {
    if (buildUsesFlatMemoryList(normalized)) {
      // Flat-memory assemble never includes channels outside the memory list.
    } else {
      const zoneLinked = zoneLinkedChannelIds(normalized, library);
      const unlinked = assembled.channels.filter((row) => !zoneLinked.has(row.entity.id));
      const orphanCount = unlinked.length;
      if (orphanCount > 0) {
        pushUnlinkedWarning(
          warnings,
          `Including ${orphanCount} channel(s) not linked to a zone`,
          unlinked.map(({ entity }) => ({ id: entity.id, label: channelDisplayLabel(entity) })),
        );
      }
    }
  }

  const channelEntities = assembled.channels.map((row) => row.entity);
  const refs = collectReferencedIds(channelEntities);
  expandRefsFromRxLists(
    library,
    refs.rxGroupListIds,
    refs.talkGroupIds,
    refs.digitalContactIds,
    refs.analogContactIds,
  );

  if (normalized.exportUnlinkedTalkGroups !== false) {
    const unlinked = assembled.talkGroups.filter((row) => !refs.talkGroupIds.has(row.entity.id));
    const orphanTgCount = unlinked.length;
    if (orphanTgCount > 0) {
      pushUnlinkedWarning(
        warnings,
        `Including ${orphanTgCount} talk group(s) not referenced by a channel`,
        unlinked.map(({ entity }) => ({ id: entity.id, label: entity.name })),
      );
    }
  }

  if (normalized.exportUnlinkedRxGroupLists !== false) {
    const unlinked = assembled.rxGroupLists.filter(
      (row) => !refs.rxGroupListIds.has(row.entity.id),
    );
    const orphanListCount = unlinked.length;
    if (orphanListCount > 0) {
      pushUnlinkedWarning(
        warnings,
        `Including ${orphanListCount} RX group list(s) not referenced by a channel`,
        unlinked.map(({ entity }) => ({ id: entity.id, label: entity.name })),
      );
    }
  }

  if (normalized.exportUnlinkedDigitalContacts !== false) {
    const unlinked = assembled.digitalContacts.filter(
      (row) => !refs.digitalContactIds.has(row.entity.id),
    );
    const orphanContactCount = unlinked.length;
    if (orphanContactCount > 0) {
      pushUnlinkedWarning(
        warnings,
        `Including ${orphanContactCount} digital contact(s) not referenced by a channel`,
        unlinked.map(({ entity }) => ({ id: entity.id, label: entity.name })),
      );
    }
  }

  if (normalized.exportUnlinkedAnalogContacts !== false) {
    const unlinked = assembled.analogContacts.filter(
      (row) => !refs.analogContactIds.has(row.entity.id),
    );
    const orphanContactCount = unlinked.length;
    if (orphanContactCount > 0) {
      pushUnlinkedWarning(
        warnings,
        `Including ${orphanContactCount} analog contact(s) not referenced by a channel`,
        unlinked.map(({ entity }) => ({ id: entity.id, label: entity.name })),
      );
    }
  }

  warnings.push(
    ...collectZoneFlattenWarnings(
      library.zones,
      assembled.zones.map((zone) => zone.zoneId),
    ),
  );

  warnings.push(...aprsConfigurationWarnings(build, library, assembled));

  warnings.push(...exportChannelEligibilityWarnings(build, library));

  return warnings;
}

/**
 * Combine library entities with build overrides and trait layout into an
 * export projection. Wire adapters serialise from this object — not raw rows.
 */
export function assemble(
  build: RadioBuild,
  library: LibrarySlice,
  options?: AssembleOptions,
): AssembledBuild {
  const { formatId, profileId } = resolveEgressIds(build, options);
  const migratedBase = migrateFormatBuild(build, library as Library);
  const migratedBuild = buildUsesFlatMemoryList(migratedBase)
    ? migrateFlatMemoryLayoutToOrderOrSlot(migratedBase, library)
    : migratedBase;
  const normalizedBuild = withSyncedZoneGrouping(
    withExportInclusionDefaults(migratedBuild),
    library,
  );
  const channels = assembleChannels(normalizedBuild, library, formatId, profileId);
  const exportedChannelIds = new Set(channels.map((c) => c.entity.id));
  const zones = assembleZones(normalizedBuild, library, exportedChannelIds);
  const scanLists = assembleScanLists(normalizedBuild, library, exportedChannelIds);
  const scanListById = new Map(scanLists.map((list) => [list.scanListId, list]));
  const channelsWithScanLists = channels.map((row) => ({
    ...row,
    scanListWireName: resolveChannelScanListWireName(row.entity, scanListById),
    orderOrSlot: overrideOrderOrSlot(normalizedBuild.channelOverrides, row.entity.id),
  }));

  const refs = collectReferencedIds(channelsWithScanLists.map((c) => c.entity));
  expandRefsFromRxLists(
    library,
    refs.rxGroupListIds,
    refs.talkGroupIds,
    refs.digitalContactIds,
    refs.analogContactIds,
  );

  for (const zone of zones) {
    for (const channelId of zone.memberChannelIds) {
      exportedChannelIds.add(channelId);
    }
  }

  const digitalContactIds = new Set(refs.digitalContactIds);
  const analogContactIds = new Set(refs.analogContactIds);
  for (const row of normalizedBuild.contactOverrides) {
    if (library.digitalContacts.some((contact) => contact.id === row.libraryEntityId)) {
      digitalContactIds.add(row.libraryEntityId);
    }
    if (library.analogContacts.some((contact) => contact.id === row.libraryEntityId)) {
      analogContactIds.add(row.libraryEntityId);
    }
  }

  return {
    buildId: normalizedBuild.id,
    formatId,
    profileId,
    buildName: normalizedBuild.name,
    channels: channelsWithScanLists,
    zones,
    scanLists,
    talkGroups: assembleEntityList(
      normalizedBuild.talkGroupOverrides,
      library.talkGroups,
      refs.talkGroupIds,
      normalizedBuild.exportUnlinkedTalkGroups !== false,
    ),
    digitalContacts: assembleEntityList(
      normalizedBuild.contactOverrides,
      library.digitalContacts,
      digitalContactIds,
      normalizedBuild.exportUnlinkedDigitalContacts !== false,
    ),
    analogContacts: assembleEntityList(
      normalizedBuild.contactOverrides,
      library.analogContacts,
      analogContactIds,
      normalizedBuild.exportUnlinkedAnalogContacts !== false,
    ),
    rxGroupLists: assembleEntityList(
      normalizedBuild.rxGroupListOverrides,
      library.rxGroupLists,
      refs.rxGroupListIds,
      normalizedBuild.exportUnlinkedRxGroupLists !== false,
    ),
    channelMemorySlots: buildUsesFlatMemoryList(normalizedBuild)
      ? resolveChirpChannelMemorySlots(normalizedBuild, library)
      : undefined,
    zoneGrouping: zoneGroupingSections(normalizedBuild)[0],
    scanListsLayout: scanListsSections(normalizedBuild)[0],
    aprsConfiguration: resolveAprsConfiguration(library),
    ownDigitalIds: library.ownDigitalIds ?? [],
  };
}
