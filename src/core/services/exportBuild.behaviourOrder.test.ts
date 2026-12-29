/**
 * The most specific setting wins in every file format that carries transmit permission: library
 * default, then build default, then the channel's own. The cable Write of every radio runs the
 * same cases in src/test/radioIoLibraryDefaults.test.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  emptyLibrary,
  newChannel,
  newOwnDigitalId,
  newRadioBuildForProfile,
  newZone,
} from '@core/domain/factories.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import { parseCsv } from '@core/import-export/csvParse.ts';
import { exportAdapters } from '@core/import-export/registry.ts';
import { parseRadioFoundryCodeplug } from '@core/import-export/formats/radiofoundry/parse.ts';
import type { NeonplugCodeplugData } from '@core/import-export/formats/neonplug/wireTypes.ts';
import {
  DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS,
  type EffectiveForbidTransmit,
  type ForbidTransmitOverride,
} from '@core/models/channelBehaviourDefaults.ts';
import type { Channel } from '@core/models/library.ts';
import type { BuildExportSettings } from '@core/models/radioBuild.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import { exportBuildAll, exportBuildBinary, exportBuildSingleFile } from './exportBuild.ts';

const NAMES = { default: 'Inherit', allow: 'Allowed', forbid: 'Forbid' } as const;

function channel(own: ForbidTransmitOverride, index: number): Channel {
  return {
    ...newChannel('p1', NAMES[own]),
    id: own,
    rxFrequency: 145_200_000 + index * 25_000,
    txFrequency: 145_200_000 + index * 25_000,
    forbidTransmit: own,
    modeProfiles: [defaultModeProfile('fm')],
  };
}

function libraryOf(channels: Channel[], forbidTransmit: boolean): LibrarySlice {
  return {
    ...emptyLibrary(),
    ownDigitalIds: [
      { ...newOwnDigitalId('p1', 'dmr', 'Home', 2_351_234), id: 'own', isDefault: true },
    ],
    channels,
    zones: [
      {
        ...newZone('p1', 'Zone'),
        id: 'zone',
        members: channels.map((row) => ({ kind: 'channel' as const, channelId: row.id })),
      },
    ],
    channelDefaults: { ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS, forbidTransmit },
  };
}

type Pair = ReturnType<typeof newRadioBuildForProfile>;

function csvFlags(content: string, name: string, column: string, on: string) {
  const [head, ...rows] = parseCsv(content);
  const at = (header: string) => {
    const index = head!.indexOf(header);
    expect(index, header).toBeGreaterThanOrEqual(0);
    return index;
  };
  const [nameAt, columnAt] = [at(name), at(column)];
  return new Map(rows.map((row) => [row[nameAt]!, row[columnAt] === on]));
}

/** For each format: receive only by channel name, as the exported file says. */
const FORMATS: Record<
  string,
  { profileId: string; read: (pair: Pair, library: LibrarySlice) => Map<string, boolean> }
> = {
  opengd77: {
    profileId: 'opengd77-1701',
    read: ({ build, egress }, library) =>
      csvFlags(
        exportBuildAll({ build, egress, library }).files['Channels.csv']!,
        'Channel Name',
        'Rx Only',
        'Yes',
      ),
  },
  dm32: {
    profileId: 'dm32-baofeng-dm32uv',
    read: ({ build, egress }, library) =>
      csvFlags(
        exportBuildAll({ build, egress, library }).files['Channels.csv']!,
        'Channel Name',
        'Forbid TX',
        '1',
      ),
  },
  anytone: {
    profileId: 'anytone-at-d890uv',
    read: ({ build, egress }, library) =>
      csvFlags(
        exportBuildAll({ build, egress, library }).files['Channel.CSV']!,
        'Channel Name',
        'PTT Prohibit',
        'On',
      ),
  },
  chirp: {
    profileId: 'chirp-uv5r',
    read: ({ build, egress }, library) =>
      csvFlags(exportBuildSingleFile({ build, egress, library }).content, 'Name', 'Duplex', 'off'),
  },
  neonplug: {
    profileId: 'neonplug-dm32uv',
    read: ({ build, egress }, library) => {
      const { files } = exportBuildAll({ build, egress, library });
      const data = JSON.parse(files['codeplug.json']!) as NeonplugCodeplugData;
      return new Map(data.channels.map((row) => [row.name, row.forbidTx]));
    },
  },
  radiofoundry: {
    profileId: 'radiofoundry-dm32uv',
    read: ({ build, egress }, library) =>
      new Map(
        parseRadioFoundryCodeplug(exportBuildBinary({ build, egress, library }).bytes).channels.map(
          (row) => [row.name, row.forbidTransmit === 'forbid'],
        ),
      ),
  },
};

