import { expect, it } from 'vitest';
import { fullLibraryAggregate } from '@core/import-export/formats/native-yaml/testFixtures.ts';
import {
  effectiveWriteSatellites,
  isSatelliteTracked,
  withSatelliteDefaults,
  withSatelliteSelection,
} from './satelliteSelection.ts';

const legacy = fullLibraryAggregate().satellites[0]!;
const pair = legacy.transmitters[0]!;

it.each([true, false])(
  'preserves legacy tracking and first write when enabled is %s',
  (enabled) => {
    const row = { ...legacy, enabled };
    expect(isSatelliteTracked(row)).toBe(enabled);
    expect(effectiveWriteSatellites([row])).toEqual(enabled ? [row] : []);
    expect(isSatelliteTracked(withSatelliteDefaults(row, { enabled: !enabled }))).toBe(enabled);
    expect(withSatelliteDefaults(row, { tracked: !enabled }).enabled).toBe(enabled);
  },
);

it('projects two builds independently and resets only membership', () => {
  const row = { ...legacy, enabled: false, transmitters: [{ ...pair, includeInWrite: false }] };
  const custom = [
    { libraryEntityId: pair.id, wireName: 'Custom', satelliteBankSlot: 'fm' as const },
  ];
  const included = withSatelliteSelection(custom, row.id, 'include');
  const a = withSatelliteSelection(included, pair.id, 'include');
  const b = withSatelliteSelection(included, pair.id, 'exclude');
  expect(effectiveWriteSatellites([row], a)).toEqual([legacy]);
  expect(effectiveWriteSatellites([row], b)).toEqual([{ ...row, enabled: true }]);
  expect(effectiveWriteSatellites([row])).toEqual([]);
  expect(
    withSatelliteSelection(withSatelliteSelection(a, pair.id, 'inherit'), row.id, 'inherit'),
  ).toEqual(custom);
  expect(effectiveWriteSatellites([legacy], withSatelliteSelection(a, row.id, 'exclude'))).toEqual(
    [],
  );
});

it('cannot force a hidden or invalid pair onto a build', () => {
  const transmitters = [
    { ...pair, dismissed: true },
    { ...pair, uplinkHz: null, downlinkHz: null },
    { ...pair, downlinkHz: -1 },
  ].map((t, i) => ({ ...t, id: String(i) }));
  const overrides = transmitters.map((t) => ({ libraryEntityId: t.id, forceInclude: true }));
  expect(
    effectiveWriteSatellites([{ ...legacy, transmitters }], overrides)[0]!.transmitters.every(
      (t) => !t.includeInWrite,
    ),
  ).toBe(true);
});
