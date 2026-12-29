/**
 * One "what this radio gets" expansion per target: the Channels preview, the file export, the
 * cable write and the Write dialog's count must list the same records.
 */
import { describe, expect, it } from 'vitest';
import { parseCsv } from '@core/import-export/csvParse.ts';
import { radioFoundryFileChannelNames } from '@core/import-export/channelExpansion/__testUtils__/radioFoundryFileNames.ts';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import { exportBuildAll, exportBuildBinary } from '@core/services/exportBuild.ts';
import { previewWireRows } from '@core/services/previewWireRows.ts';
import {
  matrixBuild,
  matrixLibrary,
} from '@core/import-export/channelExpansion/__testUtils__/multiModeMatrix.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import { listRadioTargets, radioTargetFor } from '@core/radio-targets/index.ts';
import { prepareRadioWriteImage } from './radioIoSession.ts';

function target(radioTargetId: string, profileId: string) {
  const { library } = matrixLibrary();
  const { build, egress } = matrixBuild(radioTargetId, profileId);
  return { library, build, egress };
}

function previewNames(
  build: RadioBuild,
  library: ReturnType<typeof matrixLibrary>['library'],
): string[] {
  return previewWireRows(build, library, 'channel')
    .filter((row) => !row.excluded)
    .map((row) => row.effectiveWireName)
    .sort();
}

function cableChannels(
  build: RadioBuild,
  egress: EgressPath,
  library: ReturnType<typeof matrixLibrary>['library'],
) {
  return prepareRadioWriteImage(build, egress, library);
}

const sorted = (names: string[]) => [...names].sort();

/** The Web Serial egress of a radio target. */
const cableProfile = (radioTargetId: string) =>
  radioTargetFor(radioTargetId)!.compatibleEgress.find((e) => e.formatId === 'radio-io')!.profileId;

describe('OpenGD77 (one record per mode)', () => {
  const { library, build, egress } = target('baofeng-dm1701', 'radio-io-opengd77-1701');

  it('preview, file and cable list the same records', async () => {
    const csv = matrixBuild('baofeng-dm1701', 'opengd77-1701');
    const file = exportBuildAll({ build: csv.build, egress: csv.egress, library });
    const fileNames = parseCsv(file.files['Channels.csv']!)
      .slice(1)
      .map((row) => row[1]!);
    const prepared = await cableChannels(build, egress, library);
    const cable = prepared.channels.map((dto) => dto.wireName);
    expect(sorted(cable)).toEqual(sorted(fileNames));
    expect(previewNames(csv.build, library)).toEqual(sorted(fileNames));
    expect(previewNames(build, library)).toEqual(sorted(fileNames));
    // The Write count is the cable list.
    expect(prepared.channels).toHaveLength(fileNames.length);
  });

  it('shows the dropped-mode notes on the cable as info', async () => {
    const prepared = await cableChannels(build, egress, library);
    const notes = prepared.warnings.filter((w) => w.severity === 'info').map(formatExportWarning);
    expect(notes.join('\n')).toMatch(/NXDN|dropped|unsupported/i);
  });
});

describe('RadioFoundry (one record per mode, every board)', () => {
  for (const radioTargetId of listRadioTargets()
    .map((t) => t.id)
    .filter((id) => id.endsWith('-radiofoundry'))) {
    it(`${radioTargetId}: preview, file, cable and count agree`, async () => {
      const { library } = matrixLibrary();
      const { build, egress } = matrixBuild(radioTargetId, cableProfile(radioTargetId));
      const prepared = await cableChannels(build, egress, library);
      const cable = prepared.channels.map((dto) => dto.wireName);
      const bytes = prepared.radioFoundryWrite!.bytes;
      const written = radioFoundryFileChannelNames(bytes);
      expect(sorted(cable)).toEqual(sorted(written));
      expect(previewNames(build, library)).toEqual(sorted(written));
      expect(cable).toContain('Hotspot-NX');
      expect(cable).toContain('Hotspot-M17');
      expect(cable).toContain('Hotspot-P25');
    });
  }

  it('the cable image is the file image', async () => {
    const { library } = matrixLibrary();
    const csv = matrixBuild('baofeng-dm1701-radiofoundry', 'radiofoundry-dm1701');
    const file = exportBuildBinary({ build: csv.build, egress: csv.egress, library });
    const fileNames = radioFoundryFileChannelNames(file.bytes);
    const { build, egress } = matrixBuild(
      'baofeng-dm1701-radiofoundry',
      cableProfile('baofeng-dm1701-radiofoundry'),
    );
    const prepared = await cableChannels(build, egress, library);
    expect(sorted(prepared.channels.map((dto) => dto.wireName))).toEqual(sorted(fileNames));
  });
});

describe('DM-32UV stock (FM+DMR on one record; main mode transmits)', () => {
  it('CSV, NeonPlug-style cable and preview agree on an FM-main channel', async () => {
    const { library, build, egress } = target('baofeng-dm32uv', 'radio-io-dm32uv');
    const csv = matrixBuild('baofeng-dm32uv', 'dm32-baofeng-dm32uv');
    const file = exportBuildAll({ build: csv.build, egress: csv.egress, library });
    const rows = parseCsv(file.files['Channels.csv']!);
    const header = rows[0]!;
    const nameCol = header.indexOf('Channel Name');
    const typeCol = header.indexOf('Channel Type');
    const typeOf = (name: string) => rows.find((row) => row[nameCol] === name)?.[typeCol];
    expect(typeOf('FmDmr')).toBe('Fixed Analog');
    expect(typeOf('DmrFm')).toBe('Fixed Digital');
    const prepared = await cableChannels(build, egress, library);
    const dto = (name: string) => prepared.channels.find((c) => c.wireName === name);
    expect(dto('FmDmr')?.mode).toBe('fixed-analog');
    expect(dto('DmrFm')?.mode).toBe('fixed-digital');
    expect(sorted(prepared.channels.map((c) => c.wireName))).toEqual(
      sorted(rows.slice(1).map((row) => row[nameCol]!)),
    );
    expect(previewNames(build, library)).toEqual(sorted(prepared.channels.map((c) => c.wireName)));
  });
});

