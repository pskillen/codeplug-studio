import {
  channelEligibleForRadio,
  resolveChannelEligibilityOptions,
} from '@core/domain/channelEligibility.ts';
import { findAnalogProfile } from '@core/domain/modeProfiles.ts';
import { getFormatExportDefaults } from '@core/import-export/registry.ts';
import { radioTargetHasTrait, radioTargetFor } from '@core/radio-targets/index.ts';
import { BuildCapabilityTrait } from '@core/models/traits.ts';
import {
  buildScanContext,
  resolveChannelScanInclusionForExport,
} from '@core/import-export/scanInclusion/resolve.ts';
import { dm32PercentToSquelchWire } from '@core/import-export/formats/dm32/profiles.ts';
import { getNeonplugProfile } from '@core/import-export/formats/neonplug/profiles.ts';
import { formatNeonplugSquelchLevel } from '@core/import-export/formats/neonplug/channelWire.ts';
import { channelDisplayLabel } from '@core/domain/channelNaming.ts';
import {
  channelBehaviourReport,
  type OutputChoice,
  type ChannelBehaviourSummary,
} from '@core/import-export/channelBehaviourDefaults/buildDefaultNotes.ts';
import {
  buildZoneBehaviourContext,
  resolveIncludeInZoneDerivedScanListWithLayer,
} from '@core/import-export/zoneBehaviourDefaults/resolve.ts';
import {
  collectZoneScanMemberRefs,
  effectiveIncludeInZoneDerivedScanListForKey,
} from '@core/import-export/zoneDerivedScanLists/members.ts';
import { listPowerLadderHints } from '@core/import-export/powerLadderHints.ts';
import type { FormatId, CpsExportOptions } from '@core/import-export/types.ts';
import type { RadioBuild, BuildEntityOverride } from '@core/models/radioBuild.ts';
import type { LibrarySlice, AssembledBuild } from './assemble.ts';

