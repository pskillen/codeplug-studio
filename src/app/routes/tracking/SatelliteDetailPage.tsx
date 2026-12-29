import { useOrbitAge } from '@app/hooks/useOrbitAge.ts';
import { useState } from 'react';
import { Link, useParams, useLocation } from 'react-router-dom';
import LibraryInventoryHeader from '../../components/library/LibraryInventoryHeader.tsx';
import NextPassCard from '../../components/NextPassCard/NextPassCard.tsx';
import SatelliteLiveMap from '../../components/SatelliteLiveMap/SatelliteLiveMap.tsx';
import { DesignSystemV2Provider, TextInput } from '../../components/v2/index.ts';
import { useTrackingSource, useSourceRows } from './trackingSourceContext.ts';
import { useLibrary } from '../../state/useLibrary.ts';
import { useTrackingSettings } from '../../state/useTrackingSettings.ts';
import libraryPageClasses from '../../components/library/LibraryInventoryPage.module.css';
import { orbitWarning, isPassActive } from './passTime.ts';
import SatelliteDetailPanel from './SatelliteDetailPanel.tsx';
import SatellitePassList from './SatellitePassList.tsx';
import { useDopplerShiftedFrequencies } from './useDopplerShiftedFrequencies.ts';
import { useNowTick } from './useNowTick.ts';
import { usePassesForSatellite } from './usePassesForSatellite.ts';
import { DEFAULT_ORBIT_TRAIL_MULTIPLE } from '../../components/SatelliteLiveMap/orbitTrail.ts';
import {
  clampGlobeTrailMinutes,
  GLOBE_TRAIL_STEP_MIN,
  MAX_GLOBE_TRAIL_MIN,
  MIN_GLOBE_TRAIL_MIN,
} from '../../components/SatelliteGlobe/orbitTrail.ts';
import classes from './SatelliteDetailPage.module.css';

import TrackingViewport, { SatelliteGlobe } from './TrackingViewport.tsx';
import { useTrackingView } from './useTrackingView.tsx';
import { Pointing } from './PassSummary.tsx';

const UPCOMING_PASSES_ANCHOR_ID = 'upcoming-passes';

const FUTURE_WINDOW_HOURS = 72;
const PAST_WINDOW_HOURS = 72;
const DETAIL_GLOBE_LOOK_BEHIND_MIN = 30;
const DETAIL_GLOBE_LOOK_AHEAD_MIN = 60;
const MIN_ORBIT_TRAIL_MULTIPLE = 0.25;
const MAX_ORBIT_TRAIL_MULTIPLE = 3;
const ORBIT_TRAIL_STEP = 0.25;

function clampOrbitTrailMultiple(value: number): number {
  if (Number.isNaN(value)) return DEFAULT_ORBIT_TRAIL_MULTIPLE;
  const clamped = Math.min(MAX_ORBIT_TRAIL_MULTIPLE, Math.max(MIN_ORBIT_TRAIL_MULTIPLE, value));
  return Math.round(clamped / ORBIT_TRAIL_STEP) * ORBIT_TRAIL_STEP;
}

