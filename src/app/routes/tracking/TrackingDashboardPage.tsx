import { useSatelliteKepsRefresh } from '@app/hooks/useSatelliteKepsRefresh.ts';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { IconAdjustmentsHorizontal } from '@tabler/icons-react';
import { useMediaQuery } from '@mantine/hooks';
import { useSourceRows, useTrackingSource } from './trackingSourceContext.ts';
import { useOrbitAge } from '@app/hooks/useOrbitAge.ts';
import KepsRefreshNotice from '@app/components/library/KepsRefreshNotice.tsx';
import PassList from './PassList.tsx';
import LibraryInventoryHeader from '../../components/library/LibraryInventoryHeader.tsx';

import { Button, DesignSystemV2Provider, SegmentedControl } from '../../components/v2/index.ts';
import SatelliteTrackMap from '../../components/SatelliteTrackMap/SatelliteTrackMap.tsx';
import { MOBILE_MAX_WIDTH_MEDIA_QUERY } from '../../lib/breakpoints.ts';
import { useLibrary } from '../../state/useLibrary.ts';
import { useProjects } from '../../state/useProjects.ts';
import { useTrackingSettings } from '../../state/useTrackingSettings.ts';
import { useTrackingPasses, type SatellitePassRow } from './useTrackingPasses.ts';
import { useTrackingDashboardFilters } from './useTrackingDashboardFilters.ts';
import { filterTrackingPasses, orbitWarning, selectUpcomingPass } from './passTime.ts';
import { enrichPassRowsWithFrequencies } from './satelliteFrequencies.ts';
import {
  computeFrequencyQualifiedSatelliteIds,
  computeInterestedSatelliteIds,
} from './interestedSatellites.ts';
import PassGrid from './PassGrid.tsx';
import PassSummary from './PassSummary.tsx';
import TrackingSettingsSheet from './TrackingSettingsSheet.tsx';
import { useTrackingView } from './useTrackingView.tsx';
import TrackingViewport, { SatelliteGlobe } from './TrackingViewport.tsx';
import classes from './TrackingDashboardPage.module.css';
import libraryPageClasses from '../../components/library/LibraryInventoryPage.module.css';

// Only the summary and table need second-by-second ticks. Regroup list entries at rise and set.
function useExpiryClock(rows: { aosAt: string; losAt: string }[]) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const next = rows.reduce((time, row) => {
      const rise = Date.parse(row.aosAt);
      const end = rise > now ? rise : Date.parse(row.losAt);
      return end > now ? Math.min(time, end) : time;
    }, Infinity);

    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, Math.min(60_000, next - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [now, rows]);
  return now;
}
function passParams(row: SatellitePassRow) {
  return new URLSearchParams({ satellite: row.satelliteId, rise: row.aosAt });
}

export default function TrackingDashboardPage() {
  const { activeProjectId } = useProjects();
  return <Dashboard key={activeProjectId} />;
}

