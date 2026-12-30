import { expect, it } from 'vitest';
import { orbitAge } from './useOrbitAge.ts';
it('separates unknown and stale dates from recent epochs at the chosen boundary', () => {
  const epoch = '2026-08-01T00:00:00Z';
  const boundary = Date.parse(epoch) + 14 * 86400000;
  expect(orbitAge(epoch, boundary - 1)).toEqual({ kind: 'current', days: 13 });
  expect(orbitAge(epoch, boundary)).toEqual({ kind: 'stale', days: 14 });
  expect(orbitAge(epoch, boundary, 15).kind).toBe('current');
  for (const date of [undefined, '', 'bad'])
    expect(orbitAge(date, boundary)).toEqual({ kind: 'unknown', days: null });
});
