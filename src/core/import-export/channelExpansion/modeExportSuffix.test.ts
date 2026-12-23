import { describe, expect, it } from 'vitest';
import type { ChannelMode } from '@core/models/libraryTypes.ts';
import {
  expansionWireKey,
  MODE_EXPORT_NAME_SUFFIXES,
  modeExportNameSuffix,
  peelModeExportSuffix,
} from './modeExportSuffix.ts';

describe('modeExportNameSuffix', () => {
  it('uses -F for analog modes', () => {
    expect(modeExportNameSuffix('fm')).toBe('-F');
    expect(modeExportNameSuffix('am')).toBe('-F');
  });

  it('uses mode-specific suffixes for digital modes', () => {
    expect(modeExportNameSuffix('dmr')).toBe('-D');
    expect(modeExportNameSuffix('dstar')).toBe('-DS');
    expect(modeExportNameSuffix('ysf')).toBe('-Y');
    expect(modeExportNameSuffix('p25')).toBe('-P25');
    expect(modeExportNameSuffix('nxdn')).toBe('-NX');
    expect(modeExportNameSuffix('dpmr')).toBe('-DP');
    expect(modeExportNameSuffix('m17')).toBe('-M17');
    expect(modeExportNameSuffix('tetra')).toBe('-T');
  });

  it('builds expansion override keys from channel id and suffix', () => {
    expect(expansionWireKey('ch-1', 'ysf')).toBe('ch-1:-Y');
    expect(expansionWireKey('ch-1', 'dstar')).toBe('ch-1:-DS');
  });
});

// Keyed by ChannelMode, so a new mode does not compile until it is listed.
const EVERY_MODE: Record<ChannelMode, true> = {
  fm: true,
  am: true,
  ssb: true,
  dmr: true,
  ysf: true,
  dstar: true,
  p25: true,
  nxdn: true,
  dpmr: true,
  m17: true,
  tetra: true,
  other: true,
  meshtastic: true,
};

describe('peelModeExportSuffix', () => {
  // A suffix missing from the list makes its override key unimportable.
  it('peels the suffix of every channel mode', () => {
    for (const id of Object.keys(EVERY_MODE) as ChannelMode[]) {
      const suffix = modeExportNameSuffix(id);
      expect(MODE_EXPORT_NAME_SUFFIXES).toContain(suffix);
      expect(peelModeExportSuffix(`Hill${suffix}`)).toEqual({ stem: 'Hill', suffix });
    }
  });

  it('peels longest matching mode suffix first', () => {
    expect(peelModeExportSuffix('GB7GL Glasgow-DS')).toEqual({
      stem: 'GB7GL Glasgow',
      suffix: '-DS',
    });
    expect(peelModeExportSuffix('GB7GL Glasgow-D')).toEqual({
      stem: 'GB7GL Glasgow',
      suffix: '-D',
    });
    expect(peelModeExportSuffix('GB7GL Glasgow-F')).toEqual({
      stem: 'GB7GL Glasgow',
      suffix: '-F',
    });
  });

  it('returns empty suffix when none is present', () => {
    expect(peelModeExportSuffix('GB7GL Glasgow')).toEqual({
      stem: 'GB7GL Glasgow',
      suffix: '',
    });
  });
});
