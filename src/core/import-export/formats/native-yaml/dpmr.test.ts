import { stringify } from 'yaml';
import { expect, it } from 'vitest';
import { newChannel } from '@core/domain/factories.ts';
import { documentFromAggregate } from '../../projectDocument.ts';
import { serialiseProject } from './serialise.ts';
import { parseProjectDocument } from './parse.ts';
import {
  FIXTURE_CHANNEL_B_ID,
  FIXTURE_PROJECT_ID,
  minimalProjectAggregate,
  projectWithRadioBuildAggregate,
} from './testFixtures.ts';
import { expansionWireKey } from '@core/import-export/channelExpansion/modeExportSuffix.ts';

it('a dPMR profile round-trips at schema 34', () => {
  const profile = {
    mode: 'dpmr' as const,
    addressing: 'configured' as const,
    channelCode: 12,
    commonId: null,
    calledId: '123456*',
    ownId: '0000042',
    squelchMode: 'all' as const,
  };
  const yaml = serialiseProject({
    ...minimalProjectAggregate(),
    channels: [
      {
        ...newChannel(FIXTURE_PROJECT_ID, 'PMR'),
        primaryMode: 'dpmr',
        modeProfiles: [profile],
      },
    ],
  });
  expect(yaml).toContain('studioSchemaVersion: 34');
  const channel = parseProjectDocument(yaml).channels[0]!;
  expect(channel.primaryMode).toBe('dpmr');
  expect(channel.modeProfiles).toEqual([profile]);
});

it('a schema 33 project opens unchanged, and a missing dPMR field reads as not set', () => {
  const document = documentFromAggregate(minimalProjectAggregate());
  const yaml = stringify({
    ...document,
    studioSchemaVersion: 33,
    library: {
      ...document.library,
      channels: [{ ...newChannel(FIXTURE_PROJECT_ID, 'PMR'), modeProfiles: [{ mode: 'dpmr' }] }],
    },
  });
  expect(parseProjectDocument(yaml).channels[0]!.modeProfiles).toEqual([
    {
      mode: 'dpmr',
      addressing: null,
      channelCode: null,
      commonId: null,
      calledId: null,
      ownId: null,
      squelchMode: null,
    },
  ]);
});

it('a renamed dPMR record of a multi-mode channel survives a round trip', () => {
  const aggregate = projectWithRadioBuildAggregate();
  const build = aggregate.radioBuilds[0]!;
  const key = expansionWireKey(FIXTURE_CHANNEL_B_ID, 'dpmr');
  expect(key).toBe(`${FIXTURE_CHANNEL_B_ID}:-DP`);
  const yaml = serialiseProject({
    ...aggregate,
    radioBuilds: [
      {
        ...build,
        channelOverrides: [
          ...build.channelOverrides,
          { libraryEntityId: key, wireName: 'PMR dee' },
        ],
      },
    ],
  });
  expect(
    parseProjectDocument(yaml).radioBuilds[0]!.channelOverrides.find(
      (row) => row.libraryEntityId === key,
    )?.wireName,
  ).toBe('PMR dee');
});
