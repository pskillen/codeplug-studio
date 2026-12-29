import { DEFAULT_CHANNEL_BEHAVIOUR_OVERRIDES } from '@core/models/channelBehaviourDefaults.ts';
import type { Channel } from '@core/models/library.ts';
import type { AssembledBuild } from '@core/services/assemble.ts';
import type { CpsExportOptions } from '@core/import-export/types.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import { withTalkGroupWireNameLimits } from '@core/import-export/channelExpansion/talkGroupWireNames.ts';
import {
  overridesFromAssembledWireNames,
  resolveWireNamesFromOptions,
} from '@core/services/resolveWireNamesCore.ts';
import { pushWireNameResolutionWarning } from '@core/import-export/channelExpansion/wireNameWarning.ts';
import {
  deriveZoneDerivedScanLists,
  ensureDm32ScanCsvFloor,
} from '@core/import-export/formats/dm32/zoneDerivedScanLists/derive.ts';
import { formatCsv } from './csvWrite.ts';
import {
  CHANNEL_HEADERS,
  CONTACT_COL,
  CONTACT_HEADERS,
  DMR_ID_COL,
  DMR_ID_HEADERS,
  DTMF_CONTACT_COL,
  DTMF_CONTACT_HEADERS,
  DM32_DMR_ID_FILE_NAME,
  DM32_EXPORT_FILE_NAMES,
  RX_GROUP_LIST_COL,
  RX_GROUP_LIST_HEADERS,
  SCAN_HEADERS,
  TALKGROUP_COL,
  TALKGROUP_HEADERS,
  ZONE_COL,
  ZONE_HEADERS,
  type Dm32ExportFileName,
} from './columns.ts';
import { buildDm32AprsGuide, DM32_APRS_GUIDE_FILE_NAME, hasDm32AprsGuide } from './aprsGuide.ts';
import {
  expandAllDm32ChannelsForExport,
  expandDm32ZoneMemberWireNames,
  dm32ChannelExpansionById,
  type ExpandedDm32ChannelRow,
} from './channelExpansion.ts';
import { serialiseDm32ChannelRow } from './channelWire.ts';
import { buildDm32TalkGroupWireNameMap, rxGroupListExportMemberNames } from './listWire.ts';
import { DEFAULT_DM32_PROFILE_ID, getDm32Profile } from './profiles.ts';
import type { SyntheticScanCarrier } from '@core/import-export/formats/dm32/zoneDerivedScanLists/derive.ts';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';

export type Dm32ExportFiles = Record<Dm32ExportFileName, string> & {
  [DM32_APRS_GUIDE_FILE_NAME]?: string;
  [DM32_DMR_ID_FILE_NAME]?: string;
};

function padRow(headers: string[], values: Record<string, string>): string[] {
  return headers.map((h) => values[h] ?? '');
}

function carrierChannelEntity(carrier: SyntheticScanCarrier, template: Channel): Channel {
  return {
    ...template,
    // Not the first channel's own settings: a carrier has none, so it follows build, then library.
    // Its FM profile below stores no squelch mode, which reads as default too.
    ...DEFAULT_CHANNEL_BEHAVIOUR_OVERRIDES,
    id: `scan-carrier:${carrier.zoneId}`,
    name: carrier.wireName,
    rxFrequency: carrier.frequencyHz,
    txFrequency: carrier.frequencyHz,
    modeProfiles: [
      { mode: 'fm', squelch: null, rxTone: 'none', txTone: 'none', bandwidthKHz: 12.5 },
    ],
  };
}

function carrierExpandedRow(carrier: SyntheticScanCarrier): ExpandedDm32ChannelRow {
  return {
    sourceChannelId: `scan-carrier:${carrier.zoneId}`,
    key: `scan-carrier:${carrier.zoneId}`,
    wireName: carrier.wireName,
    mode: 'fm',
    modeProfile: {
      mode: 'fm',
      squelch: null,
      rxTone: 'none',
      txTone: 'none',
      bandwidthKHz: 12.5,
    },
    txContactRef: null,
    rxGroupListId: null,
    rowKind: 'lean',
  };
}

function serialiseScanCsv(scanExport: ReturnType<typeof deriveZoneDerivedScanLists>): string {
  const rows = scanExport.scanRows.map((row) => padRow(SCAN_HEADERS, row.values));
  return formatCsv(SCAN_HEADERS, rows);
}

export interface Dm32SerialiseContext {
  assembled: AssembledBuild;
  library: LibrarySlice;
  talkGroupWireNames: ReturnType<typeof buildDm32TalkGroupWireNameMap>;
  expansionByChannelId: ReturnType<typeof dm32ChannelExpansionById>;
  expandedChannels: ReturnType<typeof expandAllDm32ChannelsForExport>;
  zoneWireNames: Map<string, string>;
  rxGroupListWireNames: Map<string, string>;
}

