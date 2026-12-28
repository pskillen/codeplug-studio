import { describe, expect, it } from 'vitest';
import { KT_WP12_DESCRIPTOR } from '@integrations/radio-io/radios/kt-wp12/descriptor.ts';
import { UV5R_MINI_DESCRIPTOR } from '@integrations/radio-io/radios/uv5r-mini/descriptor.ts';
import { otherFirmwareOffered } from './otherFirmwareOffered.ts';

describe('otherFirmwareOffered', () => {
  it('names the MM9PDY firmware for the stock KT-WP12 where that type is offered', () => {
    expect(otherFirmwareOffered(KT_WP12_DESCRIPTOR, () => true)).toEqual(['MM9PDY']);
  });

  it('names nothing on production, where it is hidden', () => {
    expect(otherFirmwareOffered(KT_WP12_DESCRIPTOR, (fw) => !fw.prodHidden)).toEqual([]);
  });

  it('names nothing for a radio with one firmware', () => {
    expect(otherFirmwareOffered(UV5R_MINI_DESCRIPTOR, () => true)).toEqual([]);
  });
});
