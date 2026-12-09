import { describe, expect, it } from 'vitest';
import {
  getRadioDescriptor,
  listDescriptorsForProfile,
  listRadioDescriptors,
} from '../../registry.ts';
import { UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK } from './bleLinks.ts';
import { UV5R_MINI_MODEL_ID } from './descriptor.ts';
import { createUv5rMiniProtocol } from './protocol.ts';

describe('UV-5R Mini descriptor / registry', () => {
  it('registers Mini with the stock, MM9PDY and Open Direct radio profiles only', () => {
    const list = listRadioDescriptors();
    expect(list.some((d) => d.modelIds.includes(UV5R_MINI_MODEL_ID))).toBe(true);
    const d = getRadioDescriptor(UV5R_MINI_MODEL_ID);
    expect(d?.writeStrategy).toBe('full-image');
    expect(d?.attributionIds).toEqual(['chirp', 'neonplug']);
    expect(d?.baudRate).toBe(115200);
    expect(d?.baudRateFallback).toBe(38400);
    expect(d?.compatibleProfiles).toEqual([
      { formatId: 'radio-io', profileId: 'radio-io-uv5r-mini' },
      { formatId: 'radio-io', profileId: 'radio-io-uv5r-mini-mm9pdy' },
      { formatId: 'radio-io', profileId: 'radio-io-uv5r-mini-open', prodWriteDisabled: true },
    ]);
    for (const profile of d?.compatibleProfiles ?? []) {
      expect(profile.prodWriteDisabled).toBe(
        profile.profileId === 'radio-io-uv5r-mini-open' ? true : undefined,
      );
    }
    expect(d?.prodWriteDisabled).toBeUndefined();
    expect(listDescriptorsForProfile('radio-io', 'radio-io-uv5r-mini')).toHaveLength(1);
    expect(listDescriptorsForProfile('radio-io', 'radio-io-uv5r-mini-mm9pdy')).toHaveLength(1);
    expect(listDescriptorsForProfile('neonplug', 'neonplug-uv5rmini')).toHaveLength(0);
    expect(listDescriptorsForProfile('chirp', 'chirp-uv5r')).toHaveLength(0);
    expect(listDescriptorsForProfile('opengd77', 'opengd77-1701')).toHaveLength(0);
  });

  it('has the FFE0 then NUS Bluetooth links, and no other descriptor has any', () => {
    expect(getRadioDescriptor(UV5R_MINI_MODEL_ID)?.bleLinks).toEqual([
      UV5R_MINI_FFE0_LINK,
      UV5R_MINI_NUS_LINK,
    ]);
    const others = listRadioDescriptors().filter((d) => !d.modelIds.includes(UV5R_MINI_MODEL_ID));
    expect(others.length).toBeGreaterThan(0);
    expect(others.filter((d) => d.bleLinks !== undefined)).toEqual([]);
  });

  it('is the only registered read into library adapter', () => {
    expect(
      listRadioDescriptors()
        .filter((d) => d.readIntoLibrary)
        .map((d) => d.label),
    ).toEqual(['Baofeng UV-5R Mini', 'QYT KT-WP12']);
    expect(typeof getRadioDescriptor(UV5R_MINI_MODEL_ID)?.readIntoLibrary?.read).toBe('function');
  });

  it('protocolFactory returns a CloneImageRadio with restoreFromBackup', () => {
    const radio = createUv5rMiniProtocol();
    expect(typeof radio.connect).toBe('function');
    expect(typeof radio.download).toBe('function');
    expect(typeof radio.restoreFromBackup).toBe('function');
  });
});
