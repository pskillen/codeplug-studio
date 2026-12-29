import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Group, Stack } from '@mantine/core';
import {
  isSatelliteTracked,
  withSatelliteSelection,
} from '@core/domain/satellite/satelliteSelection.ts';
import { overrideByEntityId, upsertOverride } from '@core/domain/formatBuildOverrides.ts';
import { OPENGD77_SATELLITE_SLOT_LABELS } from '@core/radios/opengd77/satelliteCapability.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { Satellite } from '@core/models/satellite.ts';

import type { useSpacecraftManager } from '@app/routes/library/lists/useSpacecraftManager.tsx';
import KepsRefreshNotice from '@app/components/library/KepsRefreshNotice.tsx';
import { useOrbitAge, orbitAge } from '@app/hooks/useOrbitAge.ts';
import { useSatelliteKepsRefresh } from '@app/hooks/useSatelliteKepsRefresh.ts';
import { usePersistedEntityListSort } from '@app/hooks/usePersistedEntityListSort.ts';
import { DATATABLE_NAME_SORT_KEY } from '@app/lib/dataTable/sort.ts';
import { useProjects } from '@app/state/useProjects.ts';
import { persistence } from '@app/state/persistence.ts';
import { BuildService } from '@app/state/buildService.ts';
import { kepsWriteChecks } from '@app/services/satelliteKepsWriteAdapters.ts';

import {
  frequencyLabel,
  distinctVisibleModes,
  satelliteHasVisibleMode,
} from '@app/routes/library/lists/satelliteKepsListHelpers.ts';
import { Button, TextInput } from '../../v2/index.ts';
import { SatelliteEncodedNameCell } from './SatelliteEncodedNameCell.tsx';
import { satelliteFit } from './satelliteFit.ts';
import styles from './SatelliteChoices.module.css';

const service = new BuildService(persistence);
type Overrides = RadioBuild['satelliteOverrides'];
export interface SatelliteTarget {
  build: RadioBuild;
  egress: EgressPath;
  onChanged: (build: RadioBuild) => void;
  onBusyChange?: (busy: boolean) => void;
}
interface Props {
  rows: Satellite[];
  target?: SatelliteTarget;
  focus?: string | null;
  review?: (blocked: boolean) => ReactNode;
  manager?: ReturnType<typeof useSpacecraftManager>;
  stale?: boolean;
  inline?: boolean;
  search?: {
    nameFilter: string;
    nameFilterInput: string;
    setNameFilter: (input: string) => void;
    nameFilterPending: boolean;
  };
}

