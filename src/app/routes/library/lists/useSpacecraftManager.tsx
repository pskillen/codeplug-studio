import { useState } from 'react';
import { Alert, Group, Menu, Stack, Switch } from '@mantine/core';
import { SatelliteInclusion } from '@app/components/builds/satelliteKeps/SatelliteInclusion.tsx';
import type { SatelliteTarget } from '@app/components/builds/satelliteKeps/SatelliteChoices.tsx';
import { IconDots } from '@tabler/icons-react';
import { Link } from 'react-router-dom';
import {
  buildChoice,
  reviewSpacecraft,
  type SpacecraftAction,
  type SpacecraftEdit,
  type SpacecraftSnapshot,
} from '@core/domain/satellite/spacecraftEdit.ts';
import {
  isSatelliteTracked,
  withSatelliteSelection,
} from '@core/domain/satellite/satelliteSelection.ts';
import type { Satellite } from '@core/models/satellite.ts';
import { Button, Checkbox, ModalShell } from '@app/components/v2/index.ts';
import { kepsWriteChecks, kepsExcludedLabel } from '@app/services/satelliteKepsWriteAdapters.ts';
import { persistence } from '@app/state/persistence.ts';
import {
  kepsTargets,
  type BuildWriteTarget,
} from '@app/components/SatelliteKepsWriteTargetModal/loadKepsTargets.ts';
import styles from './SatelliteKepsListPage.module.css';

type Review = ReturnType<typeof reviewSpacecraft>;
function impact(rows: Satellite[]) {
  return {
    tracked: rows.filter(isSatelliteTracked).length,
    enabled: rows.filter((s) => s.enabled).length,
  };
}

function renderImpact(review: Review) {
  const { edit, rows, selected, changed, action } = review;
  const before = impact(edit.before.rows);
  const after = impact(rows);
  const targets = kepsTargets(edit.before.builds, edit.before.paths);
  const now = new Date();
  const named = edit.before.builds.find((b) => action.scope === 'build' && b.id === action.buildId);
  return (
    <Stack gap="xs">
      <strong>
        {changed.length} of {selected.length} selected will change ·{' '}
        {selected.length - changed.length} already match
      </strong>
      {action.scope === 'delete' && (
        <Alert color="red">
          Removes the saved orbits, {selected.reduce((n, r) => n + r.transmitters.length, 0)}{' '}
          frequency pairs and related choices from this project. Other projects stay unchanged.
        </Alert>
      )}
      <div>
        Tracked {before.tracked} → {after.tracked} · Radio defaults on {before.enabled} →{' '}
        {after.enabled}
      </div>
      {targets.map(({ key, label, egress, build }) => {
        const updates = edit.builds.find((b) => b.id === build.id);
        const from = kepsWriteChecks(
          egress.profileId,
          edit.before.rows,
          build.satelliteOverrides,
          now,
        );
        const to = kepsWriteChecks(
          egress.profileId,
          rows,
          (updates ?? build).satelliteOverrides,
          now,
        );
        const reasons = to.exclusions.filter((e) => selected.some((s) => s.id === e.satelliteId));
        return (
          <div key={key}>
            <strong>{label}</strong> · {from.eligible} → {to.eligible} / {to.capacity?.max} slots
            {action.scope === 'delete' && updates && (
              <div>
                Removes {build.satelliteOverrides.length - updates.satelliteOverrides.length} saved
                choices
              </div>
            )}
            {to.capacity && to.eligible > to.capacity.max && (
              <div>Over capacity by {to.eligible - to.capacity.max}</div>
            )}
            {!!reasons.length && (
              <details>
                <summary>Unavailable on this radio ({reasons.length})</summary>
                {reasons.map((e, i) => (
                  <div key={i}>
                    {kepsExcludedLabel(rows, e)} · {e.reason}
                  </div>
                ))}
              </details>
            )}
          </div>
        );
      })}
      {action.scope === 'delete' &&
        edit.builds
          .filter((b) => !targets.some((t) => t.build.id === b.id))
          .map((b) => <div key={b.id}>{b.name} · removes saved choices</div>)}
      <div>No data is sent to a radio.</div>
      <ul>
        {selected.map((row) => {
          const choice = named && buildChoice(named, row.id);
          return (
            <li key={row.id}>
              {row.name} · NORAD {row.noradId}
              {choice &&
                (choice === 'inherit'
                  ? ' · inherits ' + (row.enabled ? 'on' : 'off')
                  : ' · ' + choice)}
              {changed.includes(row) ? ' · will change' : ' · already matches'}
            </li>
          );
        })}
      </ul>
    </Stack>
  );
}