function receiveOnly(
  formatId: string,
  library: LibrarySlice,
  settings: BuildExportSettings,
  layout?: Pair['build']['layout'],
) {
  const { profileId, read } = FORMATS[formatId]!;
  const pair = newRadioBuildForProfile('p1', profileId);
  expect(pair.egress.formatId).toBe(formatId);
  const build = {
    ...pair.build,
    exportSettings: { ...pair.build.exportSettings, ...settings },
    ...(layout ? { layout } : {}),
  };
  return read({ ...pair, build }, library);
}

it('covers every radio file format', () => {
  // Native YAML is a copy of the project, not a projection of a build.
  const ids = exportAdapters.map((adapter) => adapter.id).filter((id) => id !== 'native-yaml');
  expect(Object.keys(FORMATS).sort()).toEqual([...ids].sort());
});

describe.each(Object.keys(FORMATS))('%s file export', (formatId) => {
  it.each([
    { library: 'allow', build: undefined, inherited: false },
    { library: 'forbid', build: undefined, inherited: true },
    { library: 'forbid', build: 'allow', inherited: false },
    { library: 'allow', build: 'forbid', inherited: true },
  ] satisfies {
    library: EffectiveForbidTransmit;
    build?: EffectiveForbidTransmit;
    inherited: boolean;
  }[])(
    "library $library, build $build: a channel's own setting is kept",
    ({ library, build, inherited }) => {
      const channels = (['default', 'allow', 'forbid'] as const).map(channel);
      const flags = receiveOnly(formatId, libraryOf(channels, library === 'forbid'), {
        defaultForbidTransmit: build,
      });
      expect(Object.fromEntries(flags)).toMatchObject({
        Inherit: inherited,
        Allowed: false,
        Forbid: true,
      });
    },
  );
});

describe.each(['dm32', 'neonplug'])('%s "… Scan" channel', (formatId) => {
  it.each([
    { first: 'forbid', library: false, build: undefined, expected: false },
    { first: 'allow', library: true, build: undefined, expected: true },
    { first: 'forbid', library: true, build: 'allow', expected: false },
    { first: 'allow', library: false, build: 'forbid', expected: true },
  ] as const)(
    'follows library $library, build $build, not the first channel ($first)',
    ({ first, library, build, expected }) => {
      const flags = receiveOnly(
        formatId,
        libraryOf([channel(first, 0)], library),
        { exportZoneDerivedScanLists: true, defaultForbidTransmit: build },
        {
          sections: [
            {
              kind: 'zoneGrouping',
              zones: [{ id: 'zone', name: 'Zone', channelIds: [first], exportScanList: true }],
            },
          ],
        },
      );
      expect(flags.get('Zone Scan')).toBe(expected);
      expect(flags.get(NAMES[first])).toBe(first === 'forbid');
    },
  );
});

describe.each(Object.keys(FORMATS))('%s file export notes', (formatId) => {
  it('names the channels that still transmit in a receive-only build', () => {
    const pair = newRadioBuildForProfile('p1', FORMATS[formatId]!.profileId);
    const args = {
      egress: pair.egress,
      build: {
        ...pair.build,
        exportSettings: { ...pair.build.exportSettings, defaultForbidTransmit: 'forbid' as const },
      },
      library: libraryOf((['default', 'allow', 'forbid'] as const).map(channel), false),
    };
    const { warnings } =
      formatId === 'chirp'
        ? exportBuildSingleFile(args)
        : formatId === 'radiofoundry'
          ? exportBuildBinary(args)
          : exportBuildAll(args);
    const notes = warnings.filter((row) => row.kind === 'build_default');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ field: 'transmit', severity: 'problem', changedCount: 1 });
    expect(notes[0]!.kept.map((row) => row.label)).toEqual([expect.stringContaining('Allowed')]);
  });
});