export function SatelliteChoices({
  rows,
  target,
  focus,
  review,
  manager,
  stale,
  inline,
  search,
}: Props) {
  const { activeProject } = useProjects();
  const keps = useSatelliteKepsRefresh();
  const { refresh, refreshing } = keps;
  const { thresholdDays } = useOrbitAge();
  const staleGroup = useRef<HTMLDetailsElement>(null);
  const [revealStale, setRevealStale] = useState(stale ? 1 : 0);
  useEffect(() => {
    if (revealStale && staleGroup.current) {
      staleGroup.current.open = true;
      staleGroup.current.scrollIntoView?.({ block: 'start' });
    }
  }, [revealStale]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [undo, setUndo] = useState<{ revision: number; previous: Overrides } | null>(null);
  const [editing, setEditing] = useState('');
  const [localQuery, setLocalQuery] = useState('');
  const query = search?.nameFilter ?? localQuery;
  const [mode, setMode] = useState('');
  const [filter, setFilter] = useState('');
  const [sortState, rememberSort] = usePersistedEntityListSort('satellite-keps', {
    columnKey: DATATABLE_NAME_SORT_KEY,
    direction: 'asc',
  });
  const sort =
    (sortState.direction === 'desc' ? '-' : '') +
    (sortState.columnKey === DATATABLE_NAME_SORT_KEY ? 'name' : sortState.columnKey);
  function setSort(value: string) {
    const key = value.replace('-', '');
    rememberSort({
      columnKey: key === 'name' ? DATATABLE_NAME_SORT_KEY : key,
      direction: value.startsWith('-') ? 'desc' : 'asc',
    });
  }
  const focused = useRef<HTMLDetailsElement>(null);
  const build = target?.build;
  const profile = target?.egress.profileId;
  const overrides = build?.satelliteOverrides;
  const byId = overrideByEntityId(overrides);
  const checked = activeProject?.satelliteLibraryLastUpdated;
  const { now, result } = useMemo(() => {
    const now = new Date();
    return {
      now,
      result: profile ? kepsWriteChecks(profile, rows, overrides, now, checked) : null,
    };
  }, [profile, rows, overrides, checked]);
  const capacity = result?.capacity;
  const fit = useMemo(
    () =>
      profile && result && overrides ? satelliteFit(profile, rows, overrides, result, now) : null,
    [profile, result, overrides, rows, now],
  );
  useEffect(() => {
    if (focused.current) {
      focused.current.open = true;
      focused.current.scrollIntoView?.({ block: 'start' });
      focused.current.querySelector('summary')?.focus({ preventScroll: true });
    }
  }, [focus, rows.length]);

  async function save(next: Overrides, canUndo = false) {
    if (!build || !target || saving || refreshing) return;
    target.onBusyChange?.(true);
    setSaving(true);
    setSaveError('');
    try {
      const updated = { ...build, satelliteOverrides: next };
      const saved = await service.putBuild(updated, build.revision);
      if (!saved.ok) throw new Error('This build changed. Check its latest choices and retry.');
      setUndo(canUndo ? { revision: saved.revision, previous: build.satelliteOverrides } : null);
      target.onChanged({ ...updated, revision: saved.revision });
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not save build.');
    } finally {
      setSaving(false);
      target.onBusyChange?.(false);
    }
  }
  function choice(id: string, label: string, enabled: boolean) {
    if (!build) return null;
    const override = byId.get(id);
    return (
      <select
        disabled={saving || refreshing}
        aria-label={'This build · ' + label}
        value={override?.excluded ? 'exclude' : override?.forceInclude ? 'include' : 'inherit'}
        onChange={(event) =>
          void save(
            withSatelliteSelection(
              build.satelliteOverrides,
              id,
              event.target.value as 'include' | 'exclude' | 'inherit',
            ),
          )
        }
      >
        <option value="inherit">Inherit ({enabled ? 'on' : 'off'})</option>
        <option value="include">Include</option>
        <option value="exclude">Exclude</option>
      </select>
    );
  }
  const summary = rows.map((row) => {
    const entries = result?.entries.filter((e) => e.satelliteId === row.id) ?? [];
    const selected = result?.satellites.find((s) => s.id === row.id);
    const slots = selected && capacity ? capacity.countEligible([selected], overrides, now) : 0;
    const { days, kind } = orbitAge(row.epoch, now.getTime(), thresholdDays);
    const old = kind !== 'current';
    const reasons = result?.exclusions.filter((e) => e.satelliteId === row.id) ?? [];
    const omitted =
      !!build &&
      (!slots ||
        reasons.length > 0 ||
        row.transmitters.some((t) => !entries.some((e) => e.transmitterId === t.id)));
    return { row, entries, selected, slots, days, kind, old, reasons, omitted };
  });
  const visible = summary
    .filter(
      ({ row, slots, old, omitted }) =>
        (row.name + ' ' + row.noradId).toLowerCase().includes(query.trim().toLowerCase()) &&
        (!mode || satelliteHasVisibleMode(row, mode)) &&
        (!filter ||
          (filter === 'Old orbits'
            ? old
            : filter === 'Multiple slots'
              ? slots > 1
              : filter === 'On this radio'
                ? slots > 0
                : omitted)),
    )
    .sort((a, b) => {
      const direction = sort.startsWith('-') ? -1 : 1;
      const key = sort.replace('-', '');
      return (
        direction *
        (key === 'name'
          ? a.row.name.localeCompare(b.row.name)
          : key === 'epoch'
            ? a.row.epoch.localeCompare(b.row.epoch)
            : a.row.noradId - b.row.noradId)
      );
    });
  const oldRows = summary.filter((r) => r.old);
  const current = visible.filter((v) => v.kind === 'current');
  const aged = visible.filter((v) => v.kind === 'stale');
  const unknown = visible.filter((v) => v.kind === 'unknown');
  function renderRow({
    row,
    entries,
    slots,
    old,
    days,
    selected,
    reasons,
  }: (typeof visible)[number]) {
    const ids = [row.id, ...row.transmitters.map((t) => t.id)];
    const orbitOnly = slots > 0 && entries.every((e) => !e.transmitterId);
    return (
      <div key={row.id} className={manager ? styles.managed : undefined}>
        {manager && <div className={styles.controls}>{manager.controls(row)}</div>}
        <details className={styles.row} ref={row.id === focus ? focused : undefined}>
          <summary>
            <span className={styles.line}>
              <strong>{row.name}</strong>
              <span className={styles.dim}>NORAD {row.noradId}</span>
              <span className={old ? styles.warn : styles.dim}>
                {days !== null ? days + ' d old' : 'Unknown age'}
              </span>
              <strong>
                {build
                  ? slots
                    ? orbitOnly
                      ? 'Orbit only'
                      : slots + ' slot' + (slots === 1 ? '' : 's')
                    : 'Left out'
                  : manager && !manager.tracking
                    ? row.enabled
                      ? 'Default on'
                      : 'Default off'
                    : isSatelliteTracked(row)
                      ? 'Tracking'
                      : 'Track off'}
              </strong>
            </span>
          </summary>
          <div className={styles.body}>
            <div className={styles.dim}>
              {row.source} ·{' '}
              {days === null ? 'Unknown epoch' : 'Epoch ' + new Date(row.epoch).toLocaleString()}
            </div>

            {build && (
              <>
                {!manager && (
                  <div className={styles.choice}>
                    <strong>This build · {build.name}</strong>
                    {choice(row.id, row.name, row.enabled)}
                  </div>
                )}
                {!selected ? (
                  <span>
                    {byId.get(row.id)?.excluded
                      ? 'Excluded on this build'
                      : 'Off by library default'}
                  </span>
                ) : null}
                {selected && !slots && reasons.length === 0 && (
                  <span>No eligible frequency pair for this radio.</span>
                )}
                {reasons
                  .filter((r) => !r.transmitterId)
                  .map((r) => (
                    <span key={r.reason}>{r.reason}</span>
                  ))}
                {ids.some((id) => byId.has(id)) && (
                  <div>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={saving || refreshing}
                      onClick={() =>
                        void save(
                          build.satelliteOverrides.filter((o) => !ids.includes(o.libraryEntityId)),
                        )
                      }
                    >
                      Reset to defaults
                    </Button>{' '}
                    <span className={styles.dim}>
                      Clears this spacecraft’s build choices, names and slot pins.
                    </span>
                  </div>
                )}
                {(manager || inline) &&
                  capacity &&
                  entries.map((entry, index) => {
                    const entityId =
                      capacity.nameScope === 'spacecraft' ? row.id : entry.transmitterId;
                    const candidates = entry.slotCandidates ?? [];
                    const slot = entry.slot;
                    return (
                      <div className={styles.choice} key={slot ?? entityId}>
                        {(index === 0 || capacity.nameScope === 'transmitter') && (
                          <SatelliteEncodedNameCell
                            entry={entry}
                            nameLimit={capacity.nameLength}
                            editing={editing === entityId}
                            committedWireName={byId.get(entityId)?.wireName ?? ''}
                            onStartEdit={() => setEditing(entityId)}
                            onCancelEdit={() => setEditing('')}
                            onWireNameChange={(name) => {
                              setEditing('');
                              void save(
                                service.withWireNameOverride(
                                  build,
                                  'satelliteOverrides',
                                  entityId,
                                  name,
                                ).satelliteOverrides,
                              );
                            }}
                          />
                        )}
                        {capacity.nameScope === 'transmitter' && (
                          <span>{entry.transmitterLabel}</span>
                        )}
                        {slot && (
                          <span>
                            {OPENGD77_SATELLITE_SLOT_LABELS[slot]} ·{' '}
                            {entry.transmitterLabel || 'Empty'}
                          </span>
                        )}
                        {slot && candidates.length > 1 && (
                          <select
                            disabled={saving || refreshing}
                            aria-label={'Slot winner · ' + slot}
                            value={entry.transmitterId}
                            onChange={(e) => {
                              let next = build.satelliteOverrides;
                              for (const c of candidates)
                                next = upsertOverride(next, c.transmitterId, {
                                  satelliteBankSlot:
                                    c.transmitterId === e.target.value ? slot : undefined,
                                });
                              void save(next);
                            }}
                          >
                            {candidates.map((c) => (
                              <option key={c.transmitterId} value={c.transmitterId}>
                                {c.label} · {c.downlinkHz ?? '—'} Hz
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    );
                  })}
              </>
            )}
            {!row.transmitters.length && <span>No frequencies saved.</span>}
            {row.transmitters.map((t) => {
              const reason = t.dismissed
                ? 'Hidden – restore in Edit frequencies'
                : byId.get(t.id)?.excluded
                  ? 'Excluded on this build'
                  : !selected
                    ? null
                    : entries.some((e) => e.transmitterId === t.id)
                      ? 'On this radio'
                      : !t.includeInWrite && !byId.get(t.id)?.forceInclude
                        ? 'Off by library default'
                        : (reasons.find((r) => r.transmitterId === t.id)?.reason ??
                          (!t.uplinkHz && !t.downlinkHz
                            ? 'Missing frequencies'
                            : 'Alternate or unavailable pair'));
              return (
                <div key={t.id} className={styles.pair}>
                  <div className={styles.choice}>
                    <span>{frequencyLabel(t)}</span>
                    {!t.dismissed && choice(t.id, row.name + ' · ' + t.label, t.includeInWrite)}
                  </div>
                  {reason && <span className={styles.dim}>{reason}</span>}
                </div>
              );
            })}
            {!inline && (
              <Group>
                <Link to={'/library/satellite-keps/' + row.id}>Edit frequencies</Link>
                <Link to={'/tracking/satellites/' + row.id + '?source=library'}>View passes</Link>
              </Group>
            )}
          </div>
        </details>
      </div>
    );
  }
  return (
    <Stack gap="xs">
      <div className={styles.summary}>
        <Group justify="space-between" gap="xs">
          {inline && result && capacity ? (
            <strong>
              {build?.name} · {result.eligible} / {capacity.max} slots
            </strong>
          ) : result && capacity ? (
            <strong aria-live="polite">
              {result.spacecraftCount} spacecraft · {result.eligible} / {capacity.max} slots
            </strong>
          ) : (
            <strong>
              {manager && !manager.tracking
                ? rows.filter((row) => row.enabled).length + ' included by default'
                : rows.filter(isSatelliteTracked).length + ' tracked'}
            </strong>
          )}
          <Group gap="xs">
            <Button
              size="sm"
              variant="secondary"
              disabled={manager?.busy || saving || refreshing || !rows.length}
              onClick={async () => {
                target?.onBusyChange?.(true);
                try {
                  await refresh();
                  if (inline && target) target.onChanged(target.build);
                } finally {
                  target?.onBusyChange?.(false);
                }
              }}
            >
              {refreshing ? 'Updating…' : 'Update Keps'}
            </Button>
            {review?.(saving || refreshing || !!result?.refusals.length)}
          </Group>
        </Group>
        {manager?.notice}
      </div>
      {saveError && (
        <Alert color="red" role="alert">
          {saveError}
        </Alert>
      )}
      <KepsRefreshNotice keps={keps} />
      {!manager && oldRows.length > 0 && (
        <div className={styles.warn}>
          {oldRows.length} old or missing {oldRows.length === 1 ? 'orbit' : 'orbits'} ·{' '}
          {oldRows
            .slice(0, 3)
            .map((r) => r.row.name)
            .join(', ')}
          {oldRows.length > 3 ? '…' : ''}
        </div>
      )}
      {result?.refusals.map((r) => (
        <div className={styles.warn} key={r.message}>
          {capacity && result.eligible > capacity.max
            ? 'Leave out ' +
              (result.eligible - capacity.max) +
              (result.eligible - capacity.max === 1 ? ' slot' : ' slots') +
              ' on this build before writing.'
            : r.message}
        </div>
      ))}
      {fit && (
        <details className={styles.row}>
          <summary>Suggest a fit · {fit.count} slots</summary>
          <div className={styles.body}>
            Leave these secondary pairs off {build?.name} only. Keep every spacecraft.
            <ul>
              {fit.changes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
            <Button disabled={saving || refreshing} onClick={() => void save(fit.next, true)}>
              Apply
            </Button>
          </div>
        </details>
      )}
      {undo && undo.revision === build?.revision && (
        <Group>
          Fit applied to {build.name}.
          <Button
            size="sm"
            disabled={saving || refreshing}
            onClick={() => void save(undo.previous)}
          >
            Undo
          </Button>
        </Group>
      )}
      {!!rows.length && (
        <>
          <div className={styles.filters}>
            <TextInput
              aria-label="Search spacecraft"
              placeholder="Name or NORAD ID"
              value={search?.nameFilterInput ?? localQuery}
              onChange={(e) => (search?.setNameFilter ?? setLocalQuery)(e.target.value)}
            />
            <select
              aria-label="Filter by mode"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
            >
              <option value="">All modes</option>
              {distinctVisibleModes(rows).map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <select
              aria-label="Filter satellites"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">All spacecraft</option>
              {[
                'Old orbits',
                ...(build ? ['Multiple slots', 'On this radio', 'Left out'] : []),
              ].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <select
              aria-label="Sort satellites"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              {['name', 'noradId', 'epoch'].flatMap((key) =>
                [key, '-' + key].map((v) => (
                  <option key={v} value={v}>
                    {key === 'noradId' ? 'NORAD ID' : key === 'epoch' ? 'Epoch' : 'Name'}{' '}
                    {v === key ? '↑' : '↓'}
                  </option>
                )),
              )}
            </select>
          </div>
          {manager?.toolbar(
            search?.nameFilterPending ? [] : visible.map((v) => v.row),
            summary.filter((v) => v.kind === 'stale').map((v) => v.row),
            () => {
              (search?.setNameFilter ?? setLocalQuery)('');
              setMode('');
              setFilter('');
              setRevealStale((n) => n + 1);
            },
          )}
          {!visible.length && <p>No spacecraft match these filters.</p>}
        </>
      )}
      {!manager ? (
        visible.map(renderRow)
      ) : (
        <>
          {current.length > 0 && <strong>Current orbits · {current.length}</strong>}
          {current.map(renderRow)}
          {aged.length > 0 && (
            <details
              className={styles.aged}
              ref={staleGroup}
              open={
                !!revealStale ||
                !!query ||
                !!filter ||
                !!mode ||
                aged.some((v) => v.row.id === focus)
              }
            >
              <summary>
                Stale orbits · {aged.length} · {thresholdDays} days or older
              </summary>
              <p>Pass timing may be inaccurate. Update Keps before relying on these predictions.</p>
              <Stack gap="xs">{aged.map(renderRow)}</Stack>
            </details>
          )}
          {unknown.length > 0 && (
            <details
              className={styles.aged}
              open={!!query || !!filter || !!mode || unknown.some((v) => v.row.id === focus)}
            >
              <summary>Unknown orbit age · {unknown.length}</summary>
              <p>Missing or invalid epoch. Pass timing may be unreliable.</p>
              <Stack gap="xs">{unknown.map(renderRow)}</Stack>
            </details>
          )}
          {manager.footer}
        </>
      )}
    </Stack>
  );
}
