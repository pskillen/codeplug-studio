import { expect, it } from 'vitest';
import { newSatellite } from '@core/domain/factories.ts';
import { synthesizeLegacySatelliteTransmitters } from '@core/domain/satellite/legacySatelliteTransmitters.ts';
import { packSatelliteBank } from '@integrations/radio-io/radios/opengd77/satelliteCodec.ts';
import { kepsWriteChecks } from './satelliteKepsWriteAdapters.ts';

const now = new Date('2024-03-05');
const profiles = ['radio-io-opengd77-1701', 'radio-io-opengd77-md9600'];
const [pair] = synthesizeLegacySatelliteTransmitters({
  uplinkHz: 145990000,
  downlinkHz: 437800000,
  uplinkToneHz: 67,
  downlinkToneHz: null,
});
function spacecraft(index: number, count: number) {
  return newSatellite('project', 'Sat ' + index, 25544 + index, {
    id: 'sat' + index,
    epoch: index === 0 ? '2024-02-14' : now.toISOString(),
    transmitters: Array.from({ length: count }, (_, j) => ({
      ...pair,
      mode: 'FM',
      label: 'FM ' + j,
      id: index + '-' + j,
    })),
  });
}
function exclude(libraryEntityId: string) {
  return { libraryEntityId, excluded: true };
}

it.each(profiles)(
  '%s retains a legacy orbit and its age warning with its sole pair excluded',
  (profile) => {
    const row = spacecraft(0, 1);
    const satelliteOverrides = [exclude('0-0')];
    const checks = kepsWriteChecks(profile, [row], satelliteOverrides, now);
    expect(checks.eligible).toBe(1);
    expect(checks.refusals).toEqual([]);
    expect(checks.entries.map((entry) => entry.transmitterId)).toEqual(['', '', '']);
    expect(checks.warnings).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('Sat 0') }),
    );
    const bank = packSatelliteBank(checks.satellites, { satelliteOverrides });
    expect(bank).toEqual(packSatelliteBank([{ ...row, transmitters: [] }]));
    expect(bank).not.toEqual(packSatelliteBank([]));
    expect(bank).not.toEqual(packSatelliteBank([row]));
  },
);

it.each(profiles)('%s frees a slot only when the spacecraft itself is excluded', (profile) => {
  const rows = Array.from({ length: 15 }, (_, i) => spacecraft(i, i < 13 ? 2 : 1));
  const satelliteOverrides = [exclude('0-0'), exclude('0-1')];
  const checks = kepsWriteChecks(profile, rows, satelliteOverrides, now);
  expect(checks.eligible).toBe(15);
  expect(checks.entries).toHaveLength(45);
  expect(
    checks.entries.filter((e) => e.satelliteId === 'sat0').map((e) => e.transmitterId),
  ).toEqual(['', '', '']);
  expect(packSatelliteBank(checks.satellites, { satelliteOverrides })).toEqual(
    packSatelliteBank(rows, { satelliteOverrides }),
  );
  const without = kepsWriteChecks(profile, rows, [...satelliteOverrides, exclude('sat0')], now);
  expect(without.eligible).toBe(14);
  expect(without.entries.some((e) => e.satelliteId === 'sat0')).toBe(false);
  expect(without.warnings).toEqual([]);
});

it.each(['radio-io-at-d890uv', 'radio-io-dm32uv-radiofoundry'])(
  '%s removes excluded pairs from its write',
  (profile) => {
    const rows = [spacecraft(0, 2)];
    const partial = kepsWriteChecks(profile, rows, [exclude('0-0')], now);
    expect(partial.entries.map((e) => e.transmitterId)).toEqual(['0-1']);
    const none = kepsWriteChecks(profile, rows, [exclude('0-0'), exclude('0-1')], now);
    expect(none.eligible).toBe(0);
    expect(none.entries).toEqual([]);
    expect(none.refusals).toHaveLength(1);
  },
);

it.each(profiles)('%s does not create an orbit-only record from an unavailable pair', (profile) => {
  const row = spacecraft(0, 1);
  const original = row.transmitters[0]!;
  const off = { ...original, includeInWrite: false };
  const include = [{ libraryEntityId: original.id, forceInclude: true }];
  const excluded = [exclude(original.id)];
  const disabled = { ...row, transmitters: [off] };
  expect(kepsWriteChecks(profile, [disabled], excluded, now).eligible).toBe(0);
  expect(
    kepsWriteChecks(profile, [disabled], include, now).entries.some(
      (e) => e.transmitterId === original.id,
    ),
  ).toBe(true);
  for (const unavailable of [
    { ...original, dismissed: true },
    { ...original, uplinkHz: null, downlinkHz: null },
  ]) {
    for (const choices of [include, excluded]) {
      expect(
        kepsWriteChecks(profile, [{ ...row, transmitters: [unavailable] }], choices, now).eligible,
      ).toBe(0);
    }
  }
});
