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

  it('KT-WP12 MM9PDY is FM only, 134–174 and 400–500 MHz', () => {
    expect(getRadioRfCapabilities('qyt-kt-wp12-mm9pdy')).toEqual({
      radioTargetId: 'qyt-kt-wp12-mm9pdy',
      supportedModes: ['fm'],
      frequencyRanges: [
        { minMhz: 134, maxMhz: 174, modes: ['fm'] },
        { minMhz: 400, maxMhz: 500, modes: ['fm'] },
      ],
    });
  });

  it('keeps the DM-32UV RadioFoundry RF row', () => {
    expect(getRadioRfCapabilities('baofeng-dm32uv-radiofoundry')).toEqual({
      radioTargetId: 'baofeng-dm32uv-radiofoundry',
      supportedModes: ['fm', 'dmr', 'm17', 'nxdn', 'p25', 'dpmr', 'ysf'],
      frequencyRanges: [
        { minMhz: 136, maxMhz: 174, modes: ['fm', 'dmr', 'm17', 'nxdn', 'p25', 'dpmr', 'ysf'] },
        { minMhz: 400, maxMhz: 480, modes: ['fm', 'dmr', 'm17', 'nxdn', 'p25', 'dpmr', 'ysf'] },
      ],
    });
  });
});
