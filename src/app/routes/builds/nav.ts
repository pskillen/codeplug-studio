import {
  IconFileExport,
  IconPlane,
  IconPlugConnected,
  IconRadio,
  IconSatellite,
  IconSettings,
  IconAdjustmentsHorizontal,
} from '@tabler/icons-react';
import type { TablerIcon } from '@tabler/icons-react';
import { BuildCapabilityTrait } from '@core/models/traits.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import {
  hasDedicatedScanLists,
  hasZoneScanSet,
  showsPerChannelScanListNav,
  traitsForRadioTarget,
} from '@core/radio-targets/index.ts';
import { usesAtD890AirbandBankSplit } from '@core/services/anytoneChannelBanks.ts';
import { findNeonplugDonorEgress, findRadioIoEgress } from '../../lib/buildEgressUi.ts';
import { radioIoProfileHasRadioSettingsPage } from '../../lib/radioIoRadioSettingsSupport.ts';
import { entityNavIcons } from '../../nav/entityNavIcons.ts';
import { listOfferedDangerZoneTools } from '../../services/dangerZone/gate.ts';
import { hasSatelliteKepsWriteAdapter } from '../../services/satelliteKepsWriteAdapters.ts';

export type BuildNavSection =
  | 'overview'
  | 'export'
  | 'export-settings'
  | 'radio-settings'
  | 'wire-preview'
  | 'satellite-keps'
  | 'backup'
  | 'audit';

export const BUILD_SECTION_OVERVIEW = 'Overview';
export const BUILD_SECTION_EXPORT = 'Export';
export const BUILD_SECTION_EXPORT_SETTINGS = 'Export settings';
export const BUILD_SECTION_RADIO_SETTINGS = 'Radio settings';
export const BUILD_SECTION_WIRE_PREVIEW = 'Wire preview';
export const BUILD_SECTION_SATELLITE_KEPS = 'Satellite keps';
export const BUILD_SECTION_BACKUP = 'Backup / Restore';
export const BUILD_SECTION_ABOUT = 'About';

export interface BuildNavOptions {
  /** Seeded egress rows — retain links appear when a matching hydration bag exists. */
  egressPaths?: EgressPath[];
  /** Selected pathway — AM airband (and similar wire-only chrome) keys off this. */
  activeEgress?: EgressPath | null;
}

export interface BuildSectionNavItem {
  label: string;
  section: BuildNavSection;
  path: string;
  icon: TablerIcon;
}

export interface BuildWireEntityNavItem {
  label: string;
  path: string;
  icon: TablerIcon;
  /** First URL segment after `/builds/:id/` (e.g. `channels`). */
  segment: string;
}

export interface BuildAuditNavItem {
  label: string;
  path: string;
  icon: TablerIcon;
}

/** @deprecated Use section + entity nav — kept for tests that assert trait gating paths. */
export interface BuildNavItem {
  label: string;
  path: string;
  icon: TablerIcon;
}

/** Whether the build secondary nav should link to the D890 AM airband export page. */
export function showsD890AmAirbandNav(build: RadioBuild, options?: BuildNavOptions): boolean {
  if (usesAtD890AirbandBankSplit(options?.activeEgress?.profileId)) return true;
  if (build.radioTargetId !== 'anytone-at-d890uv') return false;
  return (options?.egressPaths ?? []).some((path) => usesAtD890AirbandBankSplit(path.profileId));
}

/**
 * Whether the build secondary nav should link to the dedicated Satellite Keps tab (#1085) —
 * mirrors `showsD890AmAirbandNav`'s "any egress path on this build matches" pattern rather than
 * gating on whichever egress happens to be active, since the operator may switch pathways.
 */
export function showsSatelliteKepsNav(_build: RadioBuild, options?: BuildNavOptions): boolean {
  if (options?.activeEgress && hasSatelliteKepsWriteAdapter(options.activeEgress.profileId)) {
    return true;
  }
  return (options?.egressPaths ?? []).some((path) => hasSatelliteKepsWriteAdapter(path.profileId));
}

/** Backup / Restore strip tab — same predicate as the former Radio Info About child. */
export function showsBackupNav(_build: RadioBuild, options?: BuildNavOptions): boolean {
  return Boolean(findRadioIoEgress(options?.egressPaths ?? []));
}

