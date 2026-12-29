import { Button, Checkbox, ModalShell, Panel, TextInput } from '../../components/v2/index.ts';
import { useTrackingSource } from './trackingSourceContext.ts';
import ObserverLocationSettings from './ObserverLocationSettings.tsx';
import SatelliteFilter, { type SatelliteFilterOption } from './SatelliteFilter.tsx';
import type { TrackingDashboardFilters } from './useTrackingDashboardFilters.ts';
import { DEFAULT_WINDOW_HOURS } from './useTrackingPasses.ts';
import {
  clampGlobeTrailMinutes,
  GLOBE_TRAIL_STEP_MIN,
  MAX_GLOBE_TRAIL_MIN,
  MIN_GLOBE_TRAIL_MIN,
} from '../../components/SatelliteGlobe/orbitTrail.ts';
import classes from './TrackingDashboardPage.module.css';
const MIN_WINDOW_HOURS = 1;
const MAX_WINDOW_HOURS = 168;
const MIN_DRAW_MIN = 0;
const MAX_DRAW_MIN = 60;

function clampWindowHours(value: number): number {
  if (Number.isNaN(value)) return DEFAULT_WINDOW_HOURS;
  return Math.min(MAX_WINDOW_HOURS, Math.max(MIN_WINDOW_HOURS, value));
}

function clampDrawMin(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.min(MAX_DRAW_MIN, Math.max(MIN_DRAW_MIN, value));
}

export default function TrackingSettingsSheet({
  filters,
  thresholdDays,
  setThresholdDays,
  open,
  onClose,
  mobile,
  satelliteFilterOptions,
}: {
  filters: TrackingDashboardFilters;
  thresholdDays: number;
  setThresholdDays: (days: number) => void;
  open: boolean;
  onClose: () => void;
  mobile: boolean;
  satelliteFilterOptions: SatelliteFilterOption[];
}) {
  const { device } = useTrackingSource();
  const {
    windowHours,
    drawBehindMin,
    drawAheadMin,
    globeLookBehindMin,
    globeLookAheadMin,
    minElevation,
    onlyWithFrequencies,
    selectedSatelliteIds,
    setWindowHours,
    setDrawBehindMin,
    setDrawAheadMin,
    setGlobeLookBehindMin,
    setGlobeLookAheadMin,
    setMinElevation,
    setOnlyWithFrequencies,
    setSelectedSatelliteIds,
  } = filters;
  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Tracking settings"
      size="lg"
      fullScreen={mobile}
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <ObserverLocationSettings />

      <Panel title="Calculate passes" sub="Filters apply to the list, table and tracking view.">
        <div className={classes.calculatePasses}>
          <TextInput
            label="Look ahead (hours)"
            type="number"
            min={MIN_WINDOW_HOURS}
            max={MAX_WINDOW_HOURS}
            value={windowHours}
            onChange={(event) => setWindowHours(clampWindowHours(Number(event.target.value)))}
          />
          <TextInput
            label="Min elevation (°)"
            type="number"
            placeholder="0"
            value={minElevation}
            onChange={(event) => setMinElevation(event.target.value)}
          />
          <SatelliteFilter
            options={satelliteFilterOptions}
            selectedIds={selectedSatelliteIds}
            onChange={setSelectedSatelliteIds}
          />
          <label className={classes.frequencyFilter}>
            <Checkbox checked={onlyWithFrequencies} onCheckedChange={setOnlyWithFrequencies} />
            <span>Only passes with TX/RX frequencies</span>
          </label>
        </div>
      </Panel>

      <Panel
        title="Orbit age"
        sub={
          device
            ? 'Applies to passes and spacecraft in My tracking list on this device.'
            : 'Applies to Tracking and Library for this project on this device. Radio write checks stay the same.'
        }
      >
        <TextInput
          label="Mark orbits stale after (days)"
          type="number"
          min={1}
          defaultValue={thresholdDays}
          onChange={(event) => setThresholdDays(Number(event.target.value))}
          onBlur={(event) => {
            event.target.value = String(thresholdDays);
          }}
        />
      </Panel>
      <Panel title="Map extensions">
        <div className={classes.renderControls}>
          <TextInput
            label="Extend before AOS (min)"
            type="number"
            min={MIN_DRAW_MIN}
            max={MAX_DRAW_MIN}
            value={drawBehindMin}
            onChange={(event) => setDrawBehindMin(clampDrawMin(Number(event.target.value)))}
          />
          <TextInput
            label="Extend after LOS (min)"
            type="number"
            min={MIN_DRAW_MIN}
            max={MAX_DRAW_MIN}
            value={drawAheadMin}
            onChange={(event) => setDrawAheadMin(clampDrawMin(Number(event.target.value)))}
          />
        </div>
      </Panel>
      <Panel title="Globe trails">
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
      </Panel>
    </ModalShell>
  );
}
