/**
 * AT-D890UV backup region roles — restorable vs inspect-only.
 *
 * Write-codeplug still treats optional settings / alarm as Read-only (never encoded
 * from a build). Restore **does** replay optional settings and APRS onto a fresh live
 * erase-unit read. LocalInfo, alarm forensics, unnamed leftover, and the family
 * safe-skip address are never restored.
 *
 * The settings unit (`0x03500000`) is wiped and re-defaulted by a frequency-range change.
 * Every extent the firmware keeps across a settings save has a span here, so a backup taken
 * before the change can bring it back. VFO A/B (channel slots 4000/4001) nest inside
 * `channel-data`; the shortest span wins for their addresses.
 */

import { AT_D890UV_LIMITS } from '@core/radios/anytone/at-d890uv/limits.ts';
import type { RadioBackupRegionRole } from '../../backup/types.ts';
import {
  AT_D890_LIMITS,
  AT_D890_NXDN,
  AT_D890_NXDN_LIST_DATA_MAX_BYTES,
  AT_D890_NXDN_LIST_ORDER_MAX_BYTES,
  AT_D890_NXDN_LIST_SET_SPAN_BYTES,
  AT_D890_NXDN_RX_GROUP_DATA_MAX_BYTES,
  AT_D890_NXDN_SETTINGS,
  AT_D890_SAFE_SKIP_WRITE_ADDR,
  D890_MAP,
} from './constants.ts';

export interface AtD890BackupRegionSpan {
  id: string;
  label: string;
  start: number;
  length: number;
  restoreRole: RadioBackupRegionRole;
}

function bitmapSlots(setBytes: number): number {
  return setBytes * 8;
}

const ZONE_SLOTS = bitmapSlots(AT_D890_LIMITS.ZONE_SET_BYTES);
const SCAN_SLOTS = bitmapSlots(AT_D890_LIMITS.SCAN_LIST_SET_BYTES);
const RADIO_ID_SLOTS = bitmapSlots(AT_D890_LIMITS.RADIO_ID_SET_BYTES);
const RX_GROUP_SLOTS = bitmapSlots(AT_D890_LIMITS.RX_GROUP_SET_BYTES);

/** One restorable extent per bank. A single span across the pitch would archive the gaps. */
function scanListDataBackupSpans(): AtD890BackupRegionSpan[] {
  const bankCount = SCAN_SLOTS / D890_MAP.ScanListBankSize;
  const bankLength = D890_MAP.ScanListBankSize * D890_MAP.ScanListStride;
  return Array.from({ length: bankCount }, (_, bankIndex) => ({
    id: `scan-list-data.bank${bankIndex}`,
    label: 'Scan lists',
    start: D890_MAP.ScanListData + bankIndex * D890_MAP.ScanListBankPitch,
    length: bankLength,
    restoreRole: 'restorable' as const,
  }));
}

/**
 * Named spans derived from `D890_MAP` / sparse download stages.
 * Inspect-only: LocalInfo, alarm, leftover. Restorable: codeplug-shaped banks
 * including optional settings and APRS.
 */