function Dashboard() {
  const { manageTo, device, target, picker } = useTrackingSource();
  const { thresholdDays, setThresholdDays } = useOrbitAge();
  const [focus, setFocus] = useState<string | null>(null);
  const keps = useSatelliteKepsRefresh();
  const { activeProject } = useProjects();
  const { library } = useLibrary();
  const { settings } = useTrackingSettings();
  const observer = settings?.location;
  const filters = useTrackingDashboardFilters();
  const {
    windowHours,
    drawBehindMin,
    drawAheadMin,
    globeLookBehindMin,
    globeLookAheadMin,
    minElevation,
    onlyWithFrequencies,
    selectedSatelliteIds: savedIds,
    setSelectedSatelliteIds,
  } = filters;
  const tracked = useSourceRows(library.satellites);
  const { passes: basePasses, loading, error } = useTrackingPasses(tracked, windowHours);
  const [params, setParams] = useSearchParams();
  const { view, toggle } = useTrackingView();
  const mobile = useMediaQuery(MOBILE_MAX_WIDTH_MEDIA_QUERY, false, {
    getInitialValueInEffect: false,
  });
  const [display, setPanel] = useState<'list' | 'table' | 'view'>('list');
  const panel = display === 'view' && !mobile ? 'list' : display;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const now = useExpiryClock(basePasses);
  const options = useMemo(
    () =>
      tracked.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    [tracked],
  );
  const focused = tracked.find((s) => s.id === focus);
  const selectedSatelliteIds = useMemo(
    () => new Set(tracked.filter((s) => savedIds.has(s.id)).map((s) => s.id)),
    [tracked, savedIds],
  );
  const interested = useMemo(
    () =>
      computeInterestedSatelliteIds(
        new Set(tracked.map((s) => s.id)),
        computeFrequencyQualifiedSatelliteIds(tracked),
        focused ? new Set([focused.id]) : selectedSatelliteIds,
        onlyWithFrequencies,
      ),
    [tracked, focused, selectedSatelliteIds, onlyWithFrequencies],
  );
  const rows = useMemo(() => enrichPassRowsWithFrequencies(basePasses), [basePasses]);
  const filtered = useMemo(
    () => filterTrackingPasses(rows, minElevation, interested),
    [rows, minElevation, interested],
  );
  const passes = filtered.filter((row) => Date.parse(row.losAt) > now);
  const current: SatellitePassRow[] = [];
  const uncertain: SatellitePassRow[] = [];
  for (const row of passes) {
    (orbitWarning(row.epoch, now, thresholdDays) ? uncertain : current).push(row);
  }
  const selected = selectUpcomingPass(
    passes,
    params.get('satellite'),
    params.get('rise'),
    current[0] ?? null,
  );
  const returnTo = selected ? `/tracking?${passParams(selected)}` : '/tracking';
  const focusedId = focused?.id ?? selected?.satelliteId;
  const highlighted = focusedId ? new Set([focusedId]) : selectedSatelliteIds;
  const count = rows.filter((row) => Date.parse(row.losAt) > now).length;
  const restricted = !passes.length && count > 0;
  const hasFilters =
    !!focused || onlyWithFrequencies || selectedSatelliteIds.size > 0 || minElevation !== '';
  const showView = panel === 'view' || (!mobile && panel === 'list');
  function select(row: SatellitePassRow) {
    setParams(passParams(row), { replace: true });
    if (panel === 'table') setPanel('list');
  }
  function filterSatellite(id: string) {
    setFocus(focused?.id === id ? null : id);
  }
  function showAll() {
    setFocus(null);
    setSelectedSatelliteIds(new Set());
  }
  function clear() {
    showAll();
    filters.setOnlyWithFrequencies(false);
    filters.setMinElevation('');
  }
  const locationLabel = observer
    ? settings?.maidenheadLocator || `${observer.lat.toFixed(3)}, ${observer.lon.toFixed(3)}`
    : 'No location';
  return (
    <DesignSystemV2Provider>
      <div className={libraryPageClasses.page}>
        <LibraryInventoryHeader
          title="Satellite Tracking"
          subtitle={
            <>
              {activeProject?.name && <strong>{activeProject.name} · </strong>}
              {locationLabel} · Next {windowHours} h{minElevation && ` · Peak ≥ ${minElevation}°`}
              {onlyWithFrequencies && ' · With frequencies'}
              {' · '}
              {activeProject?.satelliteLibraryLastUpdated
                ? 'Feed checked ' +
                  new Date(activeProject.satelliteLibraryLastUpdated).toLocaleString(undefined, {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })
                : 'Feed not checked'}
            </>
          }
          actions={
            <>
              <Link className={classes.manage} to={manageTo} state={{ returnTo }}>
                Manage spacecraft
              </Link>
              <Button
                variant="secondary"
                disabled={keps.refreshing || !library.satellites.length}
                onClick={() => void keps.refresh()}
              >
                {keps.refreshing ? 'Updating…' : 'Update Keps'}
              </Button>
              <Button
                variant="secondary"
                aria-label={observer ? 'Settings & filters' : 'Set location'}
                title={observer ? 'Settings & filters' : 'Set location'}
                onClick={() => setSettingsOpen(true)}
              >
                {mobile && observer ? (
                  <IconAdjustmentsHorizontal aria-hidden size={19} />
                ) : observer ? (
                  'Settings & filters'
                ) : (
                  'Set location'
                )}
              </Button>
            </>
          }
        />
        {picker}
        <KepsRefreshNotice keps={keps} />
        {(focused || selectedSatelliteIds.size > 0) && (
          <div className={classes.restriction}>
            <strong>
              {focused
                ? focused.name + ' only'
                : selectedSatelliteIds.size + ' spacecraft selected'}
            </strong>
            {focused && selectedSatelliteIds.size > 0 && (
              <Button variant="secondary" onClick={() => setFocus(null)}>
                Back to selection
              </Button>
            )}
            <Button variant="secondary" onClick={showAll}>
              Show all spacecraft ×
            </Button>
          </div>
        )}
        <TrackingSettingsSheet
          thresholdDays={thresholdDays}
          setThresholdDays={setThresholdDays}
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          filters={{
            ...filters,
            selectedSatelliteIds,
            setSelectedSatelliteIds: (ids) => {
              setFocus(null);
              setSelectedSatelliteIds(ids);
            },
          }}
          mobile={mobile}
          satelliteFilterOptions={options}
        />
        {!tracked.length ? (
          <p>
            {target
              ? 'No eligible spacecraft in this build. Review its choices in Manage spacecraft.'
              : library.satellites.length
                ? 'No tracked satellites. Turn on Track in Manage spacecraft.'
                : device
                  ? 'Choose Manage spacecraft to add your first spacecraft from the catalogue.'
                  : 'Add a spacecraft in Manage spacecraft to start tracking. No radio is needed.'}
          </p>
        ) : !observer ? (
          <p>Set your observer location to predict passes.</p>
        ) : error ? (
          <p role="alert">{error}</p>
        ) : !selected ? (
          <p role="status">
            {loading
              ? 'Calculating passes…'
              : uncertain.length
                ? 'Only stale or undated orbits match. Update Keps or expand the uncertain passes below.'
                : restricted
                  ? 'No passes match these filters.'
                  : `No passes in the next ${windowHours} hours. Try a longer window.`}{' '}
            {restricted && hasFilters && (
              <Button variant="secondary" onClick={clear}>
                Clear filters
              </Button>
            )}
          </p>
        ) : (
          <PassSummary
            device={device}
            followingBuild={target?.build.name}
            row={selected}
            manageTo={manageTo}
            thresholdDays={thresholdDays}
            observer={{ latDeg: observer.lat, lonDeg: observer.lon }}
            first={selected === current[0]}
            returnTo={returnTo}
          />
        )}
        {tracked.length > 0 && (
          <>
            <div className={classes.toolbar}>
              <SegmentedControl<'list' | 'table' | 'view'>
                aria-label="Pass display"
                options={[
                  { value: 'list', label: `Passes (${passes.length})` },
                  ...(mobile ? [{ value: 'view' as const, label: 'View' }] : []),
                  { value: 'table', label: 'Full table' },
                ]}
                value={panel}
                onChange={setPanel}
              />
              {showView && toggle}
            </div>
            {panel === 'table' ? (
              <PassGrid
                thresholdDays={thresholdDays}
                passes={passes}
                allPasses={passes}
                totalRowCount={count}
                loading={loading}
                error={error}
                hasActiveFilter={hasFilters}
                windowLabel={windowHours + ' hours'}
                onSelectPass={select}
              />
            ) : (
              <div className={classes.workspace}>
                {panel === 'list' && passes.length > 0 && (
                  <PassList
                    current={current}
                    uncertain={uncertain}
                    thresholdDays={thresholdDays}
                    now={now}
                    selected={selected}
                    select={select}
                    manageTo={manageTo}
                    returnTo={returnTo}
                  />
                )}
                {showView && (
                  <div className={classes.viewport}>
                    <TrackingViewport
                      view={view}
                      map={
                        <SatelliteTrackMap
                          observer={observer ?? null}
                          selectedPass={selected}
                          drawBehindMin={drawBehindMin}
                          drawAheadMin={drawAheadMin}
                        />
                      }
                      globe={
                        <SatelliteGlobe
                          observer={observer ?? null}
                          satellites={tracked}
                          interestedSatelliteIds={interested}
                          highlightedSatelliteIds={highlighted}
                          onSelectSatellite={filterSatellite}
                          lookBehindMin={globeLookBehindMin}
                          lookAheadMin={globeLookAheadMin}
                        />
                      }
                    />
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </DesignSystemV2Provider>
  );
}