const labels = {
  excluded: 'Skip',
  forceInclude: 'Force export',
  wireName: 'Export name',
  wireDescription: 'Description',
  orderOrSlot: 'Position',
  scanInclusion: 'Scan inclusion',
  satelliteBankSlot: 'Satellite slot',
};
function human(key: string) {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
function display(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (value && typeof value === 'object')
    return Object.entries(value)
      .map(([key, v]) => human(key) + ' ' + display(v))
      .join(' · ');
  return String(value ?? 'Default') || 'Blank';
}

/** Report saved input separately from output evidence. A setting alone does not prove
 * that the adapter (or a connected firmware variant) applied it. */
export function outputReport(
  build: RadioBuild,
  library: LibrarySlice,
  assembled: AssembledBuild,
  channels = assembled.channels.map((row) => row.entity),
) {
  const { formatId, profileId } = assembled;
  const report = channelBehaviourReport({
    formatId,
    profileId,
    exportSettings: build.exportSettings,
    libraryDefaults: library.channelDefaults,
    channels,
  });
  const choices = report.summary.choices!;
  const names = new Map<string, string>();
  for (const row of [
    ...library.zones,
    ...library.talkGroups,
    ...library.digitalContacts,
    ...library.analogContacts,
    ...library.scanLists,
    ...library.rxGroupLists,
  ])
    names.set(row.id, row.name);
  const byChannel = new Map(library.channels.map((channel) => [channel.id, channel]));
  for (const channel of library.channels) names.set(channel.id, channelDisplayLabel(channel));
  function label(key: string) {
    const [id, suffix, , member] = key.split(':');
    return [names.get(id!) ?? id, suffix, member && (names.get(member) ?? member)]
      .filter(Boolean)
      .join(' · ');
  }
  const included = new Set([
    ...channels.map((c) => c.id),
    ...assembled.zones.map((z) => z.zoneId),
    ...assembled.scanLists.map((s) => s.scanListId),
    ...[
      ...assembled.digitalContacts,
      ...assembled.analogContacts,
      ...assembled.rxGroupLists,
      ...assembled.talkGroups,
    ].map((row) => row.entity.id),
  ]);
  // Compare with the actual projection. An absent row may be unreachable from
  // the selected zones or memories even when the target supports its modes.
  const skipped = new Set(
    [
      ...build.channelOverrides,
      ...build.zoneOverrides,
      ...build.contactOverrides,
      ...build.talkGroupOverrides,
      ...build.rxGroupListOverrides,
      ...build.scanListOverrides,
    ]
      .filter((o) => o.excluded)
      .map((o) => o.libraryEntityId),
  );
  const eligibility = resolveChannelEligibilityOptions(build);
  const absent = (id: string, field: string, source: string) => {
    if (included.has(id) || skipped.has(id)) return;
    choices.push({
      group: 'omitted',
      entityId: id,
      label: label(id),
      field,
      before: 'Library',
      after: 'Left out',
      source,
    });
  };
  const assembledChannels = new Set(assembled.channels.map((row) => row.entity.id));
  for (const channel of library.channels) {
    if (
      !included.has(channel.id) &&
      channelEligibleForRadio(channel, build.radioTargetId, eligibility)
    )
      absent(
        channel.id,
        'Channel',
        assembledChannels.has(channel.id)
          ? 'Not carried by this output'
          : 'Outside the selected channel list',
      );
  }
  for (const zone of library.zones)
    absent(
      zone.id,
      'Zone',
      zone.omitFromExport ? 'No standalone zone requested' : 'No exported members',
    );
  if (build.exportUnlinkedTalkGroups === false)
    for (const row of library.talkGroups)
      absent(row.id, 'Talk group', 'Only linked talk groups selected');
  if (build.exportUnlinkedRxGroupLists === false)
    for (const row of library.rxGroupLists)
      absent(row.id, 'RX group list', 'Only linked RX groups selected');
  if (build.exportUnlinkedDigitalContacts === false)
    for (const row of library.digitalContacts)
      absent(row.id, 'Digital contact', 'Only linked digital contacts selected');
  if (build.exportUnlinkedAnalogContacts === false)
    for (const row of library.analogContacts)
      absent(row.id, 'Analogue contact', 'Only linked analogue contacts selected');

  function overrides(kind: string, rows: BuildEntityOverride[]) {
    for (const item of rows) {
      const id = item.libraryEntityId;
      const parent = id.split(':')[0]!;
      for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
        const value = item[key];
        if (value == null || value === false || (key === 'wireName' && !String(value).trim()))
          continue;
        const unused = key !== 'excluded' && (item.excluded || !included.has(parent));
        if (key === 'scanInclusion' && !unused && parent === id) continue;
        const channel = byChannel.get(parent);
        choices.push({
          group: key === 'excluded' ? 'inclusion' : unused ? 'unused' : 'layout',
          entityId: id,
          label: label(id),
          field: kind + ' · ' + labels[key],
          before:
            key === 'scanInclusion'
              ? display(channel?.scanInclusion)
              : key === 'wireName'
                ? label(id)
                : key === 'excluded'
                  ? 'Library'
                  : 'Default',
          after: key === 'excluded' ? 'Left out' : display(value),
          source: unused
            ? 'Build · saved, row absent from this projection'
            : 'Build · ' + (key === 'excluded' ? 'explicit skip' : 'saved override'),
        });
      }
    }
  }
  overrides('Channel', build.channelOverrides);
  overrides('Zone', build.zoneOverrides);
  overrides('Scan list', build.scanListOverrides);
  overrides('Talk group', build.talkGroupOverrides);
  overrides('RX group list', build.rxGroupListOverrides);
  overrides('Contact', build.contactOverrides);
  for (const [key, value] of Object.entries({
    ...build.exportSettings,
    ...Object.fromEntries(
      Object.entries(build).filter(([key]) => key.startsWith('exportUnlinked')),
    ),
  })) {
    if (
      value == null ||
      [
        'defaultForbidTransmit',
        'defaultTxPermit',
        'defaultSendTalkerAlias',
        'defaultAnalogSquelchMode',
      ].includes(key)
    )
      continue;
    choices.push({
      group: 'settings',
      label: build.name,
      field: human(key),
      before: 'Format default',
      after: display(value),
      source: 'Saved in this build · applies where supported',
    });
  }
  const context = buildZoneBehaviourContext(library.zoneDefaults, build.exportSettings);
  const zoneSets = radioTargetHasTrait(build.radioTargetId, BuildCapabilityTrait.ZoneScanSet);
  const zoned = new Map(
    assembled.zones.map((zone) => [zone.zoneId, new Set(zone.memberChannelIds)]),
  );
  const zones = new Map(library.zones.map((row) => [row.id, row]));
  for (const section of build.layout.sections) {
    if (section.kind === 'flatMemory') {
      for (const [id, flag] of Object.entries(section.scanFlags)) {
        choices.push({
          group: included.has(id) ? 'scan' : 'unused',
          label: label(id),
          field: 'Memory scan',
          before: display(byChannel.get(id)?.scanInclusion),
          after: flag ? 'Include' : 'Skip',
          source: 'Saved in memory layout',
        });
      }
    }
    if (section.kind !== 'zoneGrouping') continue;
    for (const entry of section.zones) {
      const zone = zones.get(entry.id);
      if (!zone) continue;
      const active =
        included.has(entry.id) &&
        (zoneSets ||
          (!!entry.exportScanList && build.exportSettings?.exportZoneDerivedScanLists !== false));
      if (entry.exportScratchChannel || entry.exportScanList)
        choices.push({
          group: included.has(entry.id) ? 'layout' : 'unused',
          label: zone.name,
          field: 'Zone layout',
          before: 'Zone',
          after: [
            entry.exportScanList && 'Scan list',
            entry.exportScratchChannel && 'Scratch channel',
          ]
            .filter(Boolean)
            .join(' · '),
          source: 'Saved in this build',
        });
      const refs = collectZoneScanMemberRefs(zone, library.zones, { context, layoutEntry: entry });
      const projections = new Map<string, string[]>();
      for (const key of Object.keys(entry.scanMemberInclusion ?? {})) {
        const parent = key.split(':')[0]!;
        if (key !== parent) projections.set(parent, [...(projections.get(parent) ?? []), key]);
      }
      for (const ref of refs) {
        const channelId = ref.channelId;
        const args = {
          channelId,
          context,
          memberOverride: ref.memberOverride,
          projection: entry.scanMemberInclusion,
        };
        const resolved = resolveIncludeInZoneDerivedScanListWithLayer(args);
        const base = resolveIncludeInZoneDerivedScanListWithLayer({
          channelId,
          context: buildZoneBehaviourContext(library.zoneDefaults),
        });
        for (const memberKey of [channelId, ...(projections.get(channelId) ?? [])]) {
          const child = memberKey !== channelId;
          if (!child && (resolved.layer === 'library' || (!active && resolved.layer === 'build')))
            continue;
          const include = effectiveIncludeInZoneDerivedScanListForKey({ ...args, memberKey });
          choices.push({
            group:
              active &&
              included.has(channelId) &&
              (!zoneSets || (!child && zoned.get(entry.id)?.has(channelId)))
                ? 'scan'
                : 'unused',
            entityId: channelId,
            label: label(memberKey),
            field: zone.name + ' · Scan',
            before: child ? resolved.value : base.value,
            after: include ? 'Include' : 'Skip',
            source: child
              ? 'Exported member · ' +
                (resolved.value === 'skip'
                  ? 'parent skipped'
                  : entry.scanMemberInclusion?.[memberKey])
              : human(resolved.layer) + ' setting',
          });
        }
      }
    }
  }
  const perChannel =
    radioTargetHasTrait(build.radioTargetId, BuildCapabilityTrait.PerChannelScanFlag) ||
    ['neonplug', 'opengd77', 'radiofoundry', 'chirp'].includes(formatId) ||
    ['opengd77', 'radiofoundry'].includes(radioTargetFor(build.radioTargetId)?.firmwareId ?? '');
  const scan = buildScanContext(build.exportSettings, getFormatExportDefaults(formatId, profileId));
  for (const { entity, scanInclusionOverride } of assembled.channels) {
    if (!included.has(entity.id)) continue;
    if (
      (entity.scanInclusion && entity.scanInclusion !== 'default') ||
      scanInclusionOverride ||
      (scan.buildDefault != null && perChannel)
    ) {
      const result = resolveChannelScanInclusionForExport(entity, scanInclusionOverride, scan);
      const selected = scanInclusionOverride ?? entity.scanInclusion;
      const source =
        selected === 'default'
          ? scan.buildDefault
            ? 'Build default'
            : 'Format default'
          : scanInclusionOverride
            ? 'Build channel override'
            : 'Library channel';
      choices.push({
        group: perChannel ? 'scan' : 'unused',
        entityId: entity.id,
        label: label(entity.id),
        field: 'Channel scan',
        before: display(entity.scanInclusion),
        after: perChannel ? human(result) : display(selected),
        source: perChannel ? source : 'No per-channel scan flag',
      });
    }
    const level = findAnalogProfile(entity)?.squelch;
    if (level != null && (formatId === 'dm32' || formatId === 'neonplug')) {
      const after =
        formatId === 'dm32'
          ? dm32PercentToSquelchWire(profileId, level)
          : String(formatNeonplugSquelchLevel(level, getNeonplugProfile(profileId), true));
      choices.push({
        group: 'squelch',
        entityId: entity.id,
        label: label(entity.id),
        field: 'Analogue squelch',
        before: level + '%',
        after,
        source: 'Profile level',
      });
    }
  }
  const tiers = new Map<number, string>();
  for (const channel of channels) {
    const power = channel.power;
    if (power == null) continue;
    if (!tiers.has(power))
      tiers.set(
        power,
        listPowerLadderHints(power, [{ formatId: formatId as FormatId, profileId }])[0]?.wire ?? '',
      );
    const tier = tiers.get(power);
    if (tier)
      choices.push({
        group: 'power',
        label: channelDisplayLabel(channel),
        field: 'Power',
        before: power + '%',
        after: tier,
        source: 'Profile power level',
      });
  }
  return report;
}