export const AT_D890_BACKUP_REGION_SPANS: readonly AtD890BackupRegionSpan[] = [
  {
    id: 'local-info',
    label: 'LocalInfo',
    start: D890_MAP.LocalInfo,
    length: D890_MAP.LocalInfoLength,
    restoreRole: 'inspect-only',
  },
  {
    id: 'alarm-bitmap',
    label: 'Alarm bitmap',
    start: D890_MAP.AlarmBitmap,
    length: D890_MAP.AlarmBitmapLength,
    restoreRole: 'inspect-only',
  },
  {
    id: 'alarm-data',
    label: 'Alarm data',
    start: D890_MAP.AlarmData,
    length: D890_MAP.AlarmDataLength,
    restoreRole: 'inspect-only',
  },
  {
    id: 'optional-settings-main',
    label: 'Optional settings (main)',
    start: D890_MAP.OptionalSettingsMain,
    length: D890_MAP.OptionalSettingsMainLength,
    restoreRole: 'restorable',
  },
  {
    id: 'optional-settings-ext',
    label: 'Optional settings (ext)',
    start: D890_MAP.OptionalSettingsExt,
    length: D890_MAP.OptionalSettingsExtLength,
    restoreRole: 'restorable',
  },
  {
    id: 'optional-settings-aprs',
    label: 'Optional settings (GPS info)',
    start: D890_MAP.OptionalSettingsAprs,
    length: D890_MAP.OptionalSettingsAprsLength,
    restoreRole: 'restorable',
  },
  {
    id: 'aprs-config',
    label: 'APRS config',
    start: D890_MAP.AprsConfigMain,
    length: D890_MAP.AprsConfigMainLength,
    restoreRole: 'restorable',
  },
  {
    id: 'aprs-receive-filters',
    label: 'APRS receive filters',
    start: D890_MAP.AprsReceiveFilters,
    length: D890_MAP.AprsReceiveFiltersLength,
    restoreRole: 'restorable',
  },
  {
    id: 'settings-store',
    label: 'Settings store (MM9PDY)',
    start: D890_MAP.SettingsStore,
    length: D890_MAP.SettingsStoreLength,
    restoreRole: 'restorable',
  },
  {
    id: 'dtmf-list',
    label: 'DTMF list',
    start: D890_MAP.DtmfList,
    length: D890_MAP.DtmfListLength,
    restoreRole: 'restorable',
  },
  {
    id: 'optional-settings-ext-tail',
    label: 'Optional settings (ext tail)',
    start: D890_MAP.OptionalSettingsExtTail,
    length: D890_MAP.OptionalSettingsExtTailLength,
    restoreRole: 'restorable',
  },
  {
    id: 'aprs-text-tail',
    label: 'APRS text (tail)',
    start: D890_MAP.AprsTextTail,
    length: D890_MAP.AprsTextTailLength,
    restoreRole: 'restorable',
  },
  {
    id: 'gps-info-tail',
    label: 'GPS info (tail)',
    start: D890_MAP.GpsInfoTail,
    length: D890_MAP.GpsInfoTailLength,
    restoreRole: 'restorable',
  },
  {
    id: 'gps-zone-switch',
    label: 'GPS zone switch',
    start: D890_MAP.GpsZoneSwitch,
    length: D890_MAP.GpsZoneSwitchLength,
    restoreRole: 'restorable',
  },
  {
    id: 'aprs-beacon-names',
    label: 'APRS beacon names',
    start: D890_MAP.AprsBeaconNames,
    length: D890_MAP.AprsBeaconNamesLength,
    restoreRole: 'restorable',
  },
  {
    id: 'channel-set',
    label: 'Channels (bitmap)',
    start: D890_MAP.ChannelSet,
    length: AT_D890_LIMITS.CHANNEL_SET_BYTES,
    restoreRole: 'restorable',
  },
  {
    id: 'channel-data',
    label: 'Channels',
    start: D890_MAP.ChannelData,
    length: D890_MAP.ChannelDataBlockCount * D890_MAP.ChannelDataBlockOffset,
    restoreRole: 'restorable',
  },
  {
    id: 'vfo-channels',
    label: 'VFO A/B',
    start: D890_MAP.VfoChannels,
    length: D890_MAP.VfoChannelsLength,
    restoreRole: 'restorable',
  },
  {
    id: 'zone-set',
    label: 'Zones (bitmap)',
    start: D890_MAP.ZoneSet,
    length: AT_D890_LIMITS.ZONE_SET_BYTES,
    restoreRole: 'restorable',
  },
  {
    id: 'zone-hide',
    label: 'Zone hide',
    start: D890_MAP.ZoneHide,
    length: AT_D890_LIMITS.ZONE_SET_BYTES,
    restoreRole: 'restorable',
  },
  {
    id: 'zone-names',
    label: 'Zone names',
    start: D890_MAP.ZonesName,
    length: D890_MAP.ZoneDataOffset * ZONE_SLOTS,
    restoreRole: 'restorable',
  },
  {
    id: 'zone-channels',
    label: 'Zone members',
    start: D890_MAP.ZoneChannels,
    length: D890_MAP.ZoneChannelsStride * ZONE_SLOTS,
    restoreRole: 'restorable',
  },
  {
    id: 'zone-a-channel',
    label: 'Zone A channel',
    start: D890_MAP.ZoneAChannel,
    length: D890_MAP.ZoneTableBytes,
    restoreRole: 'restorable',
  },
  {
    id: 'zone-b-channel',
    label: 'Zone B channel',
    start: D890_MAP.ZoneBChannel,
    length: D890_MAP.ZoneTableBytes,
    restoreRole: 'restorable',
  },
  {
    id: 'scan-list-set',
    label: 'Scan lists (bitmap)',
    start: D890_MAP.ScanListSet,
    length: AT_D890_LIMITS.SCAN_LIST_SET_BYTES,
    restoreRole: 'restorable',
  },
  ...scanListDataBackupSpans(),
  {
    id: 'talkgroup-set',
    label: 'Talk groups (bitmap)',
    start: D890_MAP.TalkgroupSet,
    length: AT_D890_LIMITS.TALKGROUP_SET_BYTES,
    restoreRole: 'restorable',
  },
  {
    id: 'talkgroup-data',
    label: 'Talk groups',
    start: D890_MAP.TalkgroupData,
    length: D890_MAP.TalkgroupOrder - D890_MAP.TalkgroupData,
    restoreRole: 'restorable',
  },
  {
    id: 'talkgroup-order',
    label: 'Talk group order',
    start: D890_MAP.TalkgroupOrder,
    length: D890_MAP.TalkgroupOrderLength,
    restoreRole: 'restorable',
  },
  {
    id: 'talkgroup-position',
    label: 'Talk group count',
    start: D890_MAP.TalkgroupPosition,
    length: AT_D890UV_LIMITS.TALK_GROUPS_MAX * 4,
    restoreRole: 'restorable',
  },
  {
    id: 'rx-group-set',
    label: 'RX lists (bitmap)',
    start: D890_MAP.ReceiveGroupSet,
    length: AT_D890_LIMITS.RX_GROUP_SET_BYTES,
    restoreRole: 'restorable',
  },
  {
    id: 'rx-group-data',
    label: 'RX lists',
    start: D890_MAP.ReceiveGroupData,
    length: D890_MAP.ReceiveGroupStride * RX_GROUP_SLOTS,
    restoreRole: 'restorable',
  },
  // NXDN talk groups and contacts: one list in four units (index, inverted set, records, order).
  // Backed up, but inspect-only: the list sits above the virtual map (`AT_D890_MAP_SIZE`), which
  // the restore image does not cover yet. The NXDN RX group lists (below) are inspect-only too:
  // their members are slots in that list, so restoring them without it would point the members at
  // the wrong entries. Both become restorable together when the list does.
  {
    id: 'nxdn-list-index',
    label: 'NXDN contacts and talk groups (index)',
    start: AT_D890_NXDN.ListIndex,
    length: AT_D890_NXDN.ListIndexBytes,
    restoreRole: 'inspect-only',
  },
  {
    id: 'nxdn-list-set',
    label: 'NXDN contacts and talk groups (bitmap)',
    start: AT_D890_NXDN.ListSet,
    length: AT_D890_NXDN_LIST_SET_SPAN_BYTES,
    restoreRole: 'inspect-only',
  },
  {
    id: 'nxdn-list-data',
    label: 'NXDN contacts and talk groups',
    start: AT_D890_NXDN.ListData,
    length: AT_D890_NXDN_LIST_DATA_MAX_BYTES,
    restoreRole: 'inspect-only',
  },
  {
    id: 'nxdn-list-order',
    label: 'NXDN contacts and talk groups (order)',
    start: AT_D890_NXDN.ListOrder,
    length: AT_D890_NXDN_LIST_ORDER_MAX_BYTES,
    restoreRole: 'inspect-only',
  },
  {
    id: 'nxdn-rx-group-data',
    label: 'NXDN RX group lists',
    start: AT_D890_NXDN.RxGroupData,
    length: AT_D890_NXDN_RX_GROUP_DATA_MAX_BYTES,
    restoreRole: 'inspect-only',
  },
  {
    id: 'nxdn-rx-group-set',
    label: 'NXDN RX group lists (bitmap)',
    start: AT_D890_NXDN.RxGroupSet,
    length: AT_D890_NXDN.RxGroupSetBytes,
    restoreRole: 'inspect-only',
  },
  // NXDN settings block (own ID, station ID, the other NX settings). Backed up for inspection;
  // Restore does not write it (MM9PDY Write changes only the own ID there, on its own RMW).
  {
    id: 'nxdn-settings',
    label: 'NXDN settings (own ID)',
    start: AT_D890_NXDN_SETTINGS.Address,
    length: AT_D890_NXDN_SETTINGS.Bytes,
    restoreRole: 'inspect-only',
  },
  {
    id: 'radio-id-set',
    label: 'Radio IDs (bitmap)',
    start: D890_MAP.RadioIdSet,
    length: AT_D890_LIMITS.RADIO_ID_SET_BYTES,
    restoreRole: 'restorable',
  },
  {
    id: 'radio-id-data',
    label: 'Radio IDs',
    start: D890_MAP.RadioIdData,
    length: D890_MAP.RadioIdStride * RADIO_ID_SLOTS,
    restoreRole: 'restorable',
  },
  {
    id: 'master-id',
    label: 'Master radio ID',
    start: D890_MAP.MasterIdData,
    length: D890_MAP.MasterIdLength,
    restoreRole: 'restorable',
  },
  {
    id: 'am-air-set',
    label: 'AM airband (bitmap)',
    start: D890_MAP.AmAirSet,
    length: D890_MAP.AmAirSetLength,
    restoreRole: 'restorable',
  },
  {
    id: 'am-air-data',
    label: 'AM airband',
    start: D890_MAP.AmAirData,
    length: D890_MAP.AmAirDataStride * D890_MAP.AmAirCount,
    restoreRole: 'restorable',
  },
  {
    id: 'am-air-vfo',
    label: 'AM airband VFO',
    start: D890_MAP.AmAirVfo,
    length: D890_MAP.AmAirVfoLength,
    restoreRole: 'restorable',
  },
  {
    id: 'am-zone-set',
    label: 'AM zones (bitmap)',
    start: D890_MAP.AmZoneSet,
    length: D890_MAP.AmZoneSetLength,
    restoreRole: 'restorable',
  },
  {
    id: 'am-zone-a-channel',
    label: 'AM zone A channel',
    start: D890_MAP.AmZoneAChannel,
    length: D890_MAP.AmZoneAChannelLength,
    restoreRole: 'restorable',
  },
  {
    id: 'am-zone-scan',
    label: 'AM zone scan',
    start: D890_MAP.AmZoneScan,
    length: D890_MAP.AmZoneScanLength,
    restoreRole: 'restorable',
  },
  {
    id: 'am-zone-data',
    label: 'AM zones',
    start: D890_MAP.AmZoneData,
    length: D890_MAP.AmZoneDataStride * D890_MAP.AmZoneCount,
    restoreRole: 'restorable',
  },
];