/**
 * Radio settings strip tab (#1393, #1476): AT-D890UV, RT95 and, where that type is offered, KT-WP12 MM9PDY Web
 * Serial builds, whichever egress is active (same "any egress path matches" rule as Backup / Restore).
 */
export function showsRadioSettingsNav(_build: RadioBuild, options?: BuildNavOptions): boolean {
  const radioIo = findRadioIoEgress(options?.egressPaths ?? []);
  return Boolean(radioIo && radioIoProfileHasRadioSettingsPage(radioIo.profileId));
}

/**
 * Danger zone area (#1369): reachable (from the Export panel and the Radio settings range row) only when this
 * build has a Web Serial egress and at least one tool is offered for its radio on this deploy. No strip tab.
 */
export function showsDangerZoneNav(build: RadioBuild, options?: BuildNavOptions): boolean {
  if (!findRadioIoEgress(options?.egressPaths ?? [])) return false;
  return listOfferedDangerZoneTools(build.radioTargetId).length > 0;
}

/** mk2 B2 — peer sections in the contextual strip; Satellite keps (#1085) is conditional. */
export function buildSectionNavItems(
  build: RadioBuild,
  options?: BuildNavOptions,
): BuildSectionNavItem[] {
  const base = `/builds/${build.id}`;
  const items: BuildSectionNavItem[] = [
    {
      label: BUILD_SECTION_OVERVIEW,
      section: 'overview',
      path: `${base}/overview`,
      icon: IconSettings,
    },
    {
      label: BUILD_SECTION_EXPORT,
      section: 'export',
      path: `${base}/export`,
      icon: IconFileExport,
    },
    {
      label: BUILD_SECTION_EXPORT_SETTINGS,
      section: 'export-settings',
      path: `${base}/export/settings`,
      icon: IconSettings,
    },
    {
      label: BUILD_SECTION_WIRE_PREVIEW,
      section: 'wire-preview',
      path: defaultWirePreviewPath(build),
      icon: entityNavIcons.channels,
    },
  ];

  if (showsRadioSettingsNav(build, options)) {
    items.splice(3, 0, {
      label: BUILD_SECTION_RADIO_SETTINGS,
      section: 'radio-settings',
      path: `${base}/export/radio-settings`,
      icon: IconAdjustmentsHorizontal,
    });
  }

  if (showsSatelliteKepsNav(build, options)) {
    items.push({
      label: BUILD_SECTION_SATELLITE_KEPS,
      section: 'satellite-keps',
      path: `${base}/satellite-keps`,
      icon: IconSatellite,
    });
  }

  if (showsBackupNav(build, options)) {
    items.push({
      label: BUILD_SECTION_BACKUP,
      section: 'backup',
      path: `${base}/backup`,
      icon: IconPlugConnected,
    });
  }

  items.push({
    label: BUILD_SECTION_ABOUT,
    section: 'audit',
    path: `${base}/characteristics`,
    icon: IconRadio,
  });

  return items;
}

/**
 * Title of the per-channel scan page (`/builds/:id/scan-list`). On zone scan set builds the
 * per-channel flag only applies in All channels, so the page says so.
 */
export function perChannelScanPageTitle(radioTargetId: string): string {
  return hasZoneScanSet(radioTargetId) ? 'Scan in All channels' : 'Scan list';
}

/** Trait-shaped wire entity chips — shown under Wire preview, not in the strip. */
export function buildWireEntityNavItems(
  build: RadioBuild,
  options?: BuildNavOptions,
): BuildWireEntityNavItem[] {
  const base = `/builds/${build.id}`;
  const traits = new Set(traitsForRadioTarget(build.radioTargetId));
  const flatMemory = traits.has(BuildCapabilityTrait.FlatMemoryList);

  const items: BuildWireEntityNavItem[] = [
    {
      label: 'Channels',
      path: `${base}/channels`,
      icon: entityNavIcons.channels,
      segment: 'channels',
    },
  ];

  if (showsPerChannelScanListNav(build.radioTargetId)) {
    items.push({
      label: perChannelScanPageTitle(build.radioTargetId),
      path: `${base}/scan-list`,
      icon: entityNavIcons.scanLists,
      segment: 'scan-list',
    });
  }

  if (showsD890AmAirbandNav(build, options)) {
    items.push({
      label: 'AM airband',
      path: `${base}/airband`,
      icon: IconPlane,
      segment: 'airband',
    });
  }

  if (traits.has(BuildCapabilityTrait.ZoneGrouping)) {
    items.push({
      label: 'Zones',
      path: `${base}/zones`,
      icon: entityNavIcons.zones,
      segment: 'zones',
    });
  }

  if (hasDedicatedScanLists(build.radioTargetId)) {
    items.push({
      label: 'Scan lists',
      path: `${base}/scan-lists`,
      icon: entityNavIcons.scanLists,
      segment: 'scan-lists',
    });
  }

  if (!flatMemory) {
    items.push(
      {
        label: 'Talk groups',
        path: `${base}/talk-groups`,
        icon: entityNavIcons.talkGroups,
        segment: 'talk-groups',
      },
      {
        label: 'Contacts',
        path: `${base}/contacts`,
        icon: entityNavIcons.contacts,
        segment: 'contacts',
      },
      {
        label: 'RX group lists',
        path: `${base}/rx-group-lists`,
        icon: entityNavIcons.rxGroupLists,
        segment: 'rx-group-lists',
      },
    );
  }

  return items;
}

