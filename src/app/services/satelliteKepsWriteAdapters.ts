/**
 * Satellite-keps write adapters (#859). Limits, preview and exclusions come from each
 * `RadioDescriptor.satelliteKeps`; the write functions stay here because they use app services.
 */

import { KEPS_STALE_AFTER_MS } from '../lib/kepsLastUpdated.ts';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import {
  pushGeneralInfoWarning,
  pushKepsExcludedWarning,
} from '@core/import-export/exportWarning.ts';
import { effectiveWriteSatellites } from '@core/domain/satellite/satelliteSelection.ts';
import { isEntityExcluded } from '@core/domain/formatBuildOverrides.ts';
import { isRadioFoundryRadioIoProfileId } from '@core/import-export/formatProfiles.ts';
import type { BuildEntityOverride } from '@core/models/radioBuild.ts';
import type { Satellite } from '@core/models/satellite.ts';
import type { ProgressFn, RadioSession } from '@integrations/radio-io/index.ts';
import { listDescriptorsForProfile } from '@integrations/radio-io/registry.ts';
import type {
  SatelliteKepsExclusion,
  SatelliteKepsExclusionsFn,
  SatelliteKepsPreviewEntry,
  SatelliteKepsPreviewFn,
  SatelliteKepsPreviewOptions,
} from '@integrations/radio-io/satelliteKepsCapability.ts';
import type { CapabilitySkippedTransmitter } from '@integrations/radio-io/radios/at-d890uv/index.ts';
import { radioFoundryCableBoardForProfileId } from '@integrations/radio-io/radios/radiofoundry/board.ts';
import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';
import {
  countRadioFoundryWriteSatellites,
  radioFoundryOrbitExpired,
} from '@integrations/radio-io/radios/radiofoundry/satelliteCodec.ts';
import {
  countWriteEligibleSatelliteRecords,
  writeSatellitesToRadio,
} from './radioIoAtD890SatelliteWrite.ts';
import {
  countWriteEligibleSatelliteRecords as countOpenGd77WriteEligibleSatellites,
  writeOpenGd77SatellitesToRadio,
} from './radioIoOpenGd77SatelliteWrite.ts';
import { writeRadioFoundrySatellitesToRadio } from './radioIoRadioFoundrySatelliteWrite.ts';

export type {
  SatelliteKepsExclusion,
  SatelliteKepsExclusionsFn,
  SatelliteKepsPreviewEntry as SatelliteKepsWritePreviewEntry,
  SatelliteKepsPreviewFn as SatelliteKepsWritePreviewFn,
  SatelliteKepsPreviewOptions as SatelliteKepsWritePreviewOptions,
};

export interface SatelliteKepsWriteResult {
  written: number;
  /** Set when the radio read keps back and they matched what was sent (RadioFoundry). */
  readBack?: 'matched';
  /** Copyable frame log for a write that sent frames (RadioFoundry). */
  debugText?: string;
  skipped: { satelliteId: string; reason: string; label?: string }[];
  /** Transmitters skipped for a radio-capability reason (e.g. unsupported mode), #1068. */
  skippedTransmitters: (CapabilitySkippedTransmitter & { label?: string })[];
}

export type SatelliteKepsWriteFn = (
  session: RadioSession,
  satellites: readonly Satellite[],
  opts?: {
    now?: Date;
    onProgress?: ProgressFn;
    signal?: AbortSignal;
    satelliteOverrides?: readonly BuildEntityOverride[];
  },
) => Promise<SatelliteKepsWriteResult>;

/**
 * Profile → write fn — the only profile-keyed table; everything else uses the descriptor.
 * RadioFoundry radios share one writer and are matched by family in `kepsWriteFnForProfile`.
 */
const KEPS_WRITE_BY_PROFILE: Readonly<Record<string, SatelliteKepsWriteFn>> = {
  'radio-io-at-d890uv': writeSatellitesToRadio,
  'radio-io-at-d890uv-mm9pdy': writeSatellitesToRadio,
  'radio-io-opengd77-1701': writeOpenGd77SatellitesToRadio,
  'radio-io-opengd77-md9600': writeOpenGd77SatellitesToRadio,
};

