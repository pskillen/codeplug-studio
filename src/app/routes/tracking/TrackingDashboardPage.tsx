import { useSatelliteKepsRefresh } from '@app/hooks/useSatelliteKepsRefresh.ts';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMediaQuery } from '@mantine/hooks';
import { isSatelliteTracked } from '@core/domain/satellite/satelliteSelection.ts';
import { colorForNoradId } from '@core/domain/satelliteTracking/satelliteColor.ts';
import LibraryInventoryHeader from '../../components/library/LibraryInventoryHeader.tsx';
import KepsLastUpdated from '../../components/library/KepsLastUpdated.tsx';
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

// Only the summary and table need second-by-second ticks. Retire list entries at LOS.
function useExpiryClock(rows: { losAt: string }[]) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const next = rows.reduce((time, row) => {
      const end = Date.parse(row.losAt);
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
    selectedSatelliteIds,
    setSelectedSatelliteIds,
  } = filters;
  const { passes: basePasses, loading, error } = useTrackingPasses(windowHours);
  const [params, setParams] = useSearchParams();
  const { view, toggle } = useTrackingView();
  const mobile = useMediaQuery(MOBILE_MAX_WIDTH_MEDIA_QUERY, false, {
    getInitialValueInEffect: false,
  });
  const [display, setPanel] = useState<'list' | 'table' | 'view'>('list');
  const panel = display === 'view' && !mobile ? 'list' : display;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const now = useExpiryClock(basePasses);
  const tracked = useMemo(
    () => library.satellites.filter(isSatelliteTracked),
    [library.satellites],
  );
  const options = useMemo(
    () =>
      tracked.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    [tracked],
  );
  const interested = useMemo(
    () =>
      computeInterestedSatelliteIds(
        new Set(tracked.map((s) => s.id)),
        computeFrequencyQualifiedSatelliteIds(tracked),
        selectedSatelliteIds,
        onlyWithFrequencies,
      ),
    [tracked, selectedSatelliteIds, onlyWithFrequencies],
  );
  const rows = useMemo(() => enrichPassRowsWithFrequencies(basePasses), [basePasses]);
  const filtered = useMemo(
    () => filterTrackingPasses(rows, minElevation, interested),
    [rows, minElevation, interested],
  );
  const passes = filtered.filter((row) => Date.parse(row.losAt) > now);
  const selected = selectUpcomingPass(passes, params.get('satellite'), params.get('rise'));
  const focusedId = selected?.satelliteId;
  const highlighted = focusedId ? new Set([focusedId]) : selectedSatelliteIds;
  const count = rows.filter((row) => Date.parse(row.losAt) > now).length;
  const restricted = !passes.length && count > 0;
  const hasFilters = onlyWithFrequencies || selectedSatelliteIds.size > 0 || minElevation !== '';
  const showView = panel === 'view' || (!mobile && panel === 'list');
  function select(row: SatellitePassRow) {
    setParams(passParams(row), { replace: true });
    if (panel === 'table') setPanel('list');
  }
  function filterSatellite(id: string) {
    setSelectedSatelliteIds(
      selectedSatelliteIds.size === 1 && selectedSatelliteIds.has(id) ? new Set() : new Set([id]),
    );
  }
  function clear() {
    setSelectedSatelliteIds(new Set());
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
              {locationLabel} · Next {windowHours} h{minElevation && ` · Peak ≥ ${minElevation}°`}
              {onlyWithFrequencies && ' · With frequencies'}
              {selectedSatelliteIds.size > 0 && ` · ${selectedSatelliteIds.size} selected`} ·{' '}
              <KepsLastUpdated iso={activeProject?.satelliteLibraryLastUpdated} />
            </>
          }
          actions={
            <>
              <Button
                variant="secondary"
                disabled={keps.refreshing || !library.satellites.length}
                onClick={() => void keps.refresh()}
              >
                {keps.refreshing ? 'Updating…' : 'Update Keps'}
              </Button>
              <Button variant="secondary" onClick={() => setSettingsOpen(true)}>
                {observer ? 'Settings & filters' : 'Set location'}
              </Button>
            </>
          }
        />
        {keps.error && <p role="alert">{keps.error}</p>}
        {keps.message && <p role="status">{keps.message}</p>}
        <TrackingSettingsSheet
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          filters={filters}
          mobile={mobile}
          satelliteFilterOptions={options}
        />
        {!tracked.length ? (
          <p>
            No tracked satellites.{' '}
            <Link to="/library/satellite-keps">Choose satellites to track</Link>.
          </p>
        ) : !observer ? (
          <p>Set your observer location to predict passes.</p>
        ) : error ? (
          <p role="alert">{error}</p>
        ) : !selected ? (
          <p role="status">
            {loading
              ? 'Calculating passes…'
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
            row={selected}
            observer={{ latDeg: observer.lat, lonDeg: observer.lon }}
            first={selected === passes[0]}
            returnTo={`/tracking?${passParams(selected)}`}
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
                  <div className={classes.list} role="group" aria-label="Chronological passes">
                    {passes.map((row) => {
                      const warning = orbitWarning(row.epoch, now);
                      return (
                        <button
                          key={row.satelliteId + row.aosAt}
                          type="button"
                          onClick={() => select(row)}
                          aria-pressed={selected === row}
                          className={classes.pass}
                        >
                          <span
                            aria-hidden
                            className={classes.dot}
                            style={{ backgroundColor: colorForNoradId(row.noradId) }}
                          />
                          <span>
                            <strong>{row.satelliteName}</strong>
                            <small>
                              {new Date(row.aosAt).toLocaleString(undefined, {
                                weekday: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: false,
                              })}{' '}
                              · {Math.round(row.durationSec / 60)} min
                            </small>
                            {warning && <small className={classes.warning}>{warning}</small>}
                          </span>
                          <b>{row.maxElevationDeg.toFixed(1)}°</b>
                        </button>
                      );
                    })}
                  </div>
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