/**
 * mk2 About section — characteristics, pathway retain viewers. Export resolution moved into
 * Wire preview (row Resolution section + optional list columns) and this route was deleted —
 * see docs/features/builds/wire-preview.md.
 */
export function buildAuditNavItems(
  build: RadioBuild,
  options?: BuildNavOptions,
): BuildAuditNavItem[] {
  const base = `/builds/${build.id}`;
  const egressPaths = options?.egressPaths ?? [];

  const items: BuildAuditNavItem[] = [
    {
      label: 'Radio characteristics',
      path: `${base}/characteristics`,
      icon: IconRadio,
    },
  ];

  if (findNeonplugDonorEgress(egressPaths)) {
    items.push({
      label: 'NeonPlug settings',
      path: `${base}/neonplug-settings`,
      icon: IconPlugConnected,
    });
  }

  return items;
}

/** Flat list of all detail paths — used when switching builds and legacy tests. */
export function buildNavItems(build: RadioBuild, options?: BuildNavOptions): BuildNavItem[] {
  const sections = buildSectionNavItems(build);
  const wire = buildWireEntityNavItems(build, options);
  const audit = buildAuditNavItems(build, options);

  const items: BuildNavItem[] = [
    { label: sections[1].label, path: sections[1].path, icon: sections[1].icon },
    { label: sections[0].label, path: sections[0].path, icon: sections[0].icon },
    ...audit.slice(0, 1).map((item) => ({
      label: item.label,
      path: item.path,
      icon: item.icon,
    })),
    ...wire.map((item) => ({ label: item.label, path: item.path, icon: item.icon })),
    ...audit.slice(1).map((item) => ({
      label: item.label,
      path: item.path,
      icon: item.icon,
    })),
  ];

  return items;
}

export function defaultWirePreviewPath(build: RadioBuild, options?: BuildNavOptions): string {
  const wire = buildWireEntityNavItems(build, options);
  return wire[0]?.path ?? `/builds/${build.id}/channels`;
}

export function allBuildDetailPaths(build: RadioBuild, options?: BuildNavOptions): string[] {
  const base = `/builds/${build.id}`;
  const paths = new Set<string>([
    `${base}/export`,
    `${base}/export/settings`,
    ...(showsRadioSettingsNav(build, options) ? [`${base}/export/radio-settings`] : []),
    ...(showsDangerZoneNav(build, options) ? [`${base}/export/danger-zone`] : []),
    `${base}/overview`,
    ...buildWireEntityNavItems(build, options).map((item) => item.path),
    `${base}/channels/bulk`,
    ...(showsSatelliteKepsNav(build, options) ? [`${base}/satellite-keps`] : []),
    ...(showsBackupNav(build, options) ? [`${base}/backup`] : []),
    ...buildAuditNavItems(build, options).map((item) => item.path),
  ]);
  return [...paths];
}

const WIRE_PREVIEW_SEGMENTS = new Set([
  'channels',
  'scan-list',
  'airband',
  'zones',
  'scan-lists',
  'talk-groups',
  'contacts',
  'rx-group-lists',
]);

const AUDIT_SEGMENTS = new Set(['characteristics', 'neonplug-settings']);

const BACKUP_SEGMENTS = new Set(['backup', 'radio-info', 'radio-image']);

