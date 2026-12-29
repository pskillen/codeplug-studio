/**
 * Dedicated Satellite Keps tab (#1085) — promotes the write preview + "Write Keps" trigger
 * that previously lived inline (collapsed) on the Export page's `BuildRadioIoPanel` into a
 * full-page view of its own, so the preview `DataTable` gets real room and the write action is
 * co-located with the exact records it will send. Export's Write radio popup (#1121) can also
 * trigger a keps-only write; this tab remains the preview and curation surface.
 *
 * Only reachable when the build has an egress pathway with a registered keps write adapter
 * (`hasSatelliteKepsWriteAdapter`, gated the same way the nav item is — see
 * `showsSatelliteKepsNav` in `nav.ts`); redirects to Export otherwise (e.g. direct URL entry
 * after removing the relevant egress pathway).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Alert, Group, Select, Stack, Text } from '@mantine/core';
import { overrideByEntityId, upsertOverride } from '@core/domain/formatBuildOverrides.ts';
import { findEncodedNameCollisions } from '@core/domain/satellite/findEncodedNameCollisions.ts';
import { isRadioFoundryRadioIoProfileId } from '@core/import-export/formatProfiles.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { Satellite } from '@core/models/satellite.ts';
import {
  OPENGD77_SATELLITE_SLOT_LABELS,
  type OpenGd77SatelliteBankSlot,
} from '@core/radios/opengd77/satelliteCapability.ts';
import { Button, DataTable, Panel, type DataTableColumn } from '../../components/v2/index.ts';
import { SatelliteEncodedNameCell } from '../../components/builds/satelliteKeps/SatelliteEncodedNameCell.tsx';
import { resolveOptimisticBuild } from '../../lib/resolveOptimisticBuild.ts';
import { useUnsavedNavigationGuard } from '../../hooks/useUnsavedNavigationGuard.ts';
import { persistence } from '../../state/persistence.ts';
import { BuildService } from '../../state/buildService.ts';
import { useProjects } from '../../state/useProjects.ts';
import {
  descriptorsForEgress,
  getRadioSerialUnsupportedMessage,
  isRadioSerialSupported,
} from '../../services/radioIoSession.ts';
import { resolveRadioWriteGate } from '../../services/radioWriteEnvGate.ts';
import {
  getSatelliteKepsExclusions,
  getSatelliteKepsWriteCapacity,
  getSatelliteKepsWritePreview,
  hasSatelliteKepsWriteAdapter,
  type SatelliteKepsExclusion,
  type SatelliteKepsWritePreviewEntry,
} from '../../services/satelliteKepsWriteAdapters.ts';
import { useRadioWriteDialog } from '../../components/builds/RadioWriteDialog/useRadioWriteDialog.tsx';
import KepsLastUpdated from '../../components/library/KepsLastUpdated.tsx';
import { BuildEgressMissing, BuildPageLoading } from './BuildEgressState.tsx';
import { useBuildLayout } from './BuildLayoutContext.tsx';
import classes from './BuildExportPage.module.css';

const buildService = new BuildService(persistence);

/**
 * Which egress pathway on this build to use for the keps write — prefers the operator's active
 * pathway (Export page's pathway switcher) when it's keps-capable, otherwise falls back to the
 * first keps-capable pathway on the build. Mirrors `showsSatelliteKepsNav`'s "any egress path
 * qualifies" nav gating (`nav.ts`) rather than requiring the active pathway specifically to be
 * the keps-capable one.
 */
function resolveSatelliteKepsEgress(
  egressPaths: readonly EgressPath[],
  activeEgress: EgressPath | null,
): EgressPath | null {
  if (activeEgress && hasSatelliteKepsWriteAdapter(activeEgress.profileId)) return activeEgress;
  return egressPaths.find((path) => hasSatelliteKepsWriteAdapter(path.profileId)) ?? null;
}

type SatellitePreviewParentRow = {
  kind: 'parent';
  id: string;
  satelliteName: string;
  encodedName: string;
  suggestedFamiliarEncoded: string;
  suggestedOscarEncoded: string | null;
  nameTruncated: boolean;
  hasWireNameOverride: boolean;
  children: SatellitePreviewRow[];
};

type SatellitePreviewChildRow = SatelliteKepsWritePreviewEntry & {
  kind: 'child';
  id: string;
};