export function useSpacecraftManager(
  snapshot: SpacecraftSnapshot,
  project: string,
  scope: 'track' | 'default' | BuildWriteTarget,
  disabled: boolean,
  focus: string | null,
  shortcut: string | null,
  target?: SatelliteTarget,
  initiallyStale = false,
) {
  const [staleOnly, setStaleOnly] = useState(initiallyStale);
  const [ids, setIds] = useState(new Set<string>());
  const [pending, setPending] = useState<{ review: Review; title: string }>();
  const [undo, setUndo] = useState<{ edit: SpacecraftEdit; label: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const build = typeof scope === 'object' ? scope.build : null;
  const blocked = busy || disabled;
  function select(rows: Satellite[]) {
    setIds(new Set(rows.map((r) => r.id)));
  }
  async function apply(edit: SpacecraftEdit, label?: string) {
    if (blocked) return;
    target?.onBusyChange?.(true);
    setBusy(true);
    setError('');
    try {
      const inverse = await persistence.applySpacecraftEdit(edit);
      if (!inverse)
        throw new Error(
          'The project changed. Nothing was saved. Review the latest spacecraft and builds before trying again.',
        );
      const saved = inverse.before.builds.find((b) => b.id === target?.build.id);
      if (saved) target?.onChanged(saved);
      setUndo(label ? { edit: inverse, label } : undefined);
      select([]);
    } catch (e) {
      if (!label) setUndo(undefined);
      setError(e instanceof Error ? e.message : 'Could not save spacecraft.');
    } finally {
      setPending(undefined);
      target?.onBusyChange?.(false);
      setBusy(false);
    }
  }
  function action(enabled: boolean): SpacecraftAction {
    return typeof scope === 'object'
      ? { scope: 'build', buildId: scope.build.id, choice: enabled ? 'include' : 'exclude' }
      : { scope, enabled };
  }
  function change(rows: Satellite[], action: SpacecraftAction, quick = false) {
    const review = reviewSpacecraft(snapshot, new Set(rows.map((r) => r.id)), action);
    const title =
      action.scope === 'delete'
        ? 'Delete from ' + project + ' library'
        : action.scope === 'track'
          ? (action.enabled ? 'Track' : 'Stop tracking') + ' in ' + project
          : action.scope === 'build'
            ? (action.choice === 'inherit'
                ? 'Use library default on '
                : action.choice === 'include'
                  ? 'Include on '
                  : 'Exclude on ') + build?.name
            : (action.enabled ? 'Include' : 'Exclude') + ' by default in ' + project;
    if (quick) void apply(review.edit, title + ' · ' + rows[0]?.name);
    else setPending({ review, title });
  }
  // A link from a pass can open a review once. Freeze its snapshot until cancelled or applied.
  const [handled, setHandled] = useState(false);
  if (!handled && !disabled && focus && (shortcut === 'stop' || shortcut === 'delete')) {
    setHandled(true);
    const row = snapshot.rows.find((s) => s.id === focus);
    if (row)
      change(
        [row],
        shortcut === 'delete' ? { scope: 'delete' } : { scope: 'track', enabled: false },
      );
  }
  const remove = { scope: 'delete' } as const;
  const inherit = { scope: 'build', choice: 'inherit', buildId: build?.id ?? '' } as const;
  return {
    busy,
    blocked,
    staleOnly,
    toggleStale() {
      select([]);
      setStaleOnly(!staleOnly);
    },
    pair(id: string, label: string, value: ReturnType<typeof buildChoice>) {
      if (!build) return;
      const satelliteOverrides = withSatelliteSelection(build.satelliteOverrides, id, value);
      void apply(
        { before: snapshot, rows: [], builds: [{ ...build, satelliteOverrides }], remove: [] },
        build.name + ' · ' + label,
      );
    },
    buildOnly: !!target,
    tracking: scope === 'track',
    controls: (row: Satellite) => {
      const on = scope === 'track' ? isSatelliteTracked(row) : row.enabled;
      return (
        <>
          <Checkbox
            aria-label={'Select ' + row.name}
            checked={ids.has(row.id)}
            onCheckedChange={(checked) =>
              setIds((prev) => {
                const next = new Set(prev);
                if (checked) next.add(row.id);
                else next.delete(row.id);
                return next;
              })
            }
          />
          {build ? (
            <SatelliteInclusion
              build={build}
              id={row.id}
              label={row.name}
              enabled={on}
              disabled={blocked}
              onChange={(value) =>
                change([row], value === 'inherit' ? inherit : action(value === 'include'), true)
              }
            />
          ) : (
            <Switch
              aria-label={(scope === 'track' ? 'Track ' : 'Include by default ') + row.name}
              checked={on}
              disabled={blocked}
              onChange={() => change([row], action(!on), true)}
            />
          )}
          {!target && (
            <Menu position="bottom-end">
              <Menu.Target>
                <Button variant="ghost" size="sm" aria-label={'Actions for ' + row.name}>
                  <IconDots size={18} />
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item component={Link} to={'/library/satellite-keps/' + row.id}>
                  Edit frequencies
                </Menu.Item>
                <Menu.Item
                  component={Link}
                  to={'/tracking/satellites/' + row.id + '?source=library'}
                >
                  View passes
                </Menu.Item>
                <Menu.Item color="red" disabled={blocked} onClick={() => change([row], remove)}>
                  Delete from {project} library…
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          )}
        </>
      );
    },
    toolbar: (visible: Satellite[], stale: Satellite[], showStale: () => void) => (
      <Group gap="xs">
        {!staleOnly && (
          <Button
            variant="secondary"
            size="sm"
            disabled={!stale.length}
            onClick={() => {
              select(stale);
              showStale();
            }}
          >
            Select all stale ({stale.length})
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          disabled={!visible.length}
          onClick={() => select(visible)}
        >
          Select all matches ({visible.length})
        </Button>
      </Group>
    ),
    footer: (visible: Satellite[]) => {
      const selected = visible.filter((row) => ids.has(row.id));
      return (
        <>
          {!!selected.length && (
            <div className={styles.bulk}>
              <Group gap="xs">
                <strong>
                  {selected.length} selected ·{' '}
                  {build?.name ?? (scope === 'track' ? 'Track' : 'Radio defaults')}
                </strong>
                <Button size="sm" variant="ghost" onClick={() => select([])}>
                  Clear
                </Button>
              </Group>
              <Group gap="xs">
                <Button
                  size="sm"
                  disabled={blocked}
                  onClick={() => change(selected, action(false))}
                >
                  {scope === 'track' ? 'Stop tracking' : 'Exclude'}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={blocked}
                  onClick={() => change(selected, action(true))}
                >
                  {scope === 'track' ? 'Track' : 'Include'}
                </Button>
                {build && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={blocked}
                    onClick={() => change(selected, inherit)}
                  >
                    Use library default
                  </Button>
                )}
                {!target && (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={blocked}
                    onClick={() => change(selected, remove)}
                  >
                    Delete…
                  </Button>
                )}
              </Group>
            </div>
          )}
          {pending && (
            <ModalShell
              open
              dismissible={!busy}
              title={pending.title + '?'}
              onClose={() => setPending(undefined)}
              footer={
                <>
                  <Button disabled={busy} variant="secondary" onClick={() => setPending(undefined)}>
                    Cancel
                  </Button>
                  <Button
                    disabled={blocked || !pending.review.changed.length}
                    variant={pending.review.action.scope === 'delete' ? 'destructive' : 'primary'}
                    onClick={() =>
                      void apply(
                        pending.review.edit,
                        pending.title + ' · ' + pending.review.changed.length,
                      )
                    }
                  >
                    {pending.review.action.scope === 'delete' ? 'Delete ' : 'Apply to '}
                    {pending.review.changed.length}
                  </Button>
                </>
              }
            >
              <p>
                {project} ·{' '}
                {pending.review.action.scope === 'default'
                  ? 'Only builds following the default change. Explicit choices stay in place.'
                  : pending.review.action.scope === 'build'
                    ? 'Tracking, defaults and other builds stay unchanged.'
                    : pending.review.action.scope === 'track'
                      ? 'Radio choices stay unchanged.'
                      : 'Project-wide deletion'}
              </p>
              {renderImpact(pending.review)}
            </ModalShell>
          )}
        </>
      );
    },
    notice: (
      <>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        {undo && (
          <Group role="status" gap="xs" justify="space-between">
            {undo.label}
            <Button
              variant="secondary"
              size="sm"
              disabled={blocked}
              onClick={() => void apply(undo.edit)}
            >
              Undo
            </Button>
          </Group>
        )}
      </>
    ),
  };
}
