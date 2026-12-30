import { describe, expect, it } from 'vitest';
import { mergeSatelliteSet } from '@integrations/satellites/mergeSatelliteSet.ts';
import { RADIOFOUNDRY_PROFILES } from '@core/import-export/formatProfiles.ts';
import { AT_D890UV_LIMITS } from '@core/radios/anytone/at-d890uv/limits.ts';
import { OPENGD77_FAMILY_LIMITS } from '@core/radios/opengd77/limits.ts';
import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';
import type { Satellite } from '@core/models/satellite.ts';
import type { SatelliteTransmitter } from '@core/models/satelliteTransmitter.ts';
import { listDescriptorsForProfile } from '@integrations/radio-io/registry.ts';
import {
  getSatelliteKepsExclusions,
  getSatelliteKepsWriteAdapter,
  getSatelliteKepsWriteCapacity,
  getSatelliteKepsWritePreview,
  hasSatelliteKepsWriteAdapter,
  kepsWriteChecks,
  satelliteKepsSameSessionAfterUpload,
  SATELLITE_KEPS_WRITE_ADAPTERS,
} from './satelliteKepsWriteAdapters.ts';
import { writeRadioFoundrySatellitesToRadio } from './radioIoRadioFoundrySatelliteWrite.ts';

describe('satelliteKepsWriteAdapters', () => {
  it('has an adapter registered for the AT-D890UV profile', () => {
    expect(hasSatelliteKepsWriteAdapter('radio-io-at-d890uv')).toBe(true);
    expect(getSatelliteKepsWriteAdapter('radio-io-at-d890uv')).toBe(
      SATELLITE_KEPS_WRITE_ADAPTERS['radio-io-at-d890uv'],
    );
  });

  it('has adapters registered for OpenGD77 DM-1701 and MD-9600', () => {
    for (const profileId of ['radio-io-opengd77-1701', 'radio-io-opengd77-md9600'] as const) {
      expect(hasSatelliteKepsWriteAdapter(profileId)).toBe(true);
      expect(getSatelliteKepsWriteAdapter(profileId)).toBe(
        SATELLITE_KEPS_WRITE_ADAPTERS[profileId],
      );
    }
  });

  it('has no adapter for an unknown profile', () => {
    expect(hasSatelliteKepsWriteAdapter('radio-io-uv5r-mini')).toBe(false);
    expect(getSatelliteKepsWriteAdapter('radio-io-uv5r-mini')).toBeUndefined();
    expect(hasSatelliteKepsWriteAdapter('not-a-real-profile')).toBe(false);
  });

  it('offers keps on every RadioFoundry cable profile through the family check', () => {
    for (const row of RADIOFOUNDRY_PROFILES) {
      const id = row.radioIoProfileId;
      expect(hasSatelliteKepsWriteAdapter(id), id).toBe(true);
      expect(getSatelliteKepsWriteAdapter(id)).toBe(writeRadioFoundrySatellitesToRadio);
      expect(getSatelliteKepsWritePreview(id)).toBeTypeOf('function');
      expect(getSatelliteKepsExclusions(id)).toBeTypeOf('function');
      const capacity = getSatelliteKepsWriteCapacity(id);
      expect(capacity?.max).toBe(RADIOFOUNDRY_LIMITS.SATELLITE_MAX);
      expect(capacity?.nameLength).toBe(RADIOFOUNDRY_LIMITS.SATELLITE_NAME_MAX_BYTES);
      expect(capacity?.nameScope).toBe('spacecraft');
      expect(satelliteKepsSameSessionAfterUpload(id)).toBe(true);
    }
  });

  it('keeps the AT-D890UV and OpenGD77 entries as they were', () => {
    for (const profileId of [
      'radio-io-at-d890uv',
      'radio-io-at-d890uv-mm9pdy',
      'radio-io-opengd77-1701',
      'radio-io-opengd77-md9600',
    ] as const) {
      expect(getSatelliteKepsWriteAdapter(profileId)).toBe(
        SATELLITE_KEPS_WRITE_ADAPTERS[profileId],
      );
      expect(satelliteKepsSameSessionAfterUpload(profileId)).toBe(false);
    }
  });

  it('uses the radio’s bands for RadioFoundry eligibility', () => {
    const satellites = [
      makeSatellite({
        transmitters: [
          makeTransmitter({
            uplinkHz: 144_000_000,
            downlinkHz: 435_000_000,
          }),
        ],
      }),
    ];
    const id = 'radio-io-dm32uv-radiofoundry';
    expect(
      getSatelliteKepsWriteCapacity(id)!.countEligible(
        satellites,
        undefined,
        new Date('2024-03-20'),
      ),
    ).toBe(1);
  });
});

