import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Group, Stack, Text } from '@mantine/core';
import { Link, Navigate } from 'react-router-dom';
import type { BuildExportSettings, RadioBuild } from '@core/models/radioBuild.ts';
import { channelDisplayLabel } from '@core/domain/channelNaming.ts';
import {
  chirpMemoryChannelIds,
  isChirpFlatMemoryChannel,
  resolveChirpChannelMemorySlots,
} from '@core/domain/exportOrderOrSlot.ts';
import { resolveChannelEligibilityOptions } from '@core/domain/channelEligibility.ts';
import { overrideScanInclusion } from '@core/domain/formatBuildOverrides.ts';
import {
  buildScanContext,
  resolveChannelScanInclusionForExport,
} from '@core/import-export/scanInclusion/index.ts';
import type { Channel, ScanInclusion } from '@core/models/library.ts';
import { hasZoneScanSet, radioTargetHasTrait } from '@core/radio-targets/index.ts';
import { BuildCapabilityTrait } from '@core/models/traits.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import DefaultScanInclusionSegment from '../../components/builds/DefaultScanInclusionSegment.tsx';
import ScanInclusionSegment from '../../components/channels/ScanInclusionSegment.tsx';
import { BandPillForChannel } from '../../components/pills/BandPill.tsx';
import { DataTable, type DataTableColumn } from '../../components/v2/index.ts';
import { createNameColumn } from '../../lib/libraryListTable.tsx';
import classes from './BuildSubPage.module.css';
import { loadLibrarySlice } from '../../lib/loadLibrarySlice.ts';
import { prepareBuildForFrequencyRangeExportPatch } from '../../lib/frequencyRangeExportSettingsPatch.ts';
import { resolveOptimisticBuild } from '../../lib/resolveOptimisticBuild.ts';
import {
  radioBuildFormatExportDefaults,
  resolvedBuildExportSettings,
} from '../../lib/buildExportSettingsUi.ts';
import { useBuildLayout } from './BuildLayoutContext.tsx';
import { perChannelScanPageTitle } from './nav.ts';
import { useProjects } from '../../state/useProjects.ts';
import { useFormatBuilds } from '../../state/useFormatBuilds.ts';
import { BuildService } from '../../state/buildService.ts';
import { persistence } from '../../state/persistence.ts';

const buildService = new BuildService(persistence);

interface ScanListRow {
  id: string;
  slot: number;
  channel: Channel;
  /** Build override when set; otherwise library value for the segment. */
  scanInclusion: ScanInclusion;
}

/**
 * Flat-memory builds: configure the radio’s single scan list via per-channel flags.
 * No memory order, wire names, or skip-from-export here — those stay on Channels.
 *
 * Zone scan set builds (MM9PDY RT95 / UV-5R Mini) show the same flags as **Scan in All channels**:
 * the flag applies only in All channels; each zone's own scan set is on the Zones page.
 */
