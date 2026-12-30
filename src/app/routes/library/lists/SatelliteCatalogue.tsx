import { useState } from 'react';
import { Alert, Group, Stack } from '@mantine/core';
import {
  withSatelliteDefaults,
  isSatelliteTracked,
} from '@core/domain/satellite/satelliteSelection.ts';
import type { Satellite } from '@core/models/satellite.ts';
import {
  browseSatelliteCatalogue,
  reviewSatelliteTransmitters,
} from '@app/services/satelliteCatalogue.ts';
import type { ProjectPersistence } from '@integrations/persistence/index.ts';
import { persistence } from '@app/state/persistence.ts';
import { Button, Checkbox, Panel, TextInput } from '@app/components/v2/index.ts';

import { frequencyLabel, distinctVisibleModes } from './satelliteKepsListHelpers.ts';

type Proposal = { original: Satellite; draft: Satellite; adding: boolean };

export function SatelliteCatalogue({
  projectId,
  rows,
  deviceStore,
}: {
  projectId: string;
  rows: Satellite[];
  deviceStore?: ProjectPersistence;
}) {
  const store = deviceStore ?? persistence;
  const [list, setList] = useState<Satellite[] | null>(null);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState('');
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const candidates = reviewing ? rows : list;
  const matches = candidates?.filter(
    (s) =>
      (reviewing || !rows.some((r) => r.noradId === s.noradId)) &&
      (s.name + ' ' + s.noradId).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const draft = proposal?.draft;
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Catalogue unavailable. Please retry.');
    } finally {
      setBusy(false);
    }
  }
  function browse(saved: boolean) {
    setReviewing(saved);
    setQuery('');
    setList(null);
    setNotice('');
    setError('');
    if (!saved) void run(async () => setList(await browseSatelliteCatalogue(projectId, rows)));
  }
  function preview(candidate: Satellite) {
    const row =
      deviceStore && !reviewing ? withSatelliteDefaults(candidate, { tracked: true }) : candidate;
    setMode('');
    void run(async () => {
      try {
        const review = await reviewSatelliteTransmitters(row);
        setProposal({ original: row, draft: review.satellite, adding: !reviewing });
        setNotice(
          review.added +
            ' new · ' +
            review.updated +
            ' changed · ' +
            review.unchanged +
            ' unchanged',
        );
      } catch (e) {
        if (!reviewing) setProposal({ original: row, draft: row, adding: true });
        throw e;
      }
    });
  }
  function confirm() {
    if (!proposal || !draft) return;
    void run(async () => {
      if (proposal.adding) {
        const saved = await store.listSatellites(projectId);
        if (saved.some((s) => s.noradId === draft.noradId))
          throw new Error('Already saved. Close and review the saved entry.');
        const result = await store.putSatellitesBatch([{ row: draft, expectedRevision: null }]);
        if (!result.results[0]?.ok) throw new Error('Could not save this spacecraft. Retry.');
      } else {
        const result = await store.putSatellite(draft, proposal.original.revision);
        if (!result.ok)
          throw new Error('This spacecraft changed. Cancel and review the latest data.');
      }
      setProposal(null);
      setNotice(draft.name + ' saved.');
    });
  }
  return (
    <Stack gap="xs">
      <Group gap="xs">
        <Button
          size="sm"
          variant={rows.length ? 'secondary' : 'primary'}
          disabled={busy || !!proposal}
          onClick={() => browse(false)}
        >
          Browse catalogue
        </Button>
        {!!rows.length && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy || !!proposal}
            onClick={() => browse(true)}
          >
            Review catalogue changes
          </Button>
        )}
        {busy && <span role="status">Working…</span>}
      </Group>
      {error && (
        <Alert role="alert" color="red">
          {error}
        </Alert>
      )}
      {notice && <span role="status">{notice}</span>}
      {proposal && draft ? (
        <Panel
          title={draft.name + ' · NORAD ' + draft.noradId}
          sub={
            deviceStore
              ? 'Review SatNOGS frequencies for your list on this device.'
              : 'Review SatNOGS frequencies. Saving applies all listed changes to the library. Tick the pairs to use by default on radios.'
          }
        >
          <Stack gap="sm">
            {proposal.adding && (
              <Group>
                <label>
                  <Checkbox
                    checked={isSatelliteTracked(draft)}
                    onCheckedChange={(tracked) =>
                      setProposal({ ...proposal, draft: withSatelliteDefaults(draft, { tracked }) })
                    }
                  />{' '}
                  Track
                </label>
                {!deviceStore && (
                  <label>
                    <Checkbox
                      checked={draft.enabled}
                      onCheckedChange={(enabled) =>
                        setProposal({
                          ...proposal,
                          draft: withSatelliteDefaults(draft, { enabled }),
                        })
                      }
                    />{' '}
                    Include spacecraft by default
                  </label>
                )}
              </Group>
            )}
            {!draft.transmitters.length ? (
              <span>
                No frequencies available.{!deviceStore && ' You can edit these manually later.'}
              </span>
            ) : (
              <label>
                Preview mode{' '}
                <select value={mode} onChange={(e) => setMode(e.target.value)}>
                  <option value="">All modes</option>
                  {distinctVisibleModes([draft]).map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
            )}
            {draft.transmitters
              .filter((t) => !mode || t.mode === mode)
              .map((t) => {
                const old = proposal.original.transmitters.find((r) => r.id === t.id);
                const changed = old && old.satnogsSyncedAt !== t.satnogsSyncedAt;
                return (
                  <div key={t.id}>
                    {changed && (
                      <div>
                        Previously {frequencyLabel(old)} · {old.satnogsStatus}{' '}
                        {old.satnogsAlive === false ? 'inactive' : ''}
                      </div>
                    )}
                    <label>
                      {!deviceStore && (
                        <Checkbox
                          disabled={t.dismissed}
                          checked={t.includeInWrite}
                          onCheckedChange={(includeInWrite) =>
                            setProposal({
                              ...proposal,
                              draft: {
                                ...draft,
                                transmitters: draft.transmitters.map((r) =>
                                  r.id === t.id ? { ...r, includeInWrite } : r,
                                ),
                              },
                            })
                          }
                        />
                      )}{' '}
                      {!old ? 'New · ' : ''}
                      {frequencyLabel(t)} · {t.satnogsStatus}{' '}
                      {t.satnogsAlive === false ? 'inactive' : ''} {t.dismissed ? 'hidden' : ''}
                    </label>
                  </div>
                );
              })}
            <Group>
              <Button disabled={busy || !!mode} onClick={confirm}>
                {proposal.adding
                  ? deviceStore
                    ? 'Add to my tracking list'
                    : 'Add to library'
                  : 'Apply catalogue changes'}
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setProposal(null);
                  setNotice('');
                  setError('');
                }}
              >
                Cancel
              </Button>
              {mode && 'Show all modes before saving.'}
            </Group>
          </Stack>
        </Panel>
      ) : (
        matches && (
          <Panel
            title={reviewing ? 'Check SatNOGS frequencies' : 'Add a spacecraft'}
            sub="Choose a spacecraft to preview its frequencies and modes."
          >
            <Stack gap="xs">
              <TextInput
                aria-label="Search catalogue"
                placeholder="Name or NORAD ID"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div style={{ maxHeight: 220, overflowY: 'auto' }}>
                {matches.length === 0
                  ? 'No matching spacecraft.'
                  : matches.map((row) => (
                      <div key={row.id}>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => preview(row)}
                        >
                          {row.name} · {row.noradId}
                        </Button>
                      </div>
                    ))}
              </div>
              <Group>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setList(null);
                    setReviewing(false);
                    setNotice('');
                    setError('');
                  }}
                >
                  Close catalogue
                </Button>
              </Group>
            </Stack>
          </Panel>
        )
      )}
    </Stack>
  );
}