describe('getSatelliteKepsWriteCapacity (#1068)', () => {
  it('registers the D890 capacity ceiling from AT_D890UV_LIMITS.SATELLITE_MAX', () => {
    const capacity = getSatelliteKepsWriteCapacity('radio-io-at-d890uv');
    expect(capacity?.max).toBe(AT_D890UV_LIMITS.SATELLITE_MAX);
  });

  it('registers OpenGD77 capacity from OPENGD77_FAMILY_LIMITS.SATELLITE_MAX', () => {
    for (const profileId of ['radio-io-opengd77-1701', 'radio-io-opengd77-md9600'] as const) {
      const capacity = getSatelliteKepsWriteCapacity(profileId);
      expect(capacity?.max).toBe(OPENGD77_FAMILY_LIMITS.SATELLITE_MAX);
      expect(capacity?.nameLength).toBe(OPENGD77_FAMILY_LIMITS.SATELLITE_NAME_LENGTH);
      expect(capacity?.unitNoun).toBe('satellite');
      expect(capacity?.nameScope).toBe('spacecraft');
    }
  });

  it('is undefined for a profile with no registered capacity ceiling', () => {
    expect(getSatelliteKepsWriteCapacity('radio-io-uv5r-mini')).toBeUndefined();
  });
});

describe('getSatelliteKepsWritePreview (#1074)', () => {
  it('has a preview function registered for the AT-D890UV profile', () => {
    const preview = getSatelliteKepsWritePreview('radio-io-at-d890uv');
    expect(preview).toBe(
      listDescriptorsForProfile('radio-io', 'radio-io-at-d890uv')[0]?.satelliteKeps?.preview,
    );
  });

  it('has preview functions registered for OpenGD77 profileIds', () => {
    for (const profileId of ['radio-io-opengd77-1701', 'radio-io-opengd77-md9600'] as const) {
      expect(getSatelliteKepsWritePreview(profileId)).toBe(
        listDescriptorsForProfile('radio-io', profileId)[0]?.satelliteKeps?.preview,
      );
    }
  });

  it('is undefined for a profile with no registered preview function', () => {
    expect(getSatelliteKepsWritePreview('radio-io-uv5r-mini')).toBeUndefined();
  });
});

describe('descriptor satellite keps limits', () => {
  it('every profile with a keps writer has capacity matching the descriptor limits', () => {
    for (const profileId of Object.keys(SATELLITE_KEPS_WRITE_ADAPTERS)) {
      const descriptor = listDescriptorsForProfile('radio-io', profileId)[0];
      const capacity = getSatelliteKepsWriteCapacity(profileId);
      expect(descriptor?.satelliteKeps).toBeDefined();
      expect(capacity).toBeDefined();
      expect(capacity?.max).toBe(descriptor?.satelliteKeps?.limits.max);
      expect(capacity?.nameLength).toBe(descriptor?.satelliteKeps?.limits.nameLength);
    }
  });
});

function makeTransmitter(overrides: Partial<SatelliteTransmitter> = {}): SatelliteTransmitter {
  return {
    id: 'tx-1',
    label: 'FM Voice',
    mode: 'FM',
    uplinkHz: 145_850_000,
    downlinkHz: 436_795_000,
    uplinkToneHz: null,
    downlinkToneHz: null,
    source: 'manual',
    satnogsUuid: null,
    satnogsAlive: null,
    satnogsStatus: null,
    satnogsSyncedAt: null,
    dismissed: false,
    includeInWrite: true,
    ...overrides,
  };
}