/** @deprecated Use `getSatelliteKepsWriteAdapter`; kept for tests that pin the write-fn table. */
export const SATELLITE_KEPS_WRITE_ADAPTERS = KEPS_WRITE_BY_PROFILE;

/**
 * Profiles whose keps writer can run in the codeplug's own session, after `upload()` and before
 * END. Empty today (#1406).
 */
const KEPS_SAME_SESSION_AFTER_UPLOAD: ReadonlySet<string> = new Set<string>();

function kepsWriteFnForProfile(profileId: string): SatelliteKepsWriteFn | undefined {
  const direct = KEPS_WRITE_BY_PROFILE[profileId];
  if (direct) return direct;
  return isRadioFoundryRadioIoProfileId(profileId) ? writeRadioFoundrySatellitesToRadio : undefined;
}

function descriptorKepsForProfile(profileId: string) {
  return listDescriptorsForProfile('radio-io', profileId)[0]?.satelliteKeps;
}

function countEligibleForWriteFn(
  profileId: string,
  writeFn: SatelliteKepsWriteFn,
  satellites: readonly Satellite[],
  overrides?: readonly BuildEntityOverride[],
  now = new Date(),
): number {
  if (writeFn === writeSatellitesToRadio) {
    return countWriteEligibleSatelliteRecords(satellites, overrides);
  }
  if (writeFn === writeOpenGd77SatellitesToRadio) {
    return countOpenGd77WriteEligibleSatellites(satellites, overrides);
  }
  if (writeFn === writeRadioFoundrySatellitesToRadio) {
    return countRadioFoundryWriteSatellites(satellites, {
      now,
      bands: radioFoundryCableBoardForProfileId(profileId).limits.BANDS_HZ,
      satelliteOverrides: overrides,
    });
  }
  return 0;
}

/** RadioFoundry radios do not restart after a codeplug write and keep satellites outside the codeplug. */
export function satelliteKepsSameSessionAfterUpload(profileId: string): boolean {
  return KEPS_SAME_SESSION_AFTER_UPLOAD.has(profileId) || isRadioFoundryRadioIoProfileId(profileId);
}

export function hasSatelliteKepsWriteAdapter(profileId: string): boolean {
  return Boolean(descriptorKepsForProfile(profileId) && kepsWriteFnForProfile(profileId));
}

export function getSatelliteKepsWriteAdapter(profileId: string): SatelliteKepsWriteFn | undefined {
  if (!descriptorKepsForProfile(profileId)) return undefined;
  return kepsWriteFnForProfile(profileId);
}

export interface SatelliteKepsWriteCapacity {
  max: number;
  countEligible: (
    satellites: readonly Satellite[],
    overrides?: readonly BuildEntityOverride[],
    now?: Date,
  ) => number;
  nameLength: number;
  unitNoun: string;
  nameScope: 'spacecraft' | 'transmitter';
  limitsDoc: string;
}

export function getSatelliteKepsWriteCapacity(
  profileId: string,
): SatelliteKepsWriteCapacity | undefined {
  const keps = descriptorKepsForProfile(profileId);
  const writeFn = kepsWriteFnForProfile(profileId);
  if (!keps || !writeFn) return undefined;
  return {
    ...keps.limits,
    countEligible: (satellites, overrides, now) =>
      countEligibleForWriteFn(profileId, writeFn, satellites, overrides, now),
  };
}

export function formatSatelliteKepsCapacityWarning(
  eligibleCount: number,
  max: number,
  opts?: { unitNoun?: string; limitsDoc?: string },
): string | null {
  if (eligibleCount <= max) return null;
  const unitNoun = opts?.unitNoun ?? 'transmitter';
  const limitsDoc = opts?.limitsDoc ?? 'docs/reference/radios/anytone/at-d890uv/satellite-keps.md';
  return (
    `${eligibleCount} ${unitNoun}(s) are eligible to write, but this radio only supports ` +
    `${max} (see ${limitsDoc}). Leave out some satellites or transmitters for this build before writing.`
  );
}

