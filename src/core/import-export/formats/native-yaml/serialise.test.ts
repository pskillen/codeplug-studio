import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { newChannel } from '@core/domain/factories.ts';
import { STUDIO_SCHEMA_VERSION } from '@core/models/schemaVersion.ts';
import { NATIVE_YAML_SCHEMA_VERSION } from '../../projectDocument.ts';
import { serialiseProject } from './serialise.ts';
import {
  fullLibraryAggregate,
  minimalProjectAggregate,
  projectWithRadioBuildAggregate,
} from './testFixtures.ts';

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__/export');

function readGolden(name: string): string {
  return readFileSync(join(fixturesDir, name), 'utf8').trimEnd().replace(/\r\n/g, '\n');
}

function normaliseYamlEol(value: string): string {
  return value.replace(/\r\n/g, '\n');
}

describe('native-yaml serialise', () => {
  it('serialises minimal project', () => {
    expect(normaliseYamlEol(serialiseProject(minimalProjectAggregate()))).toBe(
      readGolden('minimal-project.yaml'),
    );
  });

  it('serialises Above High as a number with the current schema versions', () => {
    const aggregate = minimalProjectAggregate();
    aggregate.channels = [{ ...newChannel(aggregate.meta.projectId, 'Local'), power: 101 }];

    expect(parseYaml(serialiseProject(aggregate))).toMatchObject({
      schemaVersion: NATIVE_YAML_SCHEMA_VERSION,
      studioSchemaVersion: STUDIO_SCHEMA_VERSION,
      library: { channels: [{ power: 101 }] },
    });
  });

  it('serialises full library with FK refs', () => {
    expect(normaliseYamlEol(serialiseProject(fullLibraryAggregate()))).toBe(
      readGolden('full-library.yaml'),
    );
  });

  it('serialises radio build with trait layout, selections, and egress path', () => {
    expect(normaliseYamlEol(serialiseProject(projectWithRadioBuildAggregate()))).toBe(
      readGolden('with-radio-build.yaml'),
    );
  });
});

it('exports Track separately from radio defaults and retains sparse build choices', () => {
  const project = projectWithRadioBuildAggregate();
  const satellite = project.satellites[0]!;
  satellite.tracked = false;
  const pair = satellite.transmitters[0]!;
  pair.dismissed = true;
  project.radioBuilds[0]!.satelliteOverrides = [
    { libraryEntityId: pair.id, excluded: true, wireName: 'Short' },
  ];
  expect(parseYaml(serialiseProject(project))).toMatchObject({
    library: {
      satellites: [
        {
          tracked: false,
          enabled: true,
          transmitters: [{ id: pair.id, dismissed: true, uplinkToneHz: 67 }],
        },
      ],
    },
    radioBuilds: [
      { satelliteOverrides: [{ libraryEntityId: pair.id, excluded: true, wireName: 'Short' }] },
    ],
  });
});
