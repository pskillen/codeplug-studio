import { useMediaQuery } from '@mantine/hooks';
import type { Satellite } from '@core/models/satellite.ts';
import type { SatelliteTransmitter } from '@core/models/satelliteTransmitter.ts';
import { Panel } from '../../components/v2/index.ts';
import { MOBILE_MAX_WIDTH_MEDIA_QUERY } from '../../lib/breakpoints.ts';
import { hzToMhzString, optionalNumberToString } from '../../lib/units.ts';
import { transmitterSourceLabel, visibleTransmitters } from '../library/satelliteEditorHelpers.ts';
import { formatLocalClockTime, formatUtcClockTime } from './passTime.ts';
import classes from './SatelliteDetailPanel.module.css';

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className={classes.field}>
      <span className={classes.label}>{label}</span>
      <span className={classes.value}>{value}</span>
    </div>
  );
}

function formatOptionalMhz(hz: number | null | undefined): string {
  if (hz === null || hz === undefined) return 'Not set';
  return `${hzToMhzString(hz)} MHz`;
}

function formatOptionalHz(hz: number | null | undefined): string {
  const value = optionalNumberToString(hz);
  return value === '' ? 'Not set' : `${value} Hz`;
}

/** Local + UTC, both 24-hour — matches the AOS/LOS convention used elsewhere on this page. */
function formatEpochLabel(iso: string): string {
  const localDate = new Date(iso).toLocaleDateString(undefined, { dateStyle: 'short' });
  return `Epoch ${localDate} ${formatLocalClockTime(iso)} local · ${formatUtcClockTime(iso)} UTC`;
}

function TransmitterCard({ transmitter }: { transmitter: SatelliteTransmitter }) {
  return (
    <div className={classes.transmitter}>
      <div className={classes.transmitterTitle}>
        {transmitter.label || 'Transmitter'}
        <span className={classes.sourceBadge}>{transmitterSourceLabel(transmitter)}</span>
      </div>
      <div className={classes.grid}>
        <Field label="Mode" value={transmitter.mode ?? '—'} />
        <Field label="Uplink frequency" value={formatOptionalMhz(transmitter.uplinkHz)} />
        <Field label="Downlink frequency" value={formatOptionalMhz(transmitter.downlinkHz)} />
        <Field label="Uplink tone" value={formatOptionalHz(transmitter.uplinkToneHz)} />
        <Field label="Downlink tone" value={formatOptionalHz(transmitter.downlinkToneHz)} />
      </div>
    </div>
  );
}

export default function SatelliteDetailPanel({ satellite }: { satellite: Satellite }) {
  // Read synchronously on the first render (`getInitialValueInEffect: false`) — Panel's
  // `defaultCollapsed` is only consumed once, at its own mount, so the default async
  // (post-mount-effect) resolution would arrive one render too late to matter.
  const isMobile = useMediaQuery(MOBILE_MAX_WIDTH_MEDIA_QUERY, false, {
    getInitialValueInEffect: false,
  });

  const transmitters = visibleTransmitters(satellite.transmitters);

  return (
    <>
      <Panel
        title="Orbital elements"
        sub={formatEpochLabel(satellite.epoch)}
        collapsible
        defaultCollapsed={isMobile}
      >
        <div className={classes.grid}>
          <Field label="NORAD ID" value={String(satellite.noradId)} />
          <Field label="Source" value={satellite.source === 'celestrak' ? 'CelesTrak' : 'AMSAT'} />
          <Field label="Classification" value={satellite.classification || '—'} />
          <Field label="Inclination" value={`${satellite.inclinationDeg.toFixed(4)}°`} />
          <Field label="RAAN" value={`${satellite.raanDeg.toFixed(4)}°`} />
          <Field label="Eccentricity" value={satellite.eccentricity.toFixed(7)} />
          <Field label="Argument of perigee" value={`${satellite.argPerigeeDeg.toFixed(4)}°`} />
          <Field label="Mean anomaly" value={`${satellite.meanAnomalyDeg.toFixed(4)}°`} />
          <Field
            label="Mean motion"
            value={`${satellite.meanMotionRevPerDay.toFixed(8)} rev/day`}
          />
          <Field label="BSTAR" value={satellite.bstar.toExponential(4)} />
          <Field label="Element set number" value={String(satellite.elementSetNumber)} />
          <Field label="Revolution number" value={String(satellite.revolutionNumber)} />
        </div>
      </Panel>

      <Panel title="Transmitters">
        {transmitters.length === 0 ? (
          <p className={classes.emptyTransmitters}>
            No transmitter data for this spacecraft in this source.
          </p>
        ) : (
          <div className={classes.transmitterList}>
            {transmitters.map((transmitter) => (
              <TransmitterCard key={transmitter.id} transmitter={transmitter} />
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}