function noEligibleMessage(
  satellites: readonly Satellite[],
  overrides: readonly BuildEntityOverride[] | undefined,
  now: Date,
  radioFoundry: boolean,
): string {
  const enabled = satellites.filter((s) => s.enabled);
  if (!enabled.length) return 'No satellites are enabled. Enable a satellite in the library.';
  const selected = enabled.filter((s) => !isEntityExcluded(overrides, s.id));
  if (!selected.length) {
    return 'Nothing to write: every enabled satellite is excluded in this build. Include one to write satellite keps.';
  }
  if (radioFoundry) {
    const expired = selected.filter((s) => radioFoundryOrbitExpired(s, now));
    if (expired.length) {
      const age = `over ${RADIOFOUNDRY_LIMITS.SATELLITE_MAX_AGE_DAYS} days old`;
      const cause =
        expired.length === selected.length
          ? `all the orbit data is ${age}.`
          : `some of the orbit data is ${age}, and this radio can’t use the other satellites.`;
      return `Nothing to write: ${cause} Update Satellite Keps in the library, or enable a satellite with newer data.`;
    }
  }
  return 'Nothing to write: none of the enabled satellites has a transmitter this radio can carry. Check the satellites in the library.';
}

function isOpenGd77BuildSlotSkip(reason: string): boolean {
  return (
    reason.startsWith('Not selected for ') ||
    reason === 'Only one FM pair fits an OpenGD77 satellite record.' ||
    reason === 'Only one APRS pair fits an OpenGD77 satellite record.' ||
    reason === 'Only one beacon frequency fits an OpenGD77 satellite record.'
  );
}

export function kepsExcludedLabel(
  satellites: readonly Satellite[],
  exclusion: SatelliteKepsExclusion,
): string {
  const satellite = satellites.find((s) => s.id === exclusion.satelliteId);
  const name = satellite?.name ?? exclusion.satelliteId;
  if (exclusion.transmitterId == null) return name;
  const transmitter = satellite?.transmitters.find((t) => t.id === exclusion.transmitterId);
  const txLabel = transmitter?.label ?? exclusion.transmitterId;
  return `${name} / ${txLabel}`;
}

export function enrichSatelliteKepsWriteResult(
  result: SatelliteKepsWriteResult,
  satellites: readonly Satellite[],
): SatelliteKepsWriteResult {
  return {
    ...result,
    skipped: (result.skipped ?? []).map((s) => ({
      ...s,
      label: kepsExcludedLabel(satellites, {
        satelliteId: s.satelliteId,
        transmitterId: null,
        reason: s.reason,
      }),
    })),
    skippedTransmitters: (result.skippedTransmitters ?? []).map((s) => ({
      ...s,
      label: kepsExcludedLabel(satellites, {
        satelliteId: s.satelliteId,
        transmitterId: s.transmitterId,
        reason: s.reason,
      }),
    })),
  };
}

export interface KepsWriteChecksResult {
  refusals: { message: string; retry: 'none' }[];
  warnings: ExportWarning[];
  eligible: number;
  displayCount: number;
  capacity: SatelliteKepsWriteCapacity | undefined;
  entries: SatelliteKepsPreviewEntry[];
  exclusions: SatelliteKepsExclusion[];
  /** Operator choices, kept separate from radio capability warnings. */
  buildOmissions: string[];
  spacecraftCount: number;
  satellites: Satellite[];
}

const MS_PER_DAY = 86_400_000;
const TLE_STALE_DAYS = 14;

function wholeDaysSinceEpoch(epochIso: string, now: Date): number {
  const epochMs = new Date(epochIso).getTime();
  return Math.floor((now.getTime() - epochMs) / MS_PER_DAY);
}