function makeSatellite(overrides: Partial<Satellite> = {}): Satellite {
  return {
    id: 'sat-1',
    projectId: 'proj-1',
    revision: 1,
    updatedAt: '2024-01-01T00:00:00Z',
    name: 'ISS',
    noradId: 25544,
    enabled: true,
    source: 'celestrak',
    tleLine1: '1 25544U 98067A   24079.51782528  .00016717  00000-0  30721-3 0  9993',
    tleLine2: '2 25544  51.6416 335.6205 0006447  56.6529  36.3752 15.49560768 45087',
    epoch: new Date().toISOString(),
    classification: 'U',
    inclinationDeg: 51.6416,
    raanDeg: 335.6205,
    eccentricity: 0.0006447,
    argPerigeeDeg: 56.6529,
    meanAnomalyDeg: 36.3752,
    meanMotionRevPerDay: 15.4956,
    bstar: 0.00030721,
    elementSetNumber: 999,
    revolutionNumber: 4508,
    transmitters: [],
    ...overrides,
  } as Satellite;
}

describe('getSatelliteKepsExclusions (#1085 follow-up)', () => {
  it('has an exclusions function registered for the AT-D890UV profile', () => {
    expect(getSatelliteKepsExclusions('radio-io-at-d890uv')).toBeTypeOf('function');
  });

  it('has exclusions functions registered for OpenGD77 profileIds', () => {
    for (const profileId of ['radio-io-opengd77-1701', 'radio-io-opengd77-md9600'] as const) {
      expect(getSatelliteKepsExclusions(profileId)).toBeTypeOf('function');
    }
  });

  it('is undefined for a profile with no registered exclusions function', () => {
    expect(getSatelliteKepsExclusions('radio-io-uv5r-mini')).toBeUndefined();
  });

  it('reports a satellite-level exclusion with transmitterId null when nothing is write-eligible', () => {
    const satellites = [
      makeSatellite({
        id: 'sat-a',
        transmitters: [makeTransmitter({ id: 'tx-a', includeInWrite: false })],
      }),
    ];
    const exclusions = getSatelliteKepsExclusions('radio-io-at-d890uv')!(satellites);
    expect(exclusions).toEqual([
      { satelliteId: 'sat-a', transmitterId: null, reason: expect.any(String) },
    ]);
  });

  it('reports a transmitter-level exclusion with its transmitterId for an unsupported mode', () => {
    const satellites = [
      makeSatellite({
        id: 'sat-a',
        transmitters: [makeTransmitter({ id: 'tx-a', mode: 'SSTV' })],
      }),
    ];
    const exclusions = getSatelliteKepsExclusions('radio-io-at-d890uv')!(satellites);
    expect(exclusions).toEqual([
      { satelliteId: 'sat-a', transmitterId: 'tx-a', reason: expect.stringContaining('SSTV') },
    ]);
  });

  it('is empty when every enabled satellite/transmitter is fully write-eligible', () => {
    const satellites = [makeSatellite({ transmitters: [makeTransmitter()] })];
    expect(getSatelliteKepsExclusions('radio-io-at-d890uv')!(satellites)).toEqual([]);
  });

  it('exclusions skip what the build already excludes on the AT-D890UV', () => {
    const satellites = [
      makeSatellite({
        id: 'sat-a',
        transmitters: [makeTransmitter({ id: 'tx-a', mode: 'SSTV' })],
      }),
    ];
    const exclusions = getSatelliteKepsExclusions('radio-io-at-d890uv')!(satellites, {
      satelliteOverrides: [{ libraryEntityId: 'tx-a', excluded: true }],
    });
    expect(exclusions).toEqual([]);
  });

  it('reports an extra OpenGD77 transmitter that does not fit the in-record FM slot', () => {
    const satellites = [
      makeSatellite({
        id: 'sat-a',
        transmitters: [
          makeTransmitter({ id: 'tx-fm', mode: 'FM', label: 'Voice' }),
          makeTransmitter({ id: 'tx-fm-2', mode: 'FM', label: 'Voice 2' }),
        ],
      }),
    ];
    const exclusions = getSatelliteKepsExclusions('radio-io-opengd77-1701')!(satellites);
    expect(exclusions.some((e) => e.transmitterId === 'tx-fm-2' && e.reason.length > 0)).toBe(true);
  });
});

