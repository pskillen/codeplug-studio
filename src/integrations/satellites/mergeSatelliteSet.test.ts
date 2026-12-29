import { describe, expect, it } from 'vitest';
import { newSatellite } from '@core/domain/factories.ts';
import type { ParsedTleEntry } from '@core/domain/tle/tleTypes.ts';
import { mergeSatelliteSet, satelliteCandidates } from './mergeSatelliteSet.ts';

const PROJECT_ID = 'project-1';

function entry(overrides: Partial<ParsedTleEntry> = {}): ParsedTleEntry {
  return {
    name: 'ISS (ZARYA)',
    noradId: 25544,
    tleLine1: '1 25544U 98067A   24045.51782528  .00016717 00000-0   30589-3 0  9993',
    tleLine2: '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.4956032 430001',
    epoch: '2024-02-14T12:25:40.104Z',
    classification: 'U',
    inclinationDeg: 51.6416,
    raanDeg: 247.4627,
    eccentricity: 0.0006703,
    argPerigeeDeg: 130.536,
    meanAnomalyDeg: 325.0288,
    meanMotionRevPerDay: 15.4956032,
    bstar: 0.00030589,
    elementSetNumber: 999,
    revolutionNumber: 43000,
    ...overrides,
  };
}

describe('mergeSatelliteSet', () => {
  it('offers only unseen spacecraft and defaults both choices off', () => {
    const saved = newSatellite(PROJECT_ID, 'Custom', 12345);
    const rows = satelliteCandidates(
      [saved],
      [entry(), entry(), entry({ noradId: 12345 })],
      'celestrak',
      PROJECT_ID,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      noradId: 25544,
      enabled: false,
      tracked: false,
      source: 'celestrak',
    });
  });

  it('preserves id, enabled, and revision on an unchanged refresh', () => {
    const existing = newSatellite(PROJECT_ID, 'ISS (ZARYA)', 25544, {
      enabled: false,
      revision: 5,
    });
    const result = mergeSatelliteSet([existing], [entry()], 'celestrak');

    expect(result).toMatchObject({ updated: 0, unchanged: 1 });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      id: existing.id,
      enabled: false,
      revision: 5,
    });
  });

  it('counts an updated row when the TLE lines changed, still preserving enabled', () => {
    const existing = newSatellite(PROJECT_ID, 'ISS (ZARYA)', 25544, { enabled: false });
    const refreshed = entry({
      epoch: '2024-02-15T00:00:00Z',
      tleLine1: '1 25544U 98067A   24046.51782528  .00016717 00000-0   30589-3 0  9993',
    });
    const result = mergeSatelliteSet([existing], [refreshed], 'celestrak');

    expect(result).toMatchObject({ updated: 1, unchanged: 0 });
    expect(result.rows[0]).toMatchObject({
      id: existing.id,
      enabled: false,
      tleLine1: refreshed.tleLine1,
    });
  });

  it('keeps satellites missing from a fresh fetch rather than deleting them', () => {
    const gone = newSatellite(PROJECT_ID, 'Retired Sat', 99999);
    const result = mergeSatelliteSet([gone], [entry()], 'celestrak');

    expect(result.rows).toEqual([gone]);
    expect(result.rows.some((row) => row.noradId === 99999)).toBe(true);
    expect(result.missing).toEqual(['Retired Sat']);
  });
});

it('keeps a curated satellite through absence, an older fallback and a fresh return', () => {
  const original = newSatellite(PROJECT_ID, 'Custom', 25544, {
    enabled: false,
    revision: 7,
    transmitters: [
      {
        id: 'manual',
        label: 'My FM',
        source: 'manual',
        mode: 'FM',
        includeInWrite: true,
        dismissed: false,
        uplinkHz: 145850000,
        downlinkHz: 436795000,
        uplinkToneHz: null,
        downlinkToneHz: null,
        satnogsUuid: null,
        satnogsAlive: null,
        satnogsStatus: null,
        satnogsSyncedAt: null,
      },
    ],
  });
  const missing = mergeSatelliteSet([original], [entry({ noradId: 12345 })], 'celestrak');
  expect(missing.rows).toContainEqual(original);
  const older = mergeSatelliteSet(
    missing.rows,
    [entry({ epoch: '2024-01-01T00:00:00Z' })],
    'amsat',
  );
  expect(older.rows).toContainEqual(original);
  expect(older.older).toEqual(['Custom']);
  const fresh = entry({ epoch: '2024-03-01T00:00:00Z' });
  const returned = mergeSatelliteSet(older.rows, [fresh], 'celestrak');
  expect(returned.rows[0]).toMatchObject({
    id: original.id,
    name: 'Custom',
    enabled: false,
    revision: 7,
    transmitters: original.transmitters,
    epoch: fresh.epoch,
  });
});

it('never accepts library identity or choices as orbit fields, including on discovery', () => {
  const saved = newSatellite(PROJECT_ID, 'Custom', 25544, {
    revision: 5,
    enabled: false,
    tracked: true,
  });
  const feed = newSatellite('other', 'From feed', 25544, {
    epoch: '2026-12-15T00:00:00Z',
    tracked: false,
    enabled: true,
  });
  const { rows } = mergeSatelliteSet([saved], [feed], 'amsat', PROJECT_ID);
  expect(rows[0]).toMatchObject({ ...saved, epoch: feed.epoch, source: 'amsat' });
  const [candidate] = satelliteCandidates([], [feed], 'amsat', PROJECT_ID);
  expect(candidate).toMatchObject({ projectId: PROJECT_ID, tracked: false, enabled: false });
  expect(candidate?.id).not.toBe(feed.id);
  expect(() => mergeSatelliteSet([saved], [feed], 'amsat', 'other')).toThrow(/different project/);
});