export function activeBuildSection(pathname: string, buildId: string): BuildNavSection | null {
  const prefix = `/builds/${buildId}/`;
  if (!pathname.startsWith(prefix)) return null;

  const suffix = pathname.slice(prefix.length);
  if (!suffix || suffix === 'export') return 'export';
  if (suffix === 'export/radio-settings' || suffix.startsWith('export/radio-settings/'))
    return 'radio-settings';
  if (suffix === 'export/danger-zone' || suffix.startsWith('export/danger-zone/')) return 'export';
  if (suffix === 'export/settings' || suffix.startsWith('export/settings/'))
    return 'export-settings';
  if (suffix === 'overview' || suffix.startsWith('overview/')) return 'overview';
  if (suffix === 'satellite-keps' || suffix.startsWith('satellite-keps/')) return 'satellite-keps';

  const firstSegment = suffix.split('/')[0];
  if (firstSegment && BACKUP_SEGMENTS.has(firstSegment)) return 'backup';
  if (firstSegment && WIRE_PREVIEW_SEGMENTS.has(firstSegment)) return 'wire-preview';
  if (firstSegment && AUDIT_SEGMENTS.has(firstSegment)) return 'audit';

  return null;
}

export function activeBuildSectionLabel(pathname: string, buildId: string): string | null {
  const section = activeBuildSection(pathname, buildId);
  if (!section) return null;
  switch (section) {
    case 'overview':
      return BUILD_SECTION_OVERVIEW;
    case 'export':
      return BUILD_SECTION_EXPORT;
    case 'export-settings':
      return BUILD_SECTION_EXPORT_SETTINGS;
    case 'radio-settings':
      return BUILD_SECTION_RADIO_SETTINGS;
    case 'wire-preview':
      return BUILD_SECTION_WIRE_PREVIEW;
    case 'satellite-keps':
      return BUILD_SECTION_SATELLITE_KEPS;
    case 'backup':
      return BUILD_SECTION_BACKUP;
    case 'audit':
      return BUILD_SECTION_ABOUT;
  }
}

export function activeWireEntityNavItem(
  pathname: string,
  buildId: string,
  items: readonly BuildWireEntityNavItem[],
): BuildWireEntityNavItem | null {
  const prefix = `/builds/${buildId}/`;
  if (!pathname.startsWith(prefix)) return null;

  let best: BuildWireEntityNavItem | null = null;
  for (const item of items) {
    if (pathname === item.path || pathname.startsWith(`${item.path}/`)) {
      if (!best || item.path.length > best.path.length) best = item;
    }
  }
  return best;
}

export function activeAuditNavItem(
  pathname: string,
  buildId: string,
  items: readonly BuildAuditNavItem[],
): BuildAuditNavItem | null {
  const prefix = `/builds/${buildId}/`;
  if (!pathname.startsWith(prefix)) return null;

  let best: BuildAuditNavItem | null = null;
  for (const item of items) {
    if (pathname === item.path || pathname.startsWith(`${item.path}/`)) {
      if (!best || item.path.length > best.path.length) best = item;
    }
  }
  return best;
}

export function isBuildDetailPath(pathname: string): boolean {
  if (pathname === '/builds' || pathname === '/builds/new') return false;
  return /^\/builds\/[^/]+/.test(pathname);
}

/**
 * When switching builds, keep the current sub-route when the target build
 * exposes it in secondary nav; otherwise land on Export.
 */
export function pathForSwitchedBuild(
  pathname: string,
  fromBuildId: string,
  toBuild: RadioBuild,
  options?: BuildNavOptions,
): string {
  const base = `/builds/${toBuild.id}`;
  const prefix = `/builds/${fromBuildId}/`;
  if (!pathname.startsWith(prefix)) {
    return `${base}/export`;
  }

  const suffix = pathname.slice(prefix.length);
  if (!suffix) {
    return `${base}/export`;
  }

  const navPaths = new Set(allBuildDetailPaths(toBuild, options));
  const exact = `${base}/${suffix}`;
  if (navPaths.has(exact)) {
    return exact;
  }

  const firstSegment = suffix.split('/')[0];
  if (firstSegment === 'radio-info' || firstSegment === 'radio-image') {
    const backup = `${base}/backup`;
    if (navPaths.has(backup)) {
      return backup;
    }
  }
  if (firstSegment) {
    const parent = `${base}/${firstSegment}`;
    if (navPaths.has(parent)) {
      return parent;
    }
  }

  return `${base}/export`;
}