export function kepsWriteChecks(
  profileId: string,
  library: readonly Satellite[],
  overrides?: readonly BuildEntityOverride[],
  now: Date = new Date(),
  lastUpdated?: string | null,
): KepsWriteChecksResult {
  const satellites = effectiveWriteSatellites(library, overrides, {
    // OpenGD77 keeps an orbit record even when the build leaves every pair slot empty.
    deferPairExclusions: kepsWriteFnForProfile(profileId) === writeOpenGd77SatellitesToRadio,
  });
  const capacity = getSatelliteKepsWriteCapacity(profileId);
  const eligible = capacity?.countEligible(satellites, overrides, now) ?? 0;
  const refusals: KepsWriteChecksResult['refusals'] = [];
  const warnings: ExportWarning[] = [];

  if (capacity) {
    const capacityMsg = formatSatelliteKepsCapacityWarning(eligible, capacity.max, {
      unitNoun: capacity.unitNoun,
      limitsDoc: capacity.limitsDoc,
    });
    if (capacityMsg) refusals.push({ message: capacityMsg, retry: 'none' });
  }

  const radioFoundry = isRadioFoundryRadioIoProfileId(profileId);
  if (capacity && eligible === 0) {
    refusals.push({
      message: noEligibleMessage(
        satellites.length ? satellites : library,
        overrides,
        now,
        radioFoundry,
      ),
      retry: 'none',
    });
  }

  const exclusionsFn = getSatelliteKepsExclusions(profileId);
  const options = { satelliteOverrides: overrides, now };
  const exclusions = exclusionsFn?.(satellites, options) ?? [];
  for (const exclusion of exclusions) {
    if (isEntityExcluded(overrides, exclusion.satelliteId)) continue;
    // Excluding the last selected pair can produce a satellite-level omission as well.
    if (exclusion.transmitterId === null) {
      const row = satellites.find((s) => s.id === exclusion.satelliteId);
      if (
        row &&
        !row.transmitters.some((t) => t.includeInWrite) &&
        row.transmitters.some((t) => isEntityExcluded(overrides, t.id))
      )
        continue;
    }
    if (exclusion.transmitterId != null && isEntityExcluded(overrides, exclusion.transmitterId)) {
      continue;
    }
    if (isOpenGd77BuildSlotSkip(exclusion.reason)) continue;
    pushKepsExcludedWarning(warnings, {
      satelliteId: exclusion.satelliteId,
      transmitterId: exclusion.transmitterId,
      reason: exclusion.reason,
      label: kepsExcludedLabel(satellites, exclusion),
    });
  }

  const previewFn = getSatelliteKepsWritePreview(profileId);
  const entries = previewFn?.(satellites, options) ?? [];
  const ids = new Set(entries.map((e) => e.satelliteId));
  const written = satellites.filter((s) => ids.has(s.id));
  const stale = written
    .map((s) => ({ satellite: s, days: wholeDaysSinceEpoch(s.epoch, now) }))
    .filter((row) => row.days >= TLE_STALE_DAYS);
  if (stale.length > 0) {
    const oldest = stale.reduce((a, b) => (b.days > a.days ? b : a));
    const countLabel = stale.length === 1 ? '1 satellite has' : `${stale.length} satellites have`;
    const sinceRefresh = now.getTime() - Date.parse(lastUpdated ?? '');
    const advice =
      sinceRefresh >= 0 && sinceRefresh <= KEPS_STALE_AFTER_MS
        ? `The latest update may not have included newer data for ${oldest.satellite.name}.`
        : 'Refresh keps in the library before writing.';
    pushGeneralInfoWarning(
      warnings,
      `${countLabel} orbit data 14 or more days old; the oldest, ${oldest.satellite.name}, is ${oldest.days} days old. ${advice}`,
      'Satellite data',
    );
  }

  return {
    refusals,
    warnings,
    eligible,
    buildOmissions: library.flatMap((s) => {
      if (isEntityExcluded(overrides, s.id)) return [s.name];
      return s.transmitters
        .filter((t) => isEntityExcluded(overrides, t.id))
        .map((t) => s.name + ' / ' + t.label);
    }),
    displayCount: ids.size,
    spacecraftCount: ids.size,
    capacity,
    entries,
    exclusions,
    satellites,
  };
}

export function getSatelliteKepsWritePreview(
  profileId: string,
): SatelliteKepsPreviewFn | undefined {
  return descriptorKepsForProfile(profileId)?.preview;
}

export function getSatelliteKepsExclusions(
  profileId: string,
): SatelliteKepsExclusionsFn | undefined {
  return descriptorKepsForProfile(profileId)?.exclusions;
}