type SatellitePreviewRow = SatellitePreviewParentRow | SatellitePreviewChildRow;

function formatMhz(hz: number | null | undefined): string | null {
  if (hz == null) return null;
  return `${(hz / 1e6).toFixed(4)} MHz`;
}

function openGd77CandidateLabel(candidate: {
  label: string;
  mode: string | null;
  uplinkHz?: number | null;
  downlinkHz?: number | null;
}): string {
  const bits = [candidate.label];
  if (candidate.mode) bits.push(`(${candidate.mode})`);
  const uplink = formatMhz(candidate.uplinkHz);
  const downlink = formatMhz(candidate.downlinkHz);
  if (uplink || downlink) bits.push([uplink, downlink].filter(Boolean).join(' / '));
  return bits.join(' ');
}

function isPreviewParentRow(row: SatellitePreviewRow): row is SatellitePreviewParentRow {
  return row.kind === 'parent';
}

export default function BuildSatelliteKepsPage() {
  const { build, egressPaths, egressPathsLoading } = useBuildLayout();
  if (egressPathsLoading) return <BuildPageLoading />;
  if (egressPaths.length === 0) {
    return (
      <BuildEgressMissing
        title="Satellite keps"
        message="This build has no direct connection to a radio, so satellite data can't be written from here."
        buildId={build.id}
      />
    );
  }
  return <SatelliteKepsPage />;
}