describe('keps capacity and write checks', () => {
  it('capacity counts after the build overrides on the AT-D890UV', () => {
    const capacity = getSatelliteKepsWriteCapacity('radio-io-at-d890uv')!;
    const satellites = Array.from({ length: capacity.max + 1 }, (_, i) =>
      makeSatellite({
        id: `sat-${i}`,
        name: `Sat ${i}`,
        transmitters: [makeTransmitter({ id: `tx-${i}` })],
      }),
    );
    expect(capacity.countEligible(satellites)).toBe(capacity.max + 1);
    expect(kepsWriteChecks('radio-io-at-d890uv', satellites).refusals).toHaveLength(1);
    const overrides = [{ libraryEntityId: satellites[0]!.id, excluded: true }];
    expect(capacity.countEligible(satellites, overrides)).toBe(capacity.max);
    expect(kepsWriteChecks('radio-io-at-d890uv', satellites, overrides).refusals).toHaveLength(0);
  });

  it('nothing eligible is a refusal', () => {
    const satellites = [
      makeSatellite({
        transmitters: [makeTransmitter({ mode: 'SSTV' })],
      }),
    ];
    const checks = kepsWriteChecks('radio-io-at-d890uv', satellites);
    expect(checks.eligible).toBe(0);
    expect(checks.refusals.some((r) => r.message.includes('Nothing to write'))).toBe(true);
  });

  it('exclusions become keps_excluded notes with names', () => {
    const satellites = [
      makeSatellite({
        id: 'sat-a',
        name: 'AO-91',
        transmitters: [makeTransmitter({ id: 'tx-a', label: 'FM Voice', mode: 'SSTV' })],
      }),
    ];
    const checks = kepsWriteChecks('radio-io-at-d890uv', satellites);
    expect(checks.warnings).toEqual([
      expect.objectContaining({
        kind: 'keps_excluded',
        severity: 'info',
        label: 'AO-91 / FM Voice',
        reason: expect.stringContaining('SSTV'),
      }),
    ]);
  });

  it('kepsWriteChecks drops build-excluded transmitters from folded notes', () => {
    const satellites = [
      makeSatellite({
        transmitters: [makeTransmitter({ id: 'tx-a', mode: 'SSTV' })],
      }),
    ];
    const checks = kepsWriteChecks('radio-io-at-d890uv', satellites, [
      { libraryEntityId: 'tx-a', excluded: true },
    ]);
    expect(checks.warnings).toEqual([]);
  });

  it('OpenGD77 capacity honours build overrides', () => {
    const capacity = getSatelliteKepsWriteCapacity('radio-io-opengd77-1701')!;
    const satellites = Array.from({ length: capacity.max + 1 }, (_, i) =>
      makeSatellite({
        id: `sat-${i}`,
        transmitters: [makeTransmitter({ id: `tx-${i}` })],
      }),
    );
    const overrides = [{ libraryEntityId: 'sat-0', excluded: true }];
    expect(capacity.countEligible(satellites)).toBe(capacity.max + 1);
    expect(capacity.countEligible(satellites, overrides)).toBe(capacity.max);
  });

  it("warns once when a written satellite's TLE is 14 days old", () => {
    const now = new Date('2024-01-15T12:00:00Z');
    const satellites = [
      makeSatellite({
        name: 'ISS',
        epoch: '2024-01-01T00:00:00Z',
        transmitters: [makeTransmitter()],
      }),
    ];
    const checks = kepsWriteChecks('radio-io-at-d890uv', satellites, undefined, now);
    expect(checks.warnings).toEqual([
      expect.objectContaining({
        kind: 'general',
        message:
          '1 satellite has orbit data 14 or more days old; the oldest, ISS, is 14 days old. Refresh keps in the library before writing.',
      }),
    ]);
  });

  it('TLE-age warning is info, not a problem', () => {
    const now = new Date('2024-01-15T12:00:00Z');
    const satellites = [
      makeSatellite({
        name: 'ISS',
        epoch: '2024-01-01T00:00:00Z',
        transmitters: [makeTransmitter()],
      }),
    ];
    const checks = kepsWriteChecks('radio-io-at-d890uv', satellites, undefined, now);
    expect(checks.warnings).toEqual([
      expect.objectContaining({ kind: 'general', severity: 'info' }),
    ]);
  });

  it('no TLE-age warning at 13 days', () => {
    const now = new Date('2024-01-14T00:00:00Z');
    const satellites = [
      makeSatellite({
        epoch: '2024-01-01T00:00:00Z',
        transmitters: [makeTransmitter()],
      }),
    ];
    const checks = kepsWriteChecks('radio-io-at-d890uv', satellites, undefined, now);
    expect(checks.warnings.filter((w) => w.kind === 'general')).toEqual([]);
  });

  it('TLE-age warning ignores excluded satellites', () => {
    const now = new Date('2024-02-01T00:00:00Z');
    const satellites = [
      makeSatellite({
        id: 'sat-stale',
        name: 'StaleSat',
        epoch: '2024-01-01T00:00:00Z',
        transmitters: [makeTransmitter({ id: 'tx-stale' })],
      }),
    ];
    const checks = kepsWriteChecks(
      'radio-io-at-d890uv',
      satellites,
      [{ libraryEntityId: 'sat-stale', excluded: true }],
      now,
    );
    expect(checks.warnings.filter((w) => w.kind === 'general')).toEqual([]);
  });

  it('TLE-age warning names the oldest of several', () => {
    const now = new Date('2024-02-01T00:00:00Z');
    const satellites = [
      makeSatellite({
        id: 'sat-a',
        name: 'Newer',
        epoch: '2024-01-10T00:00:00Z',
        transmitters: [makeTransmitter({ id: 'tx-a' })],
      }),
      makeSatellite({
        id: 'sat-b',
        name: 'Oldest',
        epoch: '2024-01-01T00:00:00Z',
        transmitters: [makeTransmitter({ id: 'tx-b' })],
      }),
    ];
    const checks = kepsWriteChecks('radio-io-at-d890uv', satellites, undefined, now);
    expect(checks.warnings).toEqual([
      expect.objectContaining({
        kind: 'general',
        message:
          '2 satellites have orbit data 14 or more days old; the oldest, Oldest, is 31 days old. Refresh keps in the library before writing.',
      }),
    ]);
  });

  it('OpenGD77 kepsWriteChecks omits build slot competition from folded notes', () => {
    const satellites = [
      makeSatellite({
        id: 'sat-a',
        name: 'FOX-1A',
        transmitters: [
          makeTransmitter({ id: 'tx-fm', mode: 'FM', label: 'Voice' }),
          makeTransmitter({ id: 'tx-fm-2', mode: 'FM', label: 'Voice 2' }),
        ],
      }),
    ];
    const checks = kepsWriteChecks('radio-io-opengd77-1701', satellites);
    expect(checks.warnings).toEqual([]);
  });
});

