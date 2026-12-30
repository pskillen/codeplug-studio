import { Link } from 'react-router-dom';
import { colorForNoradId } from '@core/domain/satelliteTracking/satelliteColor.ts';
import { formatLocalClockTime, isPassActive, orbitWarning } from './passTime.ts';
import type { SatellitePassRow } from './useTrackingPasses.ts';
import classes from './TrackingDashboardPage.module.css';

export default function PassList({
  current,
  uncertain,
  now,
  thresholdDays,
  selected,
  select,
  manageTo,
  returnTo,
}: {
  current: SatellitePassRow[];
  uncertain: SatellitePassRow[];
  now: number;
  thresholdDays: number;
  selected: SatellitePassRow | null;
  select: (row: SatellitePassRow) => void;
  manageTo: string;
  returnTo: string;
}) {
  const overhead = current.filter((row) => isPassActive(now, row.aosAt, row.losAt));
  const upcoming = current.slice(overhead.length);
  function pass(row: SatellitePassRow) {
    const warning = orbitWarning(row.epoch, now, thresholdDays);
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
            {new Date(row.aosAt).toLocaleDateString(undefined, { weekday: 'short' })} ·{' '}
            {formatLocalClockTime(row.aosAt).slice(0, 5)} –{' '}
            {formatLocalClockTime(row.losAt).slice(0, 5)}
          </small>
          {warning && <small className={classes.warning}>{warning}</small>}
        </span>
        <b>{row.maxElevationDeg.toFixed(1)}°</b>
      </button>
    );
  }
  return (
    <div className={classes.list} role="group" aria-label="Chronological passes">
      <h2>Overhead now · {overhead.length}</h2>
      {overhead.map(pass)}
      <h2>Coming up · {upcoming.length}</h2>
      {upcoming.map(pass)}
      {uncertain.length > 0 && (
        <details className={classes.uncertain}>
          <summary>
            Stale or unknown orbits ({uncertain.length} {uncertain.length === 1 ? 'pass' : 'passes'}
            )<small>Pass times may be inaccurate</small>
          </summary>
          <Link to={manageTo + '&stale=1'} state={{ returnTo }}>
            Review stale orbits
          </Link>
          {uncertain.map(pass)}
        </details>
      )}
    </div>
  );
}
