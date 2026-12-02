import { describe, expect, it } from 'vitest';
import { getRadioDescriptor, listDescriptorsForProfile } from '../../registry.ts';
import { KT_WP12_MODEL_IDS } from '../btech-family/layout.ts';
import { KT_WP12_DESCRIPTOR } from './descriptor.ts';

describe('KT-WP12 descriptor / registry', () => {
  it.each(KT_WP12_MODEL_IDS)('is found by model id %s', (id) => {
    expect(getRadioDescriptor(id)).toBe(KT_WP12_DESCRIPTOR);
  });

  it('shows Write on production, restores, and lists one radio-io profile', () => {
    expect(KT_WP12_DESCRIPTOR.prodWriteDisabled).toBeUndefined();
    expect(typeof KT_WP12_DESCRIPTOR.protocolFactory().restoreFromBackup).toBe('function');
    expect(KT_WP12_DESCRIPTOR.capabilities.maxChannels).toBe(199);
    expect(KT_WP12_DESCRIPTOR.writeStrategy).toBe('full-image');
    expect(listDescriptorsForProfile('radio-io', 'radio-io-kt-wp12')).toEqual([KT_WP12_DESCRIPTOR]);
  });
});