describe('keps freshness at the write boundary', () => {
  const profile = 'radio-io-dm32uv-radiofoundry';
  const now = new Date('2026-12-29T12:00:00Z');
  function dated(name: string, day: string, epoch: string) {
    const sat = makeSatellite({
      id: name,
      name,
      epoch,
      transmitters: [makeTransmitter({ id: name + '-fm' })],
    });
    return { ...sat, tleLine1: sat.tleLine1.replace('24079.51782528', day) };
  }
  const july = dated('July', '26199.75000000', '2026-07-18T18:00:00Z');
  const recent = dated('Recent', '26362.50000000', '2026-12-28T12:00:00Z');
  const limit = dated('Limit', '26333.50000000', '2026-11-29T12:00:00Z');
  const fortnight = dated('Fortnight', '26349.50000000', '2026-12-15T12:00:00Z');
  describe('refusals and refresh advice', () => {
    it('explains how to update expired elements', () => {
      expect(kepsWriteChecks(profile, [july], undefined, now).refusals[0]?.message).toBe(
        'Nothing to write: all the orbit data is over 30 days old. Update Satellite Keps in the library, or enable a satellite with newer data.',
      );
    });
    it('gives both causes when the current satellites have no usable transmitter', () => {
      const unusable = { ...recent, transmitters: [makeTransmitter({ includeInWrite: false })] };
      expect(kepsWriteChecks(profile, [july, unusable], undefined, now).refusals).toEqual([
        {
          message:
            'Nothing to write: some of the orbit data is over 30 days old, and this radio can’t use the other satellites. Update Satellite Keps in the library, or enable a satellite with newer data.',
          retry: 'none',
        },
      ]);
    });
    it('judges only the satellites the build includes', () => {
      const without = (...ids: string[]) =>
        kepsWriteChecks(
          profile,
          [july, recent],
          ids.map((libraryEntityId) => ({ libraryEntityId, excluded: true })),
          now,
        ).refusals[0]?.message;
      expect(without('July', 'Recent')).toContain('every enabled satellite is excluded');
      expect(without('Recent')).toContain('all the orbit data is over 30 days old');
    });
    it('asks the user to enable a satellite for an empty library', () => {
      expect(kepsWriteChecks(profile, [], undefined, now).refusals[0]?.message).toBe(
        'No satellites are enabled. Enable a satellite in the library.',
      );
      for (const id of ['radio-io-at-d890uv', 'radio-io-opengd77-1701'])
        expect(kepsWriteChecks(id, [], undefined, now).refusals[0]?.message).toContain(
          'No satellites are enabled',
        );
    });
    it.each([profile, 'radio-io-at-d890uv', 'radio-io-opengd77-1701'])(
      'keeps transmitter advice for %s',
      (id) => {
        expect(
          kepsWriteChecks(
            id,
            [{ ...recent, transmitters: [makeTransmitter({ includeInWrite: false })] }],
            undefined,
            now,
          ).refusals[0]?.message,
        ).toBe(
          'Nothing to write: none of the enabled satellites has a transmitter this radio can carry. Check the satellites in the library.',
        );
      },
    );
    it.each([
      ['2026-12-22T12:00:00Z', 'The latest update'],
      ['2026-12-22T11:59:59Z', 'Refresh keps'],
      ['2026-12-29T12:00:01Z', 'Refresh keps'],
    ])('checks the refresh window at %s', (iso, advice) => {
      expect(kepsWriteChecks(profile, [fortnight], undefined, now, iso).warnings).toEqual([
        expect.objectContaining({ message: expect.stringContaining(advice) }),
      ]);
    });
  });
  it('counts exactly 30 days, names only expired exclusions and warns once for written rows', () => {
    const checks = kepsWriteChecks(profile, [recent, fortnight, limit, july], undefined, now);
    expect(checks.eligible).toBe(3);
    expect(checks.warnings).toEqual([
      expect.objectContaining({
        kind: 'keps_excluded',
        label: 'July',
        reason: expect.stringContaining('30 days'),
      }),
      expect.objectContaining({
        kind: 'general',
        message: expect.stringContaining(
          '2 satellites have orbit data 14 or more days old; the oldest, Limit, is 30 days old.',
        ),
      }),
    ]);
  });
  it('refuses an empty replacement one second after the limit', () => {
    const checks = kepsWriteChecks(profile, [limit], undefined, new Date(now.getTime() + 1000));
    expect(checks.eligible).toBe(0);
    expect(checks.refusals[0]?.message).toContain('all the orbit data is over 30 days old');
    expect(checks.warnings).toEqual([expect.objectContaining({ label: 'Limit' })]);
  });
  it.each([profile, 'radio-io-opengd77-1701', 'radio-io-at-d890uv'])(
    'uses the last refresh in the single 14-day note for %s',
    (id) => {
      const checks = kepsWriteChecks(id, [fortnight], undefined, now, recent.epoch);
      expect(checks.warnings).toEqual([
        expect.objectContaining({
          message: expect.stringContaining(
            'The latest update may not have included newer data for Fortnight.',
          ),
        }),
      ]);
    },
  );
  it.each(['radio-io-opengd77-1701', 'radio-io-at-d890uv'])(
    'keeps the July record in %s output',
    (id) => {
      const checks = kepsWriteChecks(id, [july], undefined, now);
      expect(checks.eligible).toBe(1);
      expect(
        new Set(getSatelliteKepsWritePreview(id)!([july], { now }).map((row) => row.satelliteId)),
      ).toEqual(new Set([july.id]));
      expect(checks.warnings).toEqual([
        expect.objectContaining({ message: expect.stringContaining('163 days old') }),
      ]);
    },
  );

  it('retains July curation and applies the same overrides when the satellite returns', () => {
    const old = { ...july, noradId: 25544 };
    const overrides = [{ libraryEntityId: old.id, wireName: 'CUSTOM' }];
    const missing = mergeSatelliteSet(
      [old],
      [{ ...recent, noradId: 43017 }],
      'celestrak',
      old.projectId,
    );
    expect(kepsWriteChecks(profile, missing.rows, overrides, now).eligible).toBe(0);
    const returned = mergeSatelliteSet(
      missing.rows,
      [{ ...recent, noradId: 25544 }],
      'celestrak',
      old.projectId,
    );
    expect(
      getSatelliteKepsWritePreview(profile)!(returned.rows, { now, satelliteOverrides: overrides }),
    ).toMatchObject([
      { satelliteId: old.id, encodedName: 'CUSTOM', transmitterId: old.transmitters[0]!.id },
    ]);
    expect(overrides).toEqual([{ libraryEntityId: old.id, wireName: 'CUSTOM' }]);
  });
});