export default function SatelliteDetailPage() {
  const { view, toggle } = useTrackingView();
  const { state } = useLocation();
  const dashboard =
    typeof state?.returnTo === 'string' && state.returnTo.startsWith('/tracking?')
      ? state.returnTo
      : '/tracking';
  const { satelliteId } = useParams();
  const { library, loading } = useLibrary();
  const { device, target, manageTo } = useTrackingSource();
  const rows = useSourceRows(library.satellites, true);
  const [globeLookBehindMin, setGlobeLookBehindMin] = useState(DETAIL_GLOBE_LOOK_BEHIND_MIN);
  const [globeLookAheadMin, setGlobeLookAheadMin] = useState(DETAIL_GLOBE_LOOK_AHEAD_MIN);
  const [orbitTrailMultiple, setOrbitTrailMultiple] = useState(DEFAULT_ORBIT_TRAIL_MULTIPLE);
  const satellite = satelliteId ? (rows.find((s) => s.id === satelliteId) ?? null) : null;

  // Fixed at mount rather than recomputed every render — the pass lists refresh via the
  // hook's own debounce/effect cycle, not by chasing a moving "now" on each render.
  const [now] = useState(() => Date.now());
  const futureWindow = {
    fromAt: new Date(now).toISOString(),
    toAt: new Date(now + FUTURE_WINDOW_HOURS * 60 * 60 * 1000).toISOString(),
  };
  const pastWindow = {
    fromAt: new Date(now - PAST_WINDOW_HOURS * 60 * 60 * 1000).toISOString(),
    toAt: new Date(now).toISOString(),
  };

  const future = usePassesForSatellite(satellite, futureWindow);
  const past = usePassesForSatellite(satellite, pastWindow);

  const nowMs = useNowTick(1000);
  const { settings } = useTrackingSettings();
  const observerLocation = settings?.location
    ? { latDeg: settings.location.lat, lonDeg: settings.location.lon }
    : null;
  const { thresholdDays } = useOrbitAge();
  const warning = orbitWarning(satellite?.epoch, nowMs, thresholdDays);
  const nextPass = future.passes.find((pass) => Date.parse(pass.losAt) > nowMs) ?? null;
  const nextPassActive = nextPass ? isPassActive(nowMs, nextPass.aosAt, nextPass.losAt) : false;
  const doppler = useDopplerShiftedFrequencies(
    satellite,
    (satellite?.transmitters ?? []).map((t) => ({
      id: t.id,
      uplinkHz: t.uplinkHz,
      downlinkHz: t.downlinkHz,
    })),
    observerLocation,
    nextPassActive,
    nowMs,
  );

  if (loading) {
    return (
      <DesignSystemV2Provider>
        <div className={libraryPageClasses.page}>
          <LibraryInventoryHeader
            title="Satellite"
            subtitle={device ? 'Loading your tracking list…' : 'Loading library…'}
          />
        </div>
      </DesignSystemV2Provider>
    );
  }

  if (!satellite) {
    return (
      <DesignSystemV2Provider>
        <div className={libraryPageClasses.page}>
          <LibraryInventoryHeader title="Satellite not found" />
          <p>
            This satellite isn't in the selected source.{' '}
            <Link to={dashboard}>Back to Satellites</Link>.
          </p>
        </div>
      </DesignSystemV2Provider>
    );
  }

  return (
    <DesignSystemV2Provider>
      <div className={libraryPageClasses.page}>
        <LibraryInventoryHeader
          title={satellite.name}
          subtitle={`NORAD ${satellite.noradId}${device ? ' · My tracking list' : target ? ' · ' + target.build.name : ''}`}
          actions={
            <>
              <Link to={dashboard}>Satellite Tracking</Link>
              <Link
                state={{ returnTo: `/tracking/satellites/${satellite.id}` }}
                to={`${manageTo}&focus=${satellite.id}`}
              >
                {device
                  ? 'Manage my tracking list'
                  : target
                    ? 'Manage in ' + target.build.name
                    : 'Manage in library'}
              </Link>
            </>
          }
        />
        {warning && <p>{warning} · Prediction uncertain</p>}
        {nextPassActive && observerLocation && (
          <Pointing row={satellite} observer={observerLocation} now={nowMs} />
        )}
        <NextPassCard
          satelliteName={satellite.name}
          nextPass={nextPass}
          nowMs={nowMs}
          hasObserver={future.hasObserver}
          transmitters={satellite.transmitters
            .filter((t) => !t.dismissed)
            .map((t) => {
              const shifted = doppler.find((d) => d.id === t.id);
              return {
                id: t.id,
                label: t.label,
                mode: t.mode,
                uplinkHz: t.uplinkHz,
                downlinkHz: t.downlinkHz,
                uplinkToneHz: t.uplinkToneHz,
                downlinkToneHz: t.downlinkToneHz,
                dopplerUplinkHz: shifted?.uplinkHz ?? null,
                dopplerDownlinkHz: shifted?.downlinkHz ?? null,
              };
            })}
          upcomingPassesAnchorId={UPCOMING_PASSES_ANCHOR_ID}
        />
        <SatelliteDetailPanel satellite={satellite} />
        <div className={classes.views}>
          {toggle}
          <TrackingViewport
            view={view}
            map={
              <div className={classes.mapViewport}>
                <SatelliteLiveMap
                  satelliteName={satellite.name}
                  tleLine1={satellite.tleLine1}
                  tleLine2={satellite.tleLine2}
                  meanMotionRevPerDay={satellite.meanMotionRevPerDay}
                  orbitTrailMultiple={orbitTrailMultiple}
                />
                <div className={classes.renderControls}>
                  <TextInput
                    label="Orbits ahead/behind"
                    type="number"
                    min={MIN_ORBIT_TRAIL_MULTIPLE}
                    max={MAX_ORBIT_TRAIL_MULTIPLE}
                    step={ORBIT_TRAIL_STEP}
                    value={orbitTrailMultiple}
                    onChange={(event) =>
                      setOrbitTrailMultiple(clampOrbitTrailMultiple(Number(event.target.value)))
                    }
                  />
                </div>
              </div>
            }
            globe={
              <div className={classes.mapViewport}>
                <div className={classes.globeContainer}>
                  <SatelliteGlobe
                    observer={settings?.location ?? null}
                    satellites={[
                      {
                        id: satellite.id,
                        name: satellite.name,
                        noradId: satellite.noradId,
                        tleLine1: satellite.tleLine1,
                        tleLine2: satellite.tleLine2,
                        meanMotionRevPerDay: satellite.meanMotionRevPerDay,
                      },
                    ]}
                    interestedSatelliteIds={new Set([satellite.id])}
                    highlightedSatelliteIds={new Set()}
                    pollIntervalMs={2000}
                    lookBehindMin={globeLookBehindMin}
                    lookAheadMin={globeLookAheadMin}
                  />
                </div>
                <div className={classes.renderControls}>
                  <TextInput
                    label="Look behind (min)"
                    type="number"
                    min={MIN_GLOBE_TRAIL_MIN}
                    max={MAX_GLOBE_TRAIL_MIN}
                    step={GLOBE_TRAIL_STEP_MIN}
                    value={globeLookBehindMin}
                    onChange={(event) =>
                      setGlobeLookBehindMin(
                        clampGlobeTrailMinutes(Number(event.target.value), globeLookBehindMin),
                      )
                    }
                  />
                  <TextInput
                    label="Look ahead (min)"
                    type="number"
                    min={MIN_GLOBE_TRAIL_MIN}
                    max={MAX_GLOBE_TRAIL_MIN}
                    step={GLOBE_TRAIL_STEP_MIN}
                    value={globeLookAheadMin}
                    onChange={(event) =>
                      setGlobeLookAheadMin(
                        clampGlobeTrailMinutes(Number(event.target.value), globeLookAheadMin),
                      )
                    }
                  />
                </div>
              </div>
            }
          />
        </div>{' '}
        <div className={classes.passLists}>
          <SatellitePassList
            id={UPCOMING_PASSES_ANCHOR_ID}
            title="Upcoming passes"
            emptyMessage={`No upcoming passes in the next ${FUTURE_WINDOW_HOURS} hours.`}
            passes={future.passes}
            loading={future.loading}
            error={future.error}
            hasObserver={future.hasObserver}
            countdownRowLimit={3}
          />
          <SatellitePassList
            title="Past passes"
            emptyMessage={`No passes in the last ${PAST_WINDOW_HOURS} hours.`}
            passes={past.passes}
            loading={past.loading}
            error={past.error}
            hasObserver={past.hasObserver}
          />
        </div>
      </div>
    </DesignSystemV2Provider>
  );
}
