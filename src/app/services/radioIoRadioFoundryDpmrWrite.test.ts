import { describe, expect, it } from 'vitest';
import {
  emptyLibrary,
  newChannel,
  newOwnDigitalId,
  newRadioBuildForProfile,
} from '@core/domain/factories.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import type { Channel } from '@core/models/library.ts';
import { prepareRadioWriteImage } from './radioIoSession.ts';

describe('RadioFoundry dPMR cable write session', () => {
  it('tells Connect when the write includes a dPMR channel, and not otherwise', async () => {
    const { build, egress } = newRadioBuildForProfile('p1', 'radio-io-dm32uv-radiofoundry');
    const channel: Channel = {
      ...newChannel('p1', 'PMR'),
      rxFrequency: 446_103_125,
      txFrequency: 446_103_125,
      modeProfiles: [defaultModeProfile('dpmr')],
    };
    const library = {
      ...emptyLibrary(),
      channels: [channel],
      ownDigitalIds: [{ ...newOwnDigitalId('p1', 'dmr', 'Home', 2_351_234), isDefault: true }],
    };
    const prepared = await prepareRadioWriteImage(build, egress, library);
    expect(prepared.includesDpmr).toBe(true);

    const fmOnly = await prepareRadioWriteImage(build, egress, {
      ...library,
      channels: [{ ...channel, modeProfiles: [defaultModeProfile('fm')] }],
    });
    expect(fmOnly.includesDpmr).toBe(false);
  }, 60_000);
});