function buildListWireMaps(
  exportAssembled: AssembledBuild,
  library: LibrarySlice,
  options: CpsExportOptions | undefined,
  warnings: ExportWarning[],
): { zoneWireNames: Map<string, string>; rxGroupListWireNames: Map<string, string> } {
  const profileId = options?.profileId ?? exportAssembled.profileId ?? DEFAULT_DM32_PROFILE_ID;
  const mergedOptions = { ...options, profileId };

  const zoneWireNames = new Map<string, string>();
  for (const resolution of resolveWireNamesFromOptions({
    library,
    entityKind: 'zone',
    formatId: 'dm32',
    profileId,
    options: mergedOptions,
    overrides: overridesFromAssembledWireNames(exportAssembled.zones, (row) => row.zoneId),
  })) {
    zoneWireNames.set(resolution.libraryEntityId, resolution.effective);
    pushWireNameResolutionWarning(warnings, {
      entityKind: 'Zone',
      remediation: resolution.remediation,
      entityId: resolution.libraryEntityId,
      collision: resolution.collision,
      original: resolution.override ?? resolution.libraryName,
      exported: resolution.effective,
      limit: resolution.limit,
      profileId,
    });
  }

  const rxGroupListWireNames = new Map<string, string>();
  for (const resolution of resolveWireNamesFromOptions({
    library,
    entityKind: 'rxGroupList',
    formatId: 'dm32',
    profileId,
    options: mergedOptions,
    overrides: overridesFromAssembledWireNames(
      exportAssembled.rxGroupLists,
      (row) => row.entity.id,
    ),
  })) {
    rxGroupListWireNames.set(resolution.libraryEntityId, resolution.effective);
    pushWireNameResolutionWarning(warnings, {
      entityKind: 'RX group list',
      remediation: resolution.remediation,
      entityId: resolution.libraryEntityId,
      collision: resolution.collision,
      original: resolution.override ?? resolution.libraryName,
      exported: resolution.effective,
      limit: resolution.limit,
      profileId,
    });
  }

  return { zoneWireNames, rxGroupListWireNames };
}

export function buildSerialiseContext(
  assembled: AssembledBuild,
  library: LibrarySlice,
  options?: CpsExportOptions,
  warnings: ExportWarning[] = [],
): Dm32SerialiseContext {
  const exportAssembled = withTalkGroupWireNameLimits(assembled, options, warnings);
  const talkGroupWireNames = buildDm32TalkGroupWireNameMap(exportAssembled, options, warnings);
  const expandedChannels = expandAllDm32ChannelsForExport(
    exportAssembled,
    library,
    options,
    warnings,
  );
  const expansionByChannelId = dm32ChannelExpansionById(expandedChannels);
  const { zoneWireNames, rxGroupListWireNames } = buildListWireMaps(
    exportAssembled,
    library,
    options,
    warnings,
  );
  return {
    assembled: exportAssembled,
    library,
    talkGroupWireNames,
    expansionByChannelId,
    expandedChannels,
    zoneWireNames,
    rxGroupListWireNames,
  };
}

export function serialiseChannels(
  assembled: AssembledBuild,
  library: LibrarySlice,
  options?: CpsExportOptions,
  warnings: ExportWarning[] = [],
  scanListByWireName?: Map<string, string>,
): string {
  const profileId = options?.profileId ?? assembled.profileId ?? DEFAULT_DM32_PROFILE_ID;
  const ctx = buildSerialiseContext(assembled, library, options, warnings);
  const channelById = new Map(assembled.channels.map((row) => [row.entity.id, row.entity]));
  const rows = ctx.expandedChannels.map((row, i) => {
    const source = channelById.get(row.sourceChannelId);
    if (!source) throw new Error(`Missing source channel ${row.sourceChannelId}`);
    const scanList = scanListByWireName?.get(row.wireName) ?? 'None';
    return padRow(
      CHANNEL_HEADERS,
      serialiseDm32ChannelRow(
        row,
        source,
        ctx.assembled,
        profileId,
        i + 1,
        ctx.talkGroupWireNames,
        options,
        scanList,
      ),
    );
  });
  return formatCsv(CHANNEL_HEADERS, rows);
}

export function serialiseZones(
  assembled: AssembledBuild,
  library: LibrarySlice,
  options?: CpsExportOptions,
  warnings: ExportWarning[] = [],
): string {
  const ctx = buildSerialiseContext(assembled, library, options, warnings);
  const rows = assembled.zones.map((zone, i) => {
    const memberNames = expandDm32ZoneMemberWireNames(
      zone.memberChannelIds,
      ctx.expansionByChannelId,
    );
    return padRow(ZONE_HEADERS, {
      [ZONE_COL.number]: String(i + 1),
      [ZONE_COL.name]: ctx.zoneWireNames.get(zone.zoneId) ?? zone.wireName,
      [ZONE_COL.members]: memberNames.join('|'),
    });
  });
  return formatCsv(ZONE_HEADERS, rows);
}