export function satelliteChoices(
  build: RadioBuild,
  transmitters: Map<string, string>,
): OutputChoice[] {
  return (build.satelliteOverrides ?? [])
    .filter((item) => transmitters.has(item.libraryEntityId))
    .flatMap((item) =>
      Object.entries(labels).flatMap(([key, field]) => {
        const value = item[key as keyof typeof labels];
        return value == null || value === false
          ? []
          : [
              {
                group: 'layout' as const,
                label: transmitters.get(item.libraryEntityId)!,
                field,
                before: 'Default',
                after: display(value),
                source: 'Saved satellite override',
              },
            ];
      }),
    );
}

/** Several files in a package may expand the same records. Count each output once. */
export function recordExpansion(
  summary: ChannelBehaviourSummary,
): NonNullable<CpsExportOptions['reportRows']> {
  const seen = new Set<string>();
  return (rows) => {
    for (const row of rows) {
      if (row.key === row.sourceChannelId || seen.has(row.key)) continue;
      seen.add(row.key);
      summary.choices?.push({
        group: 'expansion',
        entityId: row.key,
        label: summary.channelLabels?.get(row.sourceChannelId) ?? row.wireName,
        field: 'Generated entry',
        before: row.mode.toUpperCase(),
        after: row.wireName,
        source: 'Channel expansion',
      });
    }
  };
}
