import { describe, expect, it } from 'vitest';
import { newFormatBuild } from '@core/domain/factories.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import { getFormatExportDefaults } from './registry.ts';
import { mergeExportOptions } from '@core/import-export/exportSettingsMerge.ts';
import { DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS } from '@core/models/channelBehaviourDefaults.ts';
import { effectiveForbidTransmit } from './channelBehaviourDefaults/resolve.ts';

describe('mergeExportOptions', () => {
  const build: RadioBuild = {
    ...newFormatBuild('proj', 'opengd77-1701'),
    exportSettings: {
      shortenNames: false,
      defaultScanInclusion: 'skip',
    },
  };

  it('merges format defaults with build export settings', () => {
    const options = mergeExportOptions(build, 'opengd77');
    expect(options.shortenNames).toBe(false);
    expect(options.defaultScanInclusion).toBe('skip');
    expect(options.expandModes).toBe(true);
  });

  it('keeps library channel defaults when runtime options carry a stale context', () => {
    const library: Pick<LibrarySlice, 'channelDefaults'> = {
      channelDefaults: { ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS, forbidTransmit: true },
    };
    const stale = mergeExportOptions(build, 'opengd77');
    const merged = mergeExportOptions(build, 'opengd77', stale, library);
    expect(
      effectiveForbidTransmit({ forbidTransmit: 'default' }, merged.channelBehaviourContext),
    ).toBe(true);
  });

  it('getFormatExportDefaults returns chirp skip default', () => {
    expect(getFormatExportDefaults('chirp').defaultScanInclusion).toBe('skip');
  });

  it('getFormatExportDefaults applies radio-tier scan default per NeonPlug profile', () => {
    expect(getFormatExportDefaults('neonplug').defaultScanInclusion).toBe('scan');
    expect(getFormatExportDefaults('neonplug', 'neonplug-dm32uv').defaultScanInclusion).toBe(
      'scan',
    );
    expect(getFormatExportDefaults('neonplug', 'neonplug-uv5rmini').defaultScanInclusion).toBe(
      'skip',
    );
  });

  it('getFormatExportDefaults leaves m×n off for the MM9PDY AT-D890UV profile', () => {
    const defaults = getFormatExportDefaults('radio-io', 'radio-io-at-d890uv-mm9pdy');
    expect(defaults.expandRxGroupLists).toBe(false);
    expect(defaults.exportScratchChannels).toBe(false);
    expect(defaults.exportZoneDerivedScanLists).toBe(false);
    expect(getFormatExportDefaults('radio-io', 'radio-io-at-d890uv').expandRxGroupLists).toBe(true);
  });

  it('getFormatExportDefaults gives Open-UV5R-Mini its own zone-friendly defaults', () => {
    const defaults = getFormatExportDefaults('radio-io', 'radio-io-uv5r-mini-open');
    expect(defaults.exportScratchChannels).toBe(false);
    expect(defaults.exportZoneDerivedScanLists).toBe(false);
    expect(defaults).not.toBe(getFormatExportDefaults('radio-io', 'radio-io-uv5r-mini-mm9pdy'));
  });

  it('getFormatExportDefaults keeps the RT95 MM9PDY profile flat: no m×n, scratch or zone scans', () => {
    const defaults = getFormatExportDefaults('radio-io', 'radio-io-rt95-mm9pdy');
    expect(defaults.defaultScanInclusion).toBe('scan');
    expect(defaults.expandRxGroupLists).toBe(false);
    expect(defaults.exportScratchChannels).toBe(false);
    expect(defaults.exportZoneDerivedScanLists).toBe(false);
  });

  it('getFormatExportDefaults leaves m×n and zone-derived scans off for MM9PDY DM-32UV', () => {
    const defaults = getFormatExportDefaults('radio-io', 'radio-io-dm32uv-mm9pdy');
    expect(defaults.expandRxGroupLists).toBe(false);
    expect(defaults.exportScratchChannels).toBe(false);
    expect(defaults.exportZoneDerivedScanLists).toBe(false);
    expect(getFormatExportDefaults('radio-io', 'radio-io-dm32uv').expandRxGroupLists).toBe(true);
  });

  it('getFormatExportDefaults enables m×n for radio-io-dm32uv profile', () => {
    expect(getFormatExportDefaults('radio-io').expandRxGroupLists).toBe(false);
    expect(getFormatExportDefaults('radio-io', 'radio-io-dm32uv').expandRxGroupLists).toBe(true);
    expect(getFormatExportDefaults('radio-io', 'radio-io-dm32uv').exportScratchChannels).toBe(true);
  });

  it('getFormatExportDefaults matches OpenGD77 CSV for radio-io-opengd77 profiles', () => {
    for (const profileId of ['radio-io-opengd77-1701', 'radio-io-opengd77-md9600'] as const) {
      const defaults = getFormatExportDefaults('radio-io', profileId);
      expect(defaults.defaultScanInclusion).toBe('scan');
      expect(defaults.expandModes).toBe(true);
    }
    expect(getFormatExportDefaults('radio-io').defaultScanInclusion).toBe('skip');
  });

  it('mergeExportOptions applies radio-io-opengd77 scan/expand defaults via profileId', () => {
    const build = { ...newFormatBuild('proj', 'radio-io-opengd77-1701'), exportSettings: {} };
    const options = mergeExportOptions(build, 'radio-io', { profileId: 'radio-io-opengd77-1701' });
    expect(options.defaultScanInclusion).toBe('scan');
    expect(options.expandModes).toBe(true);
  });

  it('mergeExportOptions applies radio-io-dm32uv m×n defaults via profileId', () => {
    const build = { ...newFormatBuild('proj', 'radio-io-dm32uv'), exportSettings: {} };
    const options = mergeExportOptions(build, 'radio-io', { profileId: 'radio-io-dm32uv' });
    expect(options.expandRxGroupLists).toBe(true);
    expect(options.exportScratchChannels).toBe(true);
  });

  it('defaults exportZoneDerivedScanLists on for dm32 and off for anytone', () => {
    const dm32 = { ...newFormatBuild('proj', 'dm32-baofeng-dm32uv'), exportSettings: {} };
    const anytone = { ...newFormatBuild('proj', 'anytone-at-d890uv'), exportSettings: {} };
    expect(mergeExportOptions(dm32, 'dm32').exportZoneDerivedScanLists).toBe(true);
    expect(mergeExportOptions(anytone, 'anytone').exportZoneDerivedScanLists).toBe(false);
  });

  it('carries egress profileId for wire-name limit resolution', () => {
    const chirp = newFormatBuild('proj', 'chirp-uv5r');
    const options = mergeExportOptions(chirp, 'chirp', { profileId: 'chirp-uv5r' });
    expect(options.profileId).toBe('chirp-uv5r');
    expect(options.shortenNames).toBe(true);
  });

  it('passes AT-D890UV scan-list timing from build exportSettings', () => {
    const build = {
      ...newFormatBuild('proj', 'anytone-at-d890uv'),
      exportSettings: {
        scanListLookBackASeconds: 2.5,
        scanListLookBackBSeconds: 4,
        scanListDropoutDelaySeconds: 1.5,
        scanListDwellTimeSeconds: 3.1,
      },
    };
    const options = mergeExportOptions(build, 'anytone');
    expect(options.scanListLookBackASeconds).toBe(2.5);
    expect(options.scanListLookBackBSeconds).toBe(4);
    expect(options.scanListDropoutDelaySeconds).toBe(1.5);
    expect(options.scanListDwellTimeSeconds).toBe(3.1);
  });
});
