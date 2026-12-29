import { it, expect } from 'vitest';
import { newSatellite } from '@core/domain/factories.ts';
import type { SatelliteTransmitter } from '@core/models/satelliteTransmitter.ts';
import { buildTrackingRows } from './trackingSource.ts';

const pair: SatelliteTransmitter = {
  id: 'a',
  label: 'FM',
  mode: 'FM',
  uplinkHz: 145850000,
  downlinkHz: 436795000,
  uplinkToneHz: null,
  downlinkToneHz: null,
  source: 'manual',
  satnogsUuid: null,
  satnogsAlive: null,
  satnogsStatus: null,
  satnogsSyncedAt: null,
  dismissed: false,
  includeInWrite: true,
};
const rows = [
  newSatellite('project', 'ISS', 25544, {
    id: 'iss',
    tracked: false,
    transmitters: [
      pair,
      { ...pair, id: 'b', includeInWrite: false },
      { ...pair, id: 'c', mode: 'BPSK' },
    ],
  }),
  newSatellite('project', 'Other', 999, { tracked: true, enabled: false }),
];
it('follows the chosen build and only the eligible pair, independently of Track', () => {
  const egress = { profileId: 'radio-io-at-d890uv' };
  const one = buildTrackingRows(rows, {
    egress,
    build: { id: '1', name: 'First', satelliteOverrides: [] },
  });
  const two = buildTrackingRows(rows, {
    egress,
    build: {
      id: '2',
      name: 'Second',
      satelliteOverrides: [
        { libraryEntityId: 'a', excluded: true },
        { libraryEntityId: 'b', forceInclude: true },
      ],
    },
  });
  expect(one).toMatchObject([{ id: 'iss', transmitters: [{ id: 'a' }] }]);
  expect(two).toMatchObject([{ id: 'iss', transmitters: [{ id: 'b' }] }]);
  expect(rows[0]!.transmitters).toHaveLength(3);
});
it('keeps an eligible orbit with no selected pair slots', () => {
  const selected = buildTrackingRows(rows, {
    egress: { profileId: 'radio-io-opengd77-1701' },
    build: {
      id: '3',
      name: 'Third',
      satelliteOverrides: [{ libraryEntityId: 'a', excluded: true }],
    },
  });
  expect(selected).toMatchObject([{ id: 'iss', transmitters: [] }]);
});