describe('AT-D890UV stock (talk-group copies digital-first)', () => {
  it('file and cable write D+A TX D on the talk-group copies of an FM-main channel', async () => {
    const { library, build, egress } = target('anytone-at-d890uv', 'radio-io-at-d890uv');
    const csv = matrixBuild('anytone-at-d890uv', 'anytone-at-d890uv');
    const file = exportBuildAll({ build: csv.build, egress: csv.egress, library });
    const rows = parseCsv(file.files['Channel.CSV']!);
    const header = rows[0]!;
    const nameCol = header.indexOf('Channel Name');
    const typeCol = header.indexOf('Channel Type');
    const fileTypes = new Map(rows.slice(1).map((row) => [row[nameCol]!, row[typeCol]!]));
    const prepared = await cableChannels(build, egress, library);
    expect(sorted(prepared.channels.map((c) => c.wireName))).toEqual(sorted([...fileTypes.keys()]));
    const tgCopy = [...fileTypes.entries()].filter(([, type]) => type === 'D+A TX D');
    expect(tgCopy.length).toBeGreaterThanOrEqual(3);
    for (const [name, type] of fileTypes) {
      const dto = prepared.channels.find((c) => c.wireName === name)!;
      expect(dto.mode, name).toBe(
        type === 'D+A TX D' ? 'fixed-digital' : type === 'A+D TX A' ? 'fixed-analog' : dto.mode,
      );
    }
    expect(previewNames(build, library)).toEqual(sorted(prepared.channels.map((c) => c.wireName)));
  });
});

describe('AT-D890UV MM9PDY (DMR and NXDN never share a record)', () => {
  it('preview lists -D and -NX copies; the cable writes them with the NXDN variant', async () => {
    const { library, build, egress } = target(
      'anytone-at-d890uv-mm9pdy',
      'radio-io-at-d890uv-mm9pdy',
    );
    const prepared = await cableChannels(build, egress, library);
    const names = prepared.nxdn!.channels.map((c) => c.wireName);
    expect(names).toEqual(
      expect.arrayContaining(['DmrNx-D', 'DmrNx-NX', 'Hotspot-D', 'Hotspot-NX']),
    );
    expect(sorted(previewNames(build, library))).toEqual(sorted(names));
    // NXDN off on the radio: one DMR record per channel.
    expect(prepared.channels.map((c) => c.wireName)).toContain('DmrNx');
  });
});

describe('Flat and mixed radios with no fan-out', () => {
  it.each([
    ['baofeng-uv5r-mini', 'radio-io-uv5r-mini'],
    ['baofeng-dm32uv-mm9pdy', 'radio-io-dm32uv-mm9pdy'],
  ])('%s: preview and cable list one record per channel', async (radioTargetId, profileId) => {
    const { library, build, egress } = target(radioTargetId, profileId);
    const prepared = await cableChannels(build, egress, library);
    const cable = prepared.channels.map((c) => c.wireName);
    expect(new Set(cable).size).toBe(cable.length);
    expect(cable).not.toContain('FmDmr-F');
    expect(sorted(previewNames(build, library))).toEqual(sorted(cable));
  });

  it('the UV-5R Mini cable says which channels and modes it left out', async () => {
    const { library, build, egress } = target('baofeng-uv5r-mini', 'radio-io-uv5r-mini');
    const prepared = await cableChannels(build, egress, library);
    const text = prepared.warnings.map(formatExportWarning).join('\n');
    expect(text).toMatch(/Skipping .* channel/);
    expect(
      prepared.warnings.every(
        (w) => w.severity !== 'problem' || !/Skipping/.test(formatExportWarning(w)),
      ),
    ).toBe(true);
  });
});

it('reports each MD-9600 RadioFoundry output name once across projection and image', async () => {
  const { build, egress, library } = target(
    'tyt-md9600-radiofoundry',
    'radio-io-md9600-radiofoundry',
  );
  const channel = library.channels[0]!;
  channel.name = 'Very Long Harbour Repeater North';
  const result = await cableChannels(build, egress, library);
  const changes = result.warnings.flatMap((w) =>
    w.kind === 'wire_name' && w.entityId === channel.id && w.remediation === 'shortened' ? [w] : [],
  );
  expect(changes).toHaveLength(2);
  expect(new Set(changes.map((w) => w.outputKey)).size).toBe(2);
  for (const change of changes)
    expect(result.channels.map((c) => c.wireName)).toContain(change.exported);
  expect(result.warnings).toContainEqual(
    expect.objectContaining({
      fact: expect.objectContaining({
        type: 'settings-merge',
        replaces: expect.objectContaining({ 'NXDN unit ID': true }),
      }),
    }),
  );
  expect(
    result.channelSettings?.choices?.filter(
      (c) => c.group === 'expansion' && c.label === channel.name,
    ),
  ).toHaveLength(2);
});