export function serialiseTalkGroups(
  assembled: AssembledBuild,
  options?: CpsExportOptions,
  warnings: ExportWarning[] = [],
): string {
  const talkGroupWireNames = buildDm32TalkGroupWireNameMap(
    withTalkGroupWireNameLimits(assembled, options, warnings),
    options,
    warnings,
  );
  const rows = assembled.talkGroups.map((tg, i) =>
    padRow(TALKGROUP_HEADERS, {
      [TALKGROUP_COL.number]: String(i + 1),
      [TALKGROUP_COL.name]: talkGroupWireNames.get(tg.entity.id) ?? tg.wireName,
      [TALKGROUP_COL.id]: String(tg.entity.digitalId),
      [TALKGROUP_COL.type]: 'Group Call',
    }),
  );
  return formatCsv(TALKGROUP_HEADERS, rows);
}

export function serialiseDmrContacts(assembled: AssembledBuild): string {
  const rows = assembled.digitalContacts.map((contact, i) =>
    padRow(CONTACT_HEADERS, {
      [CONTACT_COL.number]: String(i + 1),
      [CONTACT_COL.id]: String(contact.entity.digitalId),
      // Unmodelled — always empty (Studio does not use CPS Repeater on contacts).
      [CONTACT_COL.repeater]: '',
      [CONTACT_COL.name]: contact.wireName,
      [CONTACT_COL.city]: contact.entity.city,
      [CONTACT_COL.province]: contact.entity.state,
      [CONTACT_COL.country]: contact.entity.country,
      [CONTACT_COL.remark]: contact.entity.remarks,
      // Private-call file — Group Call lives in Talkgroups.csv.
      [CONTACT_COL.type]: 'Private Call',
      // Alert Call unused in Studio — always off.
      [CONTACT_COL.alertCall]: '0',
    }),
  );
  return formatCsv(CONTACT_HEADERS, rows);
}

export function serialiseDm32RadioIds(
  radioIds: readonly { dmrId: number; name: string }[],
): string {
  const rows = radioIds.map((entry, index) =>
    padRow(DMR_ID_HEADERS, {
      [DMR_ID_COL.number]: String(index + 1),
      [DMR_ID_COL.radioId]: String(entry.dmrId),
      [DMR_ID_COL.radioName]: entry.name,
    }),
  );
  return formatCsv(DMR_ID_HEADERS, rows);
}

export function serialiseDtmfContacts(assembled: AssembledBuild): string {
  const rows = assembled.analogContacts.map((contact, i) =>
    padRow(DTMF_CONTACT_HEADERS, {
      [DTMF_CONTACT_COL.number]: String(i + 1),
      [DTMF_CONTACT_COL.name]: contact.wireName,
      [DTMF_CONTACT_COL.id]: contact.entity.code,
    }),
  );
  return formatCsv(DTMF_CONTACT_HEADERS, rows);
}

export function serialiseRxGroupLists(
  assembled: AssembledBuild,
  options?: CpsExportOptions,
  warnings: ExportWarning[] = [],
  library: LibrarySlice = {
    channels: [],
    zones: [],
    talkGroups: [],
    digitalContacts: [],
    analogContacts: [],
    rxGroupLists: [],
    scanLists: [],
  },
): string {
  const ctx = buildSerialiseContext(assembled, library, options, warnings);
  const profile = getDm32Profile(
    options?.profileId ?? assembled.profileId ?? DEFAULT_DM32_PROFILE_ID,
  );
  const rxLists = assembled.rxGroupLists.slice(0, profile.maxRxGroupLists);
  const rows = rxLists.map((list, i) =>
    padRow(RX_GROUP_LIST_HEADERS, {
      [RX_GROUP_LIST_COL.number]: String(i + 1),
      [RX_GROUP_LIST_COL.name]: ctx.rxGroupListWireNames.get(list.entity.id) ?? list.wireName,
      [RX_GROUP_LIST_COL.members]: rxGroupListExportMemberNames(
        ctx.assembled,
        list.entity.id,
        ctx.talkGroupWireNames,
      ).join('|'),
    }),
  );
  return formatCsv(RX_GROUP_LIST_HEADERS, rows);
}

