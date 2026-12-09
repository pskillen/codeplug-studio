import { describe, expect, it } from 'vitest';
import { formatProfileWireHint, getFormatProfiles } from '@core/import-export/formatProfiles.ts';

describe('formatProfiles', () => {
  it('lists OpenGD77 profiles for UI', () => {
    const profiles = getFormatProfiles('opengd77');
    expect(profiles.map((p) => p.profileId).sort()).toEqual(['opengd77-1701', 'opengd77-md9600']);
    expect(profiles[0]?.nameLimit).toBe(16);
  });

  it('lists CHIRP profiles for UI', () => {
    const profiles = getFormatProfiles('chirp');
    expect(profiles.map((p) => p.profileId).sort()).toEqual([
      'chirp-kt-wp12',
      'chirp-rt95',
      'chirp-uv21',
      'chirp-uv5r',
    ]);
    expect(profiles.find((p) => p.profileId === 'chirp-uv5r')?.nameLimit).toBe(12);
    expect(profiles.find((p) => p.profileId === 'chirp-uv5r')?.maxChannels).toBe(999);
    expect(profiles.find((p) => p.profileId === 'chirp-uv21')?.nameLimit).toBe(12);
    expect(profiles.find((p) => p.profileId === 'chirp-uv21')?.maxChannels).toBe(1000);
    expect(profiles.find((p) => p.profileId === 'chirp-rt95')?.nameLimit).toBe(6);
    expect(profiles.find((p) => p.profileId === 'chirp-rt95')?.maxChannels).toBe(200);
  });

  it('lists NeonPlug profiles for UI', () => {
    const profiles = getFormatProfiles('neonplug');
    expect(profiles.map((p) => p.profileId).sort()).toEqual([
      'neonplug-dm32uv',
      'neonplug-uv5rmini',
    ]);
    expect(profiles.find((p) => p.profileId === 'neonplug-dm32uv')?.nameLimit).toBe(16);
    expect(profiles.find((p) => p.profileId === 'neonplug-dm32uv')?.maxChannels).toBe(4000);
    expect(profiles.find((p) => p.profileId === 'neonplug-uv5rmini')?.nameLimit).toBe(12);
    expect(profiles.find((p) => p.profileId === 'neonplug-uv5rmini')?.maxChannels).toBe(999);
  });

  it('lists Direct radio profiles for UI', () => {
    const profiles = getFormatProfiles('radio-io');
    expect(profiles.map((p) => p.profileId)).toEqual([
      'radio-io-uv5r-mini',
      'radio-io-uv5r-mini-mm9pdy',
      'radio-io-uv5r-mini-open',
      'radio-io-uv21',
      'radio-io-rt95',
      'radio-io-rt95-mm9pdy',
      'radio-io-kt-wp12',
      'radio-io-dm32uv',
      'radio-io-dm32uv-mm9pdy',
      'radio-io-at-d890uv',
      'radio-io-at-d890uv-mm9pdy',
      'radio-io-opengd77-1701',
      'radio-io-opengd77-md9600',
      'radio-io-dm32uv-radiofoundry',
      'radio-io-dm1701-radiofoundry',
      'radio-io-rt84-radiofoundry',
      'radio-io-md9600-radiofoundry',
      'radio-io-rt90-radiofoundry',
    ]);
    expect(profiles.find((p) => p.profileId === 'radio-io-uv21')?.nameLimit).toBe(12);
    expect(profiles.find((p) => p.profileId === 'radio-io-uv21')?.maxChannels).toBe(1000);
    expect(profiles.find((p) => p.profileId === 'radio-io-rt95')?.nameLimit).toBe(6);
    expect(profiles.find((p) => p.profileId === 'radio-io-rt95')?.maxChannels).toBe(200);
    expect(profiles[0]?.nameLimit).toBe(12);
    expect(profiles[0]?.maxChannels).toBe(999);
    expect(profiles[1]?.nameLimit).toBe(12);
    expect(profiles[1]?.maxChannels).toBe(999);
    expect(profiles[2]?.nameLimit).toBe(12);
    expect(profiles[2]?.maxChannels).toBe(999);
    expect(profiles[3]?.nameLimit).toBe(12);
    expect(profiles[3]?.maxChannels).toBe(1000);
    expect(profiles[7]?.nameLimit).toBe(16);
    expect(profiles[7]?.maxChannels).toBe(4000);
  });

  it('returns wire hint for OpenGD77 and CHIRP profiles', () => {
    expect(formatProfileWireHint('opengd77', 'opengd77-1701')).toMatch(/16-char/);
    expect(formatProfileWireHint('chirp', 'chirp-uv5r')).toMatch(/12-char/);
    expect(formatProfileWireHint('chirp', 'chirp-uv5r')).toMatch(/999/);
    expect(formatProfileWireHint('chirp', 'chirp-uv21')).toMatch(/12-char/);
    expect(formatProfileWireHint('chirp', 'chirp-uv21')).toMatch(/1000/);
    expect(formatProfileWireHint('chirp', 'chirp-rt95')).toMatch(/6-char/);
    expect(formatProfileWireHint('chirp', 'chirp-rt95')).toMatch(/200/);
  });

  it('returns wire hint for NeonPlug profiles', () => {
    expect(formatProfileWireHint('neonplug', 'neonplug-dm32uv')).toMatch(/16-char/);
    expect(formatProfileWireHint('neonplug', 'neonplug-dm32uv')).toMatch(/4000/);
    expect(formatProfileWireHint('neonplug', 'neonplug-uv5rmini')).toMatch(/12-char/);
    expect(formatProfileWireHint('neonplug', 'neonplug-uv5rmini')).toMatch(/999/);
  });

  it('returns wire hint for Direct radio profiles', () => {
    expect(formatProfileWireHint('radio-io', 'radio-io-uv5r-mini')).toMatch(/12-char/);
    expect(formatProfileWireHint('radio-io', 'radio-io-uv5r-mini')).toMatch(/999/);
    expect(formatProfileWireHint('radio-io', 'radio-io-uv5r-mini')).toMatch(/Web Serial/);
    expect(formatProfileWireHint('radio-io', 'radio-io-uv21')).toMatch(/12-char/);
    expect(formatProfileWireHint('radio-io', 'radio-io-uv21')).toMatch(/1000/);
    expect(formatProfileWireHint('radio-io', 'radio-io-uv21')).toMatch(/Web Serial/);
    expect(formatProfileWireHint('radio-io', 'radio-io-rt95')).toMatch(/6-char/);
    expect(formatProfileWireHint('radio-io', 'radio-io-rt95')).toMatch(/200/);
    expect(formatProfileWireHint('radio-io', 'radio-io-rt95')).toMatch(/Web Serial/);
  });
});
