import { describe, expect, it } from 'vitest';
import { getRadioRfCapabilities } from './rfCapabilities.ts';

describe('getRadioRfCapabilities', () => {
  it('KT-WP12 is FM only, 136–174 and 400–480 MHz', () => {
    expect(getRadioRfCapabilities('qyt-kt-wp12')).toEqual({
      radioTargetId: 'qyt-kt-wp12',
      supportedModes: ['fm'],
      frequencyRanges: [
        { minMhz: 136, maxMhz: 174, modes: ['fm'] },
        { minMhz: 400, maxMhz: 480, modes: ['fm'] },
      ],
    });
  });

  it('gives Open-UV5R-Mini its own copy of the stock Mini ranges', () => {
    const open = getRadioRfCapabilities('baofeng-uv5r-mini-open');
    const stock = getRadioRfCapabilities('baofeng-uv5r-mini');
    expect(open?.radioTargetId).toBe('baofeng-uv5r-mini-open');
    expect(open?.supportedModes).toEqual(['fm', 'am']);
    expect(open?.frequencyRanges).toEqual(stock?.frequencyRanges);
    expect(open?.frequencyRanges).not.toBe(stock?.frequencyRanges);
  });

  it('keeps the DM-32UV RadioFoundry RF row', () => {
    expect(getRadioRfCapabilities('baofeng-dm32uv-radiofoundry')).toEqual({
      radioTargetId: 'baofeng-dm32uv-radiofoundry',
      supportedModes: ['fm', 'dmr', 'm17', 'nxdn', 'p25'],
      frequencyRanges: [
        { minMhz: 136, maxMhz: 174, modes: ['fm', 'dmr', 'm17', 'nxdn', 'p25'] },
        { minMhz: 400, maxMhz: 480, modes: ['fm', 'dmr', 'm17', 'nxdn', 'p25'] },
      ],
    });
  });
});