export function serialiseDm32Files(
  assembled: AssembledBuild,
  library: LibrarySlice,
  options?: CpsExportOptions,
  warnings: ExportWarning[] = [],
): Dm32ExportFiles {
  const ctxWarnings = warnings;
  const exportAssembled = withTalkGroupWireNameLimits(assembled, options, ctxWarnings);
  const talkGroupWireNames = buildDm32TalkGroupWireNameMap(exportAssembled, options, ctxWarnings);
  const expandedChannels = expandAllDm32ChannelsForExport(
    exportAssembled,
    library,
    options,
    ctxWarnings,
  );
  const expansionByChannelId = dm32ChannelExpansionById(expandedChannels);

  const scanExport = ensureDm32ScanCsvFloor(
    deriveZoneDerivedScanLists(
      exportAssembled,
      library,
      expansionByChannelId,
      options,
      ctxWarnings,
    ),
    expandedChannels[0]?.wireName,
  );

  const templateChannel = library.channels[0] ?? exportAssembled.channels[0]?.entity;
  const carrierRows: ExpandedDm32ChannelRow[] = [];
  const carrierChannels = new Map<string, Channel>();
  if (templateChannel) {
    for (const carrier of scanExport.carriers) {
      carrierRows.push(carrierExpandedRow(carrier));
      carrierChannels.set(
        carrierExpandedRow(carrier).sourceChannelId,
        carrierChannelEntity(carrier, templateChannel),
      );
    }
  }

  const allExpandedRows = [...expandedChannels, ...carrierRows];
  const channelEntityById = new Map(
    exportAssembled.channels.map((row) => [row.entity.id, row.entity]),
  );
  for (const [id, channel] of carrierChannels) {
    channelEntityById.set(id, channel);
  }

  const profileId = options?.profileId ?? exportAssembled.profileId ?? DEFAULT_DM32_PROFILE_ID;
  const { zoneWireNames } = buildListWireMaps(exportAssembled, library, options, ctxWarnings);

  const channelRows = allExpandedRows.map((row, i) => {
    const source = channelEntityById.get(row.sourceChannelId);
    if (!source) throw new Error(`Missing source channel ${row.sourceChannelId}`);
    const scanList = scanExport.scanListByChannelWireName.get(row.wireName) ?? 'None';
    const enableAutoScan = scanList !== 'None' && row.sourceChannelId.startsWith('scan-carrier:');
    return padRow(
      CHANNEL_HEADERS,
      serialiseDm32ChannelRow(
        row,
        source,
        exportAssembled,
        profileId,
        i + 1,
        talkGroupWireNames,
        options,
        scanList,
        enableAutoScan,
      ),
    );
  });

  const zoneRows = exportAssembled.zones.map((zone, i) => {
    let memberNames = expandDm32ZoneMemberWireNames(zone.memberChannelIds, expansionByChannelId);
    const carrierPrepend = scanExport.carrierPrependByZoneId.get(zone.zoneId);
    if (carrierPrepend) {
      memberNames = [carrierPrepend, ...memberNames];
    }
    return padRow(ZONE_HEADERS, {
      [ZONE_COL.number]: String(i + 1),
      [ZONE_COL.name]: zoneWireNames.get(zone.zoneId) ?? zone.wireName,
      [ZONE_COL.members]: memberNames.join('|'),
    });
  });

  const files: Dm32ExportFiles = {
    'Channels.csv': formatCsv(CHANNEL_HEADERS, channelRows),
    'Zones.csv': formatCsv(ZONE_HEADERS, zoneRows),
    'Talkgroups.csv': serialiseTalkGroups(exportAssembled, options, ctxWarnings),
    'Contacts.csv': serialiseDmrContacts(exportAssembled),
    'RXGroupLists.csv': serialiseRxGroupLists(exportAssembled, options, ctxWarnings, library),
    'DTMFContacts.csv': serialiseDtmfContacts(exportAssembled),
    'Scan.csv': serialiseScanCsv(scanExport),
  };

  const dm32RadioIds = options?.directoryProjection?.dualBank?.dm32RadioIds;
  if (options?.directoryProjection?.dualBank?.includeDm32RadioIdFile) {
    files[DM32_DMR_ID_FILE_NAME] = serialiseDm32RadioIds(dm32RadioIds ?? []);
  }

  const aprsGuide = buildDm32AprsGuide(exportAssembled);
  if (aprsGuide) {
    files[DM32_APRS_GUIDE_FILE_NAME] = aprsGuide.markdown;
  }

  return files;
}

export function resolveDm32ExportFileNames(
  assembled: AssembledBuild,
  options?: CpsExportOptions,
): string[] {
  const names: string[] = [...DM32_EXPORT_FILE_NAMES];
  if (options?.directoryProjection?.dualBank?.includeDm32RadioIdFile) {
    names.push(DM32_DMR_ID_FILE_NAME);
  }
  if (hasDm32AprsGuide(assembled)) {
    names.push(DM32_APRS_GUIDE_FILE_NAME);
  }
  return names;
}

export { DM32_EXPORT_FILE_NAMES, DM32_APRS_GUIDE_FILE_NAME, DM32_DMR_ID_FILE_NAME };