function SatelliteKepsPage() {
  const { build: contextBuild, egressPaths, activeEgress } = useBuildLayout();
  const buildRef = useRef(contextBuild);
  const [savedBuild, setSavedBuild] = useState<RadioBuild | null>(null);
  const build = resolveOptimisticBuild(contextBuild, savedBuild);
  const { activeProjectId, activeProject } = useProjects();
  const egress = resolveSatelliteKepsEgress(egressPaths, activeEgress);

  useEffect(() => {
    buildRef.current = build;
  }, [build]);

  const persistBuild = useCallback((mutate: (current: RadioBuild) => RadioBuild) => {
    const run = async () => {
      const current = buildRef.current;
      const next = mutate(current);
      if (next === current) return;
      const result = await buildService.putBuild(next, current.revision);
      if (result.ok) {
        const saved = { ...next, revision: result.revision };
        buildRef.current = saved;
        setSavedBuild(saved);
      }
    };
    void run();
  }, []);

  const [editingEntityId, setEditingEntityId] = useState<string | null>(null);

  function setEntityWireName(entityId: string, wireName: string) {
    void persistBuild((current) =>
      buildService.withWireNameOverride(current, 'satelliteOverrides', entityId, wireName),
    );
    setEditingEntityId(null);
  }

  function setSlotWinner(
    slot: OpenGd77SatelliteBankSlot,
    transmitterId: string,
    candidates: { transmitterId: string }[],
  ) {
    persistBuild((current) => {
      let next = current.satelliteOverrides;
      for (const candidate of candidates) {
        next = upsertOverride(next, candidate.transmitterId, {
          satelliteBankSlot: candidate.transmitterId === transmitterId ? slot : undefined,
        });
      }
      return { ...current, satelliteOverrides: next };
    });
  }

  const [enabledSatellites, setEnabledSatellites] = useState<Satellite[]>([]);

  const writeDialogEgress = egress ?? activeEgress ?? egressPaths[0]!;
  const writeDialog = useRadioWriteDialog({ build, egress: writeDialogEgress });

  const { modalOpen: leaveAttempted, stay } = useUnsavedNavigationGuard(writeDialog.busy);

  useEffect(() => {
    if (leaveAttempted) stay();
  }, [leaveAttempted, stay]);

  const descriptors = egress ? descriptorsForEgress(egress) : [];
  const descriptor = descriptors[0];
  const serialOk = isRadioSerialSupported();
  const writeGate = egress ? resolveRadioWriteGate(descriptor) : 'hidden';
  const writeHidden = writeGate === 'hidden';
  const kepsPreview = egress ? getSatelliteKepsWritePreview(egress.profileId) : undefined;
  const kepsExclusions = egress ? getSatelliteKepsExclusions(egress.profileId) : undefined;
  const nameLimit = getSatelliteKepsWriteCapacity(egress?.profileId ?? '')?.nameLength ?? 8;
  const nameScope =
    getSatelliteKepsWriteCapacity(egress?.profileId ?? '')?.nameScope ?? 'transmitter';
  const spacecraftNames = nameScope === 'spacecraft';

  /**
   * Live-loaded enabled satellites for the preview and the "Excluded from write" panel below
   * (#1085 follow-up) — re-runs on `activeProjectId` change and on any persisted change for
   * this project, so both stay live without a Write Keps or page reload. Gated on either
   * function being registered, not just `kepsPreview`, so a profile with only one of the two
   * still gets live data. Moved verbatim from `BuildRadioIoPanel` (#1074/#1085).
   */
  useEffect(() => {
    if (!activeProjectId || (!kepsPreview && !kepsExclusions)) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      const all = await persistence.listSatellites(activeProjectId);
      if (!cancelled) setEnabledSatellites(all.filter((s) => s.enabled));
    };
    void load();
    const unsubscribe = persistence.subscribe((change) => {
      if (!cancelled && change.projectId === activeProjectId) {
        void load();
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [activeProjectId, kepsPreview, kepsExclusions]);

  const { previewEntries, exclusions } = useMemo(() => {
    const options = {
      satelliteOverrides: build.satelliteOverrides,
      ...(egress && isRadioFoundryRadioIoProfileId(egress.profileId) ? { now: new Date() } : {}),
    };
    return {
      previewEntries: kepsPreview?.(enabledSatellites, options) ?? [],
      exclusions: kepsExclusions?.(enabledSatellites, options) ?? [],
    };
  }, [egress, kepsPreview, kepsExclusions, enabledSatellites, build.satelliteOverrides]);

  const previewTreeRows = useMemo((): SatellitePreviewRow[] => {
    const parents: SatellitePreviewParentRow[] = [];
    const parentById = new Map<string, SatellitePreviewParentRow>();
    for (const entry of previewEntries) {
      let parent = parentById.get(entry.satelliteId);
      if (!parent) {
        parent = {
          kind: 'parent',
          id: entry.satelliteId,
          satelliteName: entry.satelliteName,
          encodedName: entry.encodedName,
          suggestedFamiliarEncoded: entry.suggestedFamiliarEncoded,
          suggestedOscarEncoded: entry.suggestedOscarEncoded,
          nameTruncated: entry.nameTruncated,
          hasWireNameOverride: entry.hasWireNameOverride,
          children: [],
        };
        parentById.set(entry.satelliteId, parent);
        parents.push(parent);
      }
      parent.children.push({
        kind: 'child',
        id: `${entry.satelliteId}-${entry.slot ?? entry.transmitterId}`,
        ...entry,
      });
    }
    return parents;
  }, [previewEntries]);

  const previewDefaultExpandedKeys = useMemo(
    () => previewTreeRows.map((row) => row.id),
    [previewTreeRows],
  );

  const transmitterOverrides = useMemo(
    () => overrideByEntityId(build.satelliteOverrides),
    [build.satelliteOverrides],
  );

  const collisionWarning = useMemo(() => {
    const entries = spacecraftNames
      ? [...new Map(previewEntries.map((e) => [e.satelliteId, e])).values()].map((entry) => ({
          id: entry.satelliteId,
          encodedName: entry.encodedName,
        }))
      : previewEntries.map((entry) => ({
          id: entry.transmitterId,
          encodedName: entry.encodedName,
        }));
    const groups = findEncodedNameCollisions(entries);
    if (groups.length === 0) return null;
    return groups
      .map((group) => {
        const labels = group.ids
          .map((id) => {
            if (spacecraftNames) {
              return previewEntries.find((e) => e.satelliteId === id)?.satelliteName ?? id;
            }
            return previewEntries.find((e) => e.transmitterId === id)?.transmitterLabel ?? id;
          })
          .join(', ');
        return `"${group.encodedName}" — ${labels}`;
      })
      .join('; ');
  }, [previewEntries, spacecraftNames]);

  /**
   * Live "why did this enabled satellite/transmitter not show up in the preview above" (#1085
   * follow-up) — computed the same way `previewEntries` is, from the same `enabledSatellites`,
   * so it updates as the operator toggles satellites/transmitters, no session or write required.
   * Resolves display names locally rather than in the pure `getSatelliteKepsExclusions` function
   * so that function can stay in `src/app/services/` without a UI-shaped return type.
   */
  interface ResolvedExclusion extends SatelliteKepsExclusion {
    satelliteName: string;
    transmitterLabel: string | null;
  }
  const exclusionEntries = useMemo<ResolvedExclusion[]>(() => {
    if (!exclusions.length) return [];
    const satelliteById = new Map(enabledSatellites.map((s) => [s.id, s]));
    return exclusions.map((exclusion) => {
      const satellite = satelliteById.get(exclusion.satelliteId);
      const transmitter = satellite?.transmitters.find((t) => t.id === exclusion.transmitterId);
      return {
        ...exclusion,
        satelliteName: satellite?.name ?? exclusion.satelliteId,
        transmitterLabel: transmitter?.label ?? null,
      };
    });
  }, [exclusions, enabledSatellites]);

  const exclusionColumns = useMemo<DataTableColumn<ResolvedExclusion>[]>(
    () => [
      { key: 'satelliteName', header: 'Satellite', render: (r) => r.satelliteName },
      {
        key: 'transmitterLabel',
        header: 'Transmitter',
        render: (r) => r.transmitterLabel ?? '—',
      },
      { key: 'reason', header: 'Reason', render: (r) => r.reason },
    ],
    [],
  );

  const previewColumns: DataTableColumn<SatellitePreviewRow>[] = [
    {
      key: 'name',
      header: spacecraftNames ? 'Radio' : 'Satellite',
      render: (r) => {
        if (isPreviewParentRow(r)) return r.satelliteName;
        if (!spacecraftNames) return r.transmitterLabel;
        const candidates = r.slotCandidates ?? [];
        if (candidates.length === 0) return '(none)';
        if (candidates.length === 1) return openGd77CandidateLabel(candidates[0]!);
        const slot = r.slot;
        if (slot == null) return r.transmitterLabel || '—';
        return (
          <Select
            size="xs"
            aria-label={`Choose transmitter for ${OPENGD77_SATELLITE_SLOT_LABELS[slot]}`}
            data={candidates.map((candidate) => ({
              value: candidate.transmitterId,
              label: openGd77CandidateLabel(candidate),
            }))}
            value={r.transmitterId || null}
            onChange={(value) => {
              if (!value) return;
              setSlotWinner(slot, value, candidates);
            }}
            onClick={(event) => event.stopPropagation()}
          />
        );
      },
    },
    ...(spacecraftNames
      ? [
          {
            key: 'slot',
            header: 'Slot',
            render: (r: SatellitePreviewRow) => {
              if (isPreviewParentRow(r) || r.slot == null) return '—';
              return OPENGD77_SATELLITE_SLOT_LABELS[r.slot];
            },
          } satisfies DataTableColumn<SatellitePreviewRow>,
        ]
      : []),
    {
      key: 'encodedName',
      header: 'Encoded name',
      render: (r) => {
        if (spacecraftNames) {
          if (!isPreviewParentRow(r)) return '—';
          const override = transmitterOverrides.get(r.id)?.wireName?.trim();
          const committed = override ?? '';
          return (
            <SatelliteEncodedNameCell
              entry={{
                satelliteId: r.id,
                satelliteName: r.satelliteName,
                transmitterId: r.id,
                transmitterLabel: r.satelliteName,
                mode: null,
                encodedName: r.encodedName,
                satelliteWireName: r.encodedName,
                generatedWireName: r.encodedName,
                suggestedFamiliarEncoded: r.suggestedFamiliarEncoded,
                suggestedOscarEncoded: r.suggestedOscarEncoded,
                hasWireNameOverride: r.hasWireNameOverride,
                uplinkHz: null,
                downlinkHz: null,
                nameTruncated: r.nameTruncated,
              }}
              nameLimit={nameLimit}
              editing={editingEntityId === r.id}
              committedWireName={committed}
              onStartEdit={() => setEditingEntityId(r.id)}
              onCancelEdit={() => setEditingEntityId(null)}
              onWireNameChange={(wireName) => setEntityWireName(r.id, wireName)}
            />
          );
        }
        if (isPreviewParentRow(r)) return '—';
        const override = transmitterOverrides.get(r.transmitterId)?.wireName?.trim();
        const committed = override ?? '';
        return (
          <SatelliteEncodedNameCell
            entry={r}
            nameLimit={nameLimit}
            editing={editingEntityId === r.transmitterId}
            committedWireName={committed}
            onStartEdit={() => setEditingEntityId(r.transmitterId)}
            onCancelEdit={() => setEditingEntityId(null)}
            onWireNameChange={(wireName) => setEntityWireName(r.transmitterId, wireName)}
          />
        );
      },
    },
    {
      key: 'mode',
      header: 'Mode',
      render: (r) => (isPreviewParentRow(r) ? '—' : (r.mode ?? '—')),
    },
    {
      key: 'uplinkHz',
      header: 'Uplink',
      render: (r) =>
        isPreviewParentRow(r) || r.uplinkHz == null ? '—' : (formatMhz(r.uplinkHz) ?? '—'),
    },
    {
      key: 'downlinkHz',
      header: 'Downlink',
      render: (r) =>
        isPreviewParentRow(r) || r.downlinkHz == null ? '—' : (formatMhz(r.downlinkHz) ?? '—'),
    },
  ];

  if (!egress) {
    return <Navigate to={`/builds/${build.id}/export`} replace />;
  }

  return (
    <div className={classes.page}>
      <div className={classes.header}>
        <h1 className={classes.title}>Satellite keps</h1>
        <p className={classes.subtitle}>
          Preview and write the library&apos;s enabled satellites to this build&apos;s radio.
          Separate from the codeplug Write on Export — no prior Read/hydration required.
          {' · '}
          <KepsLastUpdated
            iso={activeProject?.satelliteLibraryLastUpdated}
            libraryHref="/library/satellite-keps"
          />
        </p>
      </div>
      <Stack gap="md">
        {!serialOk ? <Alert color="yellow">{getRadioSerialUnsupportedMessage()}</Alert> : null}
        <Panel title="Preview satellites to write">
          <Text size="sm" c="dimmed" mb="xs">
            Exactly what a Write Keps would send right now, from the library&apos;s current enabled
            satellites — no session or write required. Expand a spacecraft to see each packed radio
            {spacecraftNames
              ? ' slot. Pick a candidate in the Radio column when a slot has more than one.'
              : ' (transmitter) row.'}{' '}
            Use the edit control beside an encoded name to pin Familiar or OSCAR suggestions, or
            type a custom name (≤{nameLimit} characters).
          </Text>
          {collisionWarning ? (
            <Alert color="yellow" title="Duplicate encoded names" mb="sm">
              <Text size="sm">{collisionWarning}</Text>
            </Alert>
          ) : null}
          <DataTable
            key={previewDefaultExpandedKeys.join(',') || 'empty'}
            columns={previewColumns}
            rows={previewTreeRows}
            getRowId={(r) => r.id}
            nested
            getChildren={(r) => (isPreviewParentRow(r) ? r.children : undefined)}
            getRowVariant={(r) => (isPreviewParentRow(r) ? 'nestParent' : undefined)}
            defaultExpandedKeys={previewDefaultExpandedKeys}
            totalRowCount={previewEntries.length}
            emptyMessage="No satellites are currently eligible to write."
          />
        </Panel>
        {exclusionEntries.length > 0 ? (
          <Panel title="Excluded from write" collapsible defaultCollapsed>
            <Text size="sm" c="dimmed" mb="xs">
              Enabled satellites/transmitters that would not appear in the preview above, and why —
              computed live from the library, no session or write required.
            </Text>
            <DataTable
              columns={exclusionColumns}
              rows={exclusionEntries}
              getRowId={(r) => `${r.satelliteId}-${r.transmitterId ?? 'satellite'}`}
              totalRowCount={exclusionEntries.length}
              emptyMessage="Nothing excluded."
            />
          </Panel>
        ) : null}
        {!writeHidden ? (
          <Group>
            <Button
              variant="primary"
              size="sm"
              disabled={!serialOk || writeDialog.busy}
              onClick={() =>
                writeDialog.open({ codeplug: false, contacts: false, settings: false, keps: true })
              }
            >
              Write Keps
            </Button>
          </Group>
        ) : null}
      </Stack>
      {writeDialog.element}
    </div>
  );
}
