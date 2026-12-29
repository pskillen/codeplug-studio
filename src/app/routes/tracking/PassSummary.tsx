import { useNowTick } from './useNowTick.ts';
import { Link } from 'react-router-dom';
import {
  degreesToRadians,
  ecfToLookAngles,
  eciToEcf,
  gstime,
  propagate,
  radiansToDegrees,
  twoline2satrec,
} from 'satellite.js';
import { colorForNoradId } from '@core/domain/satelliteTracking/satelliteColor.ts';
import type { ObserverLocation } from '@core/domain/satelliteTracking/types.ts';
import { hzToMhzString } from '../../lib/units.ts';
import {
  formatLocalClockTime,
  formatNextPassCountdown,
  isPassActive,
  orbitWarning,
} from './passTime.ts';
import { useDopplerShiftedFrequencies } from './useDopplerShiftedFrequencies.ts';
import type { SatellitePassRow } from './useTrackingPasses.ts';
import classes from './TrackingDashboardPage.module.css';

function lookAngles(
  row: { tleLine1: string; tleLine2: string },
  observer: ObserverLocation,
  now: number,
) {
  const date = new Date(now);
  const state = propagate(twoline2satrec(row.tleLine1, row.tleLine2), date);
  if (!state?.position) return null;
  return ecfToLookAngles(
    {
      latitude: degreesToRadians(observer.latDeg),
      longitude: degreesToRadians(observer.lonDeg),
      height: observer.heightKm ?? 0,
    },
    eciToEcf(state.position, gstime(date)),
  );
}
function bearing(row: SatellitePassRow, observer: ObserverLocation, iso: string) {
  const angles = lookAngles(row, observer, Date.parse(iso));
  return angles && Number.isFinite(angles.azimuth)
    ? ' · ' + radiansToDegrees(angles.azimuth).toFixed(0) + '°'
    : null;
}

export function Pointing({
  row,
  observer,
  now,
}: {
  row: { tleLine1: string; tleLine2: string };
  observer: ObserverLocation;
  now: number;
}) {
  const angles = lookAngles(row, observer, now);
  if (!angles || !Number.isFinite(angles.azimuth) || !Number.isFinite(angles.elevation))
    return null;
  return (
    <strong>
      Azimuth {radiansToDegrees(angles.azimuth).toFixed(1)}° · Elevation{' '}
      {radiansToDegrees(angles.elevation).toFixed(1)}°
    </strong>
  );
}

function frequency(hz: number | null) {
  return hz === null ? '—' : hzToMhzString(hz) + ' MHz';
}

export default function PassSummary({
  row,
  observer,
  first,
  returnTo,
  thresholdDays = 14,
  device = false,
  followingBuild,
  manageTo = '/library/satellite-keps?scope=track',
}: {
  row: SatellitePassRow;
  observer: ObserverLocation;
  first: boolean;
  returnTo: string;
  thresholdDays?: number;
  device?: boolean;
  followingBuild?: string;
  manageTo?: string;
}) {
  const now = useNowTick();
  const active = isPassActive(now, row.aosAt, row.losAt);
  const transmitters = row.satelliteTransmitters.filter(
    (t) => !t.dismissed && (t.uplinkHz !== null || t.downlinkHz !== null),
  );
  const shifted = useDopplerShiftedFrequencies(row, transmitters, observer, active, now);
  const warning = orbitWarning(row.epoch, now, thresholdDays);
  const manageSatellite = `${manageTo}&focus=${row.satelliteId}`;
  const links = (
    <div className={classes.links}>
      <Link to={`/tracking/satellites/${row.satelliteId}`} state={{ returnTo }}>
        Details &amp; history
      </Link>
      <details key={row.satelliteId} className={classes.passActions}>
        <summary>Manage</summary>
        <div>
          <Link to={manageSatellite} state={{ returnTo }}>
            {device
              ? 'Manage on device'
              : followingBuild
                ? 'Manage in ' + followingBuild
                : 'Manage in library'}
          </Link>
          {!followingBuild && (
            <Link
              to={manageSatellite + (device ? '&action=track' : '&action=stop')}
              state={{ returnTo }}
            >
              Stop tracking
            </Link>
          )}
          {!device && (
            <Link to={manageSatellite + '&action=radio'} state={{ returnTo }}>
              Radio selections
            </Link>
          )}
          <Link
            to={manageSatellite + (device ? '&action=remove' : '&action=delete')}
            state={{ returnTo }}
          >
            {device ? 'Remove from my tracking list…' : 'Delete from library…'}
          </Link>
        </div>
      </details>
    </div>
  );
  const pairs = transmitters.map((t, i) => {
    const corrected = shifted[i];
    const live = active && (corrected?.uplinkHz != null || corrected?.downlinkHz != null);
    return (
      <div key={t.id} className={classes.pair}>
        <span>
          {t.label} {t.mode}
          {live ? ' · Live Doppler' : ''}
        </span>
        <b>TX {frequency(corrected?.uplinkHz ?? t.uplinkHz)}</b>
        <b>RX {frequency(corrected?.downlinkHz ?? t.downlinkHz)}</b>
      </div>
    );
  });
  return (
    <section
      aria-label="Pass summary"
      className={classes.summary}
      style={{ borderLeftColor: colorForNoradId(row.noradId) }}
    >
      <div className={classes.bar}>
        <div className={classes.identity}>
          <span>{active ? 'Above horizon' : first ? 'Next pass' : 'Selected pass'}</span>
          <strong>{row.satelliteName}</strong>
          <b>{formatNextPassCountdown(now, row.aosAt, row.losAt)}</b>
        </div>
        {links}
      </div>
      <div className={classes.metrics}>
        <span>
          {new Date(row.aosAt).toLocaleDateString(undefined, {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
          })}{' '}
          · Local
        </span>
        <span>
          Rise{' '}
          <b>
            {formatLocalClockTime(row.aosAt)}
            {bearing(row, observer, row.aosAt)}
          </b>
        </span>
        <span>
          Set{' '}
          <b>
            {formatLocalClockTime(row.losAt)}
            {bearing(row, observer, row.losAt)}
          </b>
        </span>
        <span>
          Peak <b>{row.maxElevationDeg.toFixed(1)}°</b>
        </span>
        <span>
          Duration{' '}
          <b>
            {Math.floor(row.durationSec / 60)}m {row.durationSec % 60}s
          </b>
        </span>
      </div>
      {warning && <span className={classes.warning}>{warning} · Prediction uncertain</span>}
      {active && <Pointing row={row} observer={observer} now={now} />}
      {pairs[0] ?? 'No frequencies saved'}
      {pairs.length > 1 && (
        <details>
          <summary>
            {pairs.length - 1} more transmitter{pairs.length > 2 ? 's' : ''}
          </summary>
          {pairs.slice(1)}
        </details>
      )}
    </section>
  );
}