describe('radio-specific slot counts', () => {
  it.each([
    ['radio-io-at-d890uv', 28, 25],
    ['radio-io-opengd77-1701', 15, 25],
    ['radio-io-dm32uv-radiofoundry', 15, 10],
  ] as const)(
    '%s counts required slots, distinct spacecraft and refuses empty writes',
    (id, required, max) => {
      const now = new Date('2024-03-20');
      const rows = Array.from({ length: 15 }, (_, i) =>
        makeSatellite({
          id: 'sat' + i,
          noradId: 25544 + i,
          name: 'Sat ' + i,
          epoch: now.toISOString(),
          transmitters: Array.from({ length: i < 13 ? 2 : 1 }, (_, j) =>
            makeTransmitter({ id: i + '-' + j, label: 'FM ' + j }),
          ),
        }),
      );
      const checks = kepsWriteChecks(id, rows, undefined, now);
      expect(checks.eligible).toBe(required);
      expect(checks.capacity?.max).toBe(max);
      expect(checks.spacecraftCount).toBe(15);
      expect(checks.refusals).toHaveLength(required > max ? 1 : 0);
      expect(kepsWriteChecks(id, [], undefined, now).refusals).toHaveLength(1);
      const removed = kepsWriteChecks(id, rows, [{ libraryEntityId: 'sat0', excluded: true }], now);
      expect(removed.spacecraftCount).toBe(14);
      expect(removed.eligible).toBe(required - (required === 28 ? 2 : 1));
    },
  );
});

it.each(['radio-io-at-d890uv', 'radio-io-opengd77-1701'])(
  'removes a forced-on pair when its spacecraft is excluded on %s and restores it on default',
  (profile) => {
    const row = makeSatellite({ transmitters: [makeTransmitter({ includeInWrite: false })] });
    const pair = { libraryEntityId: 'tx-1', forceInclude: true };
    const excluded = kepsWriteChecks(
      profile,
      [row],
      [pair, { libraryEntityId: row.id, excluded: true }],
    );
    expect(excluded.eligible).toBe(0);
    expect(excluded.entries).toEqual([]);
    const restored = kepsWriteChecks(profile, [row], [pair]);
    expect(restored.eligible).toBe(1);
    expect(restored.entries.some((e) => e.transmitterId === pair.libraryEntityId)).toBe(true);
  },
);