export default function BuildFlatMemoryScanListPage() {
  const { build: contextBuild } = useBuildLayout();
  const buildRef = useRef(contextBuild);
  const [savedBuild, setSavedBuild] = useState<RadioBuild | null>(null);
  const build = resolveOptimisticBuild(contextBuild, savedBuild);
  const { activeProjectId } = useProjects();
  const { putBuild } = useFormatBuilds();
  const [librarySlice, setLibrarySlice] = useState<LibrarySlice>({
    channels: [],
    zones: [],
    talkGroups: [],
    digitalContacts: [],
    analogContacts: [],
    rxGroupLists: [],
    scanLists: [],
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    buildRef.current = build;
  }, [build]);

  const exportSettings = resolvedBuildExportSettings(build);
  const formatDefaults = radioBuildFormatExportDefaults(build);
  const defaultScanValue =
    exportSettings.defaultScanInclusion ?? formatDefaults.defaultScanInclusion;
  const scanContext = buildScanContext({ defaultScanInclusion: defaultScanValue }, formatDefaults);

  useEffect(() => {
    if (!activeProjectId) return;
    let cancelled = false;
    void loadLibrarySlice(persistence, activeProjectId).then((slice) => {
      if (!cancelled) {
        setLibrarySlice(slice);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, build.id]);

  const channelById = useMemo(
    () => new Map(librarySlice.channels.map((ch) => [ch.id, ch])),
    [librarySlice.channels],
  );

  const eligibilityOptions = useMemo(() => resolveChannelEligibilityOptions(build), [build]);
  const zoneScanSets = hasZoneScanSet(build.radioTargetId);
  /** One scan flag per channel, used in All channels and in every zone that holds it. */
  const sharedByZones =
    !zoneScanSets && radioTargetHasTrait(build.radioTargetId, BuildCapabilityTrait.ZoneAsScanList);
  const pageTitle = perChannelScanPageTitle(build.radioTargetId);

  const rows = useMemo((): ScanListRow[] => {
    const slots = resolveChirpChannelMemorySlots(build, librarySlice);
    const out: ScanListRow[] = [];
    for (const slot of slots) {
      if (slot.channelId == null) continue;
      const channel = channelById.get(slot.channelId);
      if (!channel || !isChirpFlatMemoryChannel(channel, build.radioTargetId, eligibilityOptions)) {
        continue;
      }
      const scanInclusion =
        overrideScanInclusion(build.channelOverrides, channel.id) ?? channel.scanInclusion;
      out.push({ id: channel.id, slot: slot.slot, channel, scanInclusion });
    }
    return out;
  }, [build, librarySlice, channelById, eligibilityOptions]);

  const memoryCount = useMemo(
    () => chirpMemoryChannelIds(build, librarySlice).length,
    [build, librarySlice],
  );

  const columns = useMemo((): DataTableColumn<ScanListRow>[] => {
    return [
      createNameColumn<ScanListRow>({
        header: 'Channel',
        getName: (row) => channelDisplayLabel(row.channel),
        getPath: () => '#',
        sortValue: (row) => channelDisplayLabel(row.channel).toLowerCase(),
        render: (row) => (
          <Group gap="xs" wrap="wrap" align="center">
            <Text size="sm" fw={500}>
              {channelDisplayLabel(row.channel)}
            </Text>
            <BandPillForChannel channel={row.channel} size="xs" />
          </Group>
        ),
      }),
      // Radios with zones get their channel numbers at Write, so no memory column here.
      ...(zoneScanSets || sharedByZones
        ? []
        : [
            {
              key: 'slot',
              header: 'Memory',
              sortable: true,
              sortValue: (row: ScanListRow) => row.slot,
              render: (row: ScanListRow) => row.slot,
            },
          ]),
      {
        key: 'scan',
        header: 'Scan',
        hideable: false,
        render: (row) => (
          <ScanInclusionSegment
            compact
            disabled={saving}
            value={row.scanInclusion}
            onChange={(scanInclusion) => void updateChannelScan(row.id, scanInclusion)}
          />
        ),
      },
      {
        key: 'effective',
        header: 'On export',
        render: (row) => {
          const override = overrideScanInclusion(build.channelOverrides, row.id);
          const effective = resolveChannelScanInclusionForExport(
            row.channel,
            override,
            scanContext,
          );
          return effective === 'scan' ? (
            <Badge color="green" variant="light">
              Scans
            </Badge>
          ) : (
            <Badge color="gray" variant="light">
              Skipped
            </Badge>
          );
        },
      },
    ];
  }, [build.channelOverrides, scanContext, saving, channelById, zoneScanSets, sharedByZones]);

  if (!radioTargetHasTrait(build.radioTargetId, BuildCapabilityTrait.PerChannelScanFlag)) {
    return <Navigate to={`/builds/${build.id}/channels`} replace />;
  }

  async function handleExportSettingsPatch(patch: Partial<BuildExportSettings>) {
    setSavingSettings(true);
    setSettingsError(null);
    const prepared = await prepareBuildForFrequencyRangeExportPatch(buildRef.current, patch, {
      buildService,
      loadLibrary: async () =>
        activeProjectId ? loadLibrarySlice(persistence, activeProjectId) : null,
    });
    if (prepared.status === 'cancelled') {
      setSavingSettings(false);
      return;
    }
    if (prepared.status === 'error') {
      setSavingSettings(false);
      setSettingsError(prepared.message);
      return;
    }
    const result = await putBuild(prepared.build, buildRef.current.revision);
    setSavingSettings(false);
    if (result.ok) {
      const saved = { ...prepared.build, revision: result.revision };
      buildRef.current = saved;
      setSavedBuild(saved);
    } else {
      setSettingsError(
        result.reason === 'revision_conflict'
          ? 'Build changed elsewhere — reload and try again.'
          : 'Could not save scan default.',
      );
    }
  }

  async function updateChannelScan(channelId: string, scanInclusion: ScanInclusion) {
    const current =
      overrideScanInclusion(buildRef.current.channelOverrides, channelId) ??
      channelById.get(channelId)?.scanInclusion;
    if (current === scanInclusion) return;
    setSaving(true);
    setError(null);
    const next = buildService.withScanInclusionOverride(buildRef.current, channelId, scanInclusion);
    const result = await putBuild(next, buildRef.current.revision);
    setSaving(false);
    if (result.ok) {
      const saved = { ...next, revision: result.revision };
      buildRef.current = saved;
      setSavedBuild(saved);
    } else {
      setError(
        result.reason === 'revision_conflict'
          ? 'Build changed elsewhere — reload and try again.'
          : 'Could not save scan setting.',
      );
    }
  }

  return (
    <div className={classes.page}>
      <div className={classes.header}>
        <h1 className={classes.title}>{pageTitle}</h1>
        {zoneScanSets ? (
          <p className={classes.subtitle}>
            Choose which channels Scan visits when the radio is in All channels. In a zone, Scan
            visits that zone&apos;s own scan set instead: set Scan in this zone per member on{' '}
            <Link to={`/builds/${build.id}/zones`}>Zones</Link>.
          </p>
        ) : sharedByZones ? (
          <p className={classes.subtitle}>
            Choose which channels Scan visits. A channel has one setting: it counts in All channels
            and in every zone the channel is in. Zones are set on{' '}
            <Link to={`/builds/${build.id}/zones`}>Zones</Link>.
          </p>
        ) : (
          <p className={classes.subtitle}>
            Choose which memories are included when this radio scans. Memory order and names are set
            on <Link to={`/builds/${build.id}/channels`}>Channels</Link>.
          </p>
        )}
      </div>
      <Stack gap="lg">
        <section className={classes.panel}>
          <h2 className={classes.panelTitle}>Default for this build</h2>
          <p className={classes.panelHint}>Used when a channel&apos;s scan setting is Default.</p>
          <DefaultScanInclusionSegment
            value={defaultScanValue}
            formatDefault={formatDefaults.defaultScanInclusion}
            disabled={savingSettings}
            onChange={(defaultScanInclusion) =>
              void handleExportSettingsPatch({ defaultScanInclusion })
            }
          />
          {settingsError ? (
            <Text size="sm" c="red">
              {settingsError}
            </Text>
          ) : null}
        </section>

        <section className={classes.panel}>
          <h2 className={classes.panelTitle}>Per channel</h2>
          <p className={classes.panelHint}>
            {memoryCount === 0
              ? 'Add analogue channels on the Channels page first.'
              : zoneScanSets
                ? 'Skip scan keeps a channel out of scanning in All channels only; zones use their own scan sets. Always scan forces it in. Default follows the setting above. Changes apply to this build only — not the library channel.'
                : 'Skip scan keeps a memory out of scanning. Always scan forces it in. Default follows the setting above. Changes apply to this build only — not the library channel.'}
          </p>
          {error ? (
            <Text size="sm" c="red">
              {error}
            </Text>
          ) : null}
          <DataTable
            rows={rows}
            getRowId={(row) => row.id}
            search={{
              value: search,
              onChange: setSearch,
              placeholder: 'Search channels…',
            }}
            emptyMessage={
              <Text size="sm" c="dimmed">
                {zoneScanSets
                  ? 'No analogue channels on this build yet.'
                  : 'No analogue memories on this build yet.'}
              </Text>
            }
            columns={columns}
          />
        </section>
      </Stack>
    </div>
  );
}
