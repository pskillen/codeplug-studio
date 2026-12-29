import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchSatelliteSet } from './fetchSatelliteSet.ts';
import {
  mockTextFetch,
  setupSatelliteDirectoryTestMocks,
  teardownSatelliteDirectoryTestMocks,
} from './testHelpers.ts';
import { clearDirectoryCache } from './sessionCache.ts';

const validTle = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../core/domain/tle/__fixtures__/valid.tle'),
  'utf8',
);

beforeEach(() => {
  setupSatelliteDirectoryTestMocks();
});

afterEach(() => {
  teardownSatelliteDirectoryTestMocks();
  clearDirectoryCache();
});

describe('fetchSatelliteSet', () => {
  it('returns parsed entries from CelesTrak when it succeeds', async () => {
    mockTextFetch(200, validTle);
    const result = await fetchSatelliteSet();
    expect(result.source).toBe('celestrak');
    expect(result.entries).toHaveLength(2);
    expect(result.warnings).toEqual([]);
  });

  it('falls back to AMSAT when CelesTrak is unreachable', async () => {
    let call = 0;
    vi.stubGlobal('fetch', async () => {
      call += 1;
      if (call === 1) throw new Error('network error');
      return new Response(validTle, { status: 200 });
    });

    const result = await fetchSatelliteSet();
    expect(result.source).toBe('amsat');
    expect(result.entries).toHaveLength(2);
    expect(call).toBe(2);
  });

  it('propagates the AMSAT error when both sources fail', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('network error');
    });

    await expect(fetchSatelliteSet()).rejects.toThrow();
  });
});

it('tries AMSAT after an unreadable primary feed and keeps both sets of warnings', async () => {
  const replies = ['broken', validTle + '\nbroken'];
  vi.stubGlobal('fetch', async () => new Response(replies.shift()));
  const result = await fetchSatelliteSet({ refresh: true });
  expect(result.source).toBe('amsat');
  expect(result.entries).toHaveLength(2);
  expect(result.warnings).toHaveLength(2);
});

it('rejects two empty feeds', async () => {
  mockTextFetch(200, '');
  await expect(fetchSatelliteSet({ refresh: true })).rejects.toThrow(/no usable satellite data/i);
});

it('retains the primary warning when AMSAT fails', async () => {
  const replies = [new Response('broken'), new Response('', { status: 500 })];
  vi.stubGlobal('fetch', async () => replies.shift());
  await expect(fetchSatelliteSet({ refresh: true })).rejects.toThrow(
    /Incomplete TLE group.*AMSAT returned 500/,
  );
});

it('retains the primary warning when AMSAT has no records', async () => {
  const replies = [new Response('broken'), new Response('')];
  vi.stubGlobal('fetch', async () => replies.shift());
  await expect(fetchSatelliteSet({ refresh: true })).rejects.toThrow(
    /Incomplete TLE group.*No usable satellite data/,
  );
});
