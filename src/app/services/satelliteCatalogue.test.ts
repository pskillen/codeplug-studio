import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { newSatellite } from '@core/domain/factories.ts';
import {
  mockTextFetch,
  setupSatelliteDirectoryTestMocks,
  teardownSatelliteDirectoryTestMocks,
} from '@integrations/satellites/testHelpers.ts';
import { browseSatelliteCatalogue, reviewSatelliteTransmitters } from './satelliteCatalogue.ts';

beforeEach(() => setupSatelliteDirectoryTestMocks());
afterEach(() => teardownSatelliteDirectoryTestMocks());

const saved = newSatellite('project', 'Custom', 25544);
const pair = {
  uuid: 'first',
  norad_cat_id: 25544,
  description: 'FM repeater',
  mode: 'FM',
  uplink_low: 145990000,
  downlink_low: 437800000,
};

it('offers unsaved spacecraft only and defers transmitter lookups', async () => {
  mockTextFetch(200, readFileSync('src/core/domain/tle/__fixtures__/valid.tle', 'utf8'));
  const candidates = await browseSatelliteCatalogue('project', [saved]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(candidates).toMatchObject([
    { noradId: 43017, enabled: false, tracked: false, projectId: 'project', transmitters: [] },
  ]);
});

it('proposes changed data without reordering existing pairs or enabling new ones', async () => {
  const next = { ...pair, uuid: 'second' };
  mockTextFetch(200, JSON.stringify([pair, next]));
  const { satellite } = await reviewSatelliteTransmitters(saved);
  const first = satellite.transmitters[0]!;
  first.label = 'Local';
  first.uplinkToneHz = 67;
  first.includeInWrite = true;
  mockTextFetch(
    200,
    JSON.stringify([
      next,
      { ...pair, mode: 'CW' },
      { ...pair, uuid: 'third' },
      { ...pair, uuid: 'third' },
      { ...pair, uuid: 'other', norad_cat_id: 43017 },
    ]),
  );
  const review = await reviewSatelliteTransmitters(satellite);
  expect(review).toMatchObject({ added: 1, updated: 1, unchanged: 1 });
  expect(review.satellite.transmitters).toMatchObject([
    { ...first, mode: 'CW', satnogsSyncedAt: expect.any(String) },
    satellite.transmitters[1],
    { satnogsUuid: 'third', includeInWrite: false },
  ]);
  expect(first.mode).toBe('FM');
  expect(saved.transmitters).toEqual([]);
});

it('surfaces SatNOGS cooldowns without proposing changes', async () => {
  mockTextFetch(429, '');
  await expect(reviewSatelliteTransmitters(saved)).rejects.toThrow(/rate limit/i);
  await expect(reviewSatelliteTransmitters(saved)).rejects.toThrow(/rate limit/i);
  expect(fetch).toHaveBeenCalledTimes(1);
});
