import { describe, expect, it } from 'vitest';
import {
  emptyLibrary,
  newChannel,
  newOwnDigitalId,
  newRadioBuildForProfile,
} from '@core/domain/factories.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import type { Channel } from '@core/models/library.ts';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import { prepareRadioWriteImage } from './radioIoSession.ts';

describe('RadioFoundry YSF cable write session', () => {
  it('tells Connect when the write includes a YSF channel, and not otherwise', async () => {
    const { build, egress } = newRadioBuildForProfile('p1', 'radio-io-dm32uv-radiofoundry');
    const channel: Channel = {
      ...newChannel('p1', 'Fusion'),
      rxFrequency: 433_500_000,
      txFrequency: 433_500_000,
      modeProfiles: [defaultModeProfile('ysf')],
    };
    const library = {
      ...emptyLibrary(),
      channels: [channel],
      ownDigitalIds: [{ ...newOwnDigitalId('p1', 'dmr', 'Home', 2_351_234), isDefault: true }],
    };
    const prepared = await prepareRadioWriteImage(build, egress, library);
    expect(prepared.includesYsf).toBe(true);
    // Review shows it before the write.
    expect(prepared.warnings.map(formatExportWarning)).toContain(
      'No default YSF callsign is set, so the radio keeps the YSF callsign it has. A radio with none refuses to transmit YSF: add your callsign under Digital IDs (YSF).',
    );

    const fmOnly = await prepareRadioWriteImage(build, egress, {
      ...library,
      channels: [{ ...channel, modeProfiles: [defaultModeProfile('fm')] }],
    });
    expect(fmOnly.includesYsf).toBe(false);
  }, 60_000);
});
