import { orbitAge } from '../../hooks/useOrbitAge.ts';
import type { PassResult } from '@core/domain/satelliteTracking/types.ts';

/**
 * The worker clips passes at sweep boundaries and samples from the start instant.
 * Pad for low-orbit passes and align the minute grid across dashboard and details.
 */
export function paddedPassWindow(start: number, end: number) {
  const minute = 60_000;
  const margin = 30 * minute;
  return {
    fromAt: new Date(Math.floor(start / minute) * minute - margin).toISOString(),
    toAt: new Date(Math.ceil(end / minute) * minute + margin).toISOString(),
  };
}

/** Whether wall-clock `nowMs` falls inside a pass window [AOS, LOS). */
export function isPassActive(nowMs: number, aosAt: string, losAt: string): boolean {
  const aosMs = Date.parse(aosAt);
  const losMs = Date.parse(losAt);
  if (Number.isNaN(aosMs) || Number.isNaN(losMs)) return false;
  return nowMs >= aosMs && nowMs < losMs;
}

export interface PassWithSatelliteId extends PassResult {
  satelliteId: string;
}

export interface PassWithElevation extends PassWithSatelliteId {
  maxElevationDeg: number;
}

/** Client-side pass filters shared by the pass grid and ground-track map. */
export function filterTrackingPasses<T extends PassWithElevation>(
  passes: T[],
  minElevation: string,
  interestedSatelliteIds: Set<string>,
): T[] {
  const minElevationValue = Number.parseFloat(minElevation);
  return passes.filter((pass) => {
    if (!Number.isNaN(minElevationValue) && pass.maxElevationDeg < minElevationValue) {
      return false;
    }
    if (!interestedSatelliteIds.has(pass.satelliteId)) {
      return false;
    }
    return true;
  });
}

export function filterPassesToInterestedSatellites<T extends PassWithSatelliteId>(
  passes: T[],
  interestedSatelliteIds: Set<string>,
): T[] {
  return passes.filter((pass) => interestedSatelliteIds.has(pass.satelliteId));
}

/**
 * Earliest upcoming pass per satellite (by AOS). When multiple rows share a satellite,
 * keeps the one with the smallest `aosAt`.
 */
export function nextPassBySatelliteId<T extends PassWithSatelliteId>(passes: T[]): Map<string, T> {
  const byId = new Map<string, T>();
  for (const pass of passes) {
    const existing = byId.get(pass.satelliteId);
    if (!existing || pass.aosAt.localeCompare(existing.aosAt) < 0) {
      byId.set(pass.satelliteId, pass);
    }
  }
  return byId;
}

/** `mm:ss` countdown (minutes may exceed 59 for long windows). */
export function formatCountdownMmSs(durationMs: number): string {
  const totalSec = Math.max(0, Math.ceil(durationMs / 1000));
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function passCountdown(durationMs: number) {
  const seconds = Math.ceil(durationMs / 1000);
  if (seconds < 3600) return formatCountdownMmSs(durationMs);
  const hours = Math.floor(seconds / 3600);
  return `${hours}:${formatCountdownMmSs((seconds % 3600) * 1000).padStart(5, '0')}`;
}

/** Include the hour field only for long countdowns. */
export function formatNextPassCountdown(
  nowMs: number,
  aosAt: string,
  losAt: string,
): string | null {
  const aosMs = Date.parse(aosAt);
  const losMs = Date.parse(losAt);
  if (Number.isNaN(aosMs) || Number.isNaN(losMs)) return null;
  if (isPassActive(nowMs, aosAt, losAt)) {
    return `LOS ${passCountdown(losMs - nowMs)}`;
  }
  if (nowMs < aosMs) {
    return `AOS ${passCountdown(aosMs - nowMs)}`;
  }
  return null;
}

/**
 * `hour12: false` + `hourCycle: 'h23'` — `toLocaleTimeString([], { hour: '2-digit', ... })`
 * without an explicit hour cycle falls back to the runtime's default locale, which for en-US
 * zero-pads a 12-hour AM/PM hour (producing invalid-looking output like "04:49:52 PM"). Pass
 * types always show both local and UTC clocks now, and always in 24-hour form — see
 * `formatLocalClockTime`/`formatUtcClockTime` below.
 */
const CLOCK_TIME_FORMAT_OPTIONS: Intl.DateTimeFormatOptions = {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
  hourCycle: 'h23',
};

/** `HH:mm:ss`, 24-hour, in the browser's local time zone. */
export function formatLocalClockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], CLOCK_TIME_FORMAT_OPTIONS);
}

/** `HH:mm:ss`, 24-hour, in UTC. */
export function formatUtcClockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { ...CLOCK_TIME_FORMAT_OPTIONS, timeZone: 'UTC' });
}

export function orbitWarning(epoch: string | undefined, now: number, thresholdDays = 14) {
  const age = orbitAge(epoch, now, thresholdDays);
  if (age.kind === 'unknown') return 'Unknown orbit age';
  return age.kind === 'stale' ? `Orbit ${age.days} days old` : null;
}

/** Reconcile a refreshed orbit by local UUID and nearest rise. Do not jump an orbit ahead. */
export function selectUpcomingPass<T extends PassWithSatelliteId>(
  passes: T[],
  satelliteId: string | null,
  rise: string | null,
  fallback: T | null = passes[0] ?? null,
): T | null {
  const requested = rise ? Date.parse(rise) : NaN;
  let best: T | null = null;
  let distance = 15 * 60_000;
  for (const row of passes) {
    if (row.satelliteId !== satelliteId) continue;
    const delta = Math.abs(Date.parse(row.aosAt) - requested);
    if (delta < distance) {
      best = row;
      distance = delta;
    }
  }
  return best ?? fallback;
}