function spansOverlap(startA: number, lengthA: number, startB: number, lengthB: number): boolean {
  return startA < startB + lengthB && startA + lengthA > startB;
}

function addressInSpan(address: number, span: AtD890BackupRegionSpan): boolean {
  return address >= span.start && address < span.start + span.length;
}

/** Longest matching named span (handles nested/adjacent banks). */
export function atD890BackupSpanForAddress(address: number): AtD890BackupRegionSpan | undefined {
  let best: AtD890BackupRegionSpan | undefined;
  for (const span of AT_D890_BACKUP_REGION_SPANS) {
    if (!addressInSpan(address, span)) continue;
    if (!best || span.length < best.length) best = span;
  }
  return best;
}

export function atD890BackupRestoreRole(address: number, length = 1): RadioBackupRegionRole {
  if (length <= 0) return 'inspect-only';
  const end = address + length;
  if (address <= AT_D890_SAFE_SKIP_WRITE_ADDR && AT_D890_SAFE_SKIP_WRITE_ADDR < end) {
    return 'inspect-only';
  }
  const hit = AT_D890_BACKUP_REGION_SPANS.filter((span) =>
    spansOverlap(address, length, span.start, span.length),
  );
  if (hit.length === 0) return 'inspect-only';
  if (hit.some((span) => span.restoreRole === 'inspect-only')) return 'inspect-only';
  return 'restorable';
}

export function isAtD890RestoreNeverWriteAddress(address: number): boolean {
  if (address === AT_D890_SAFE_SKIP_WRITE_ADDR) return true;
  const span = atD890BackupSpanForAddress(address);
  return span?.restoreRole === 'inspect-only';
}
