import { describe, expect, it } from 'vitest';
import { emptyLibrary, newChannel, newRadioBuildForProfile } from '@core/domain/factories.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import { channelWireResolutionRows } from './wirePreviewResolution.ts';

describe('channel setting sources in Resolution', () => {
  it('keeps the winning layer for matching values and labels unused settings on a different output', () => {
    const { build } = newRadioBuildForProfile('p', 'opengd77-1701');
    const channel = {
      ...newChannel('p', 'Hill'),
      modeProfiles: [{ ...defaultModeProfile('fm'), analogSquelchMode: 'tone' as const }],
    };
    const rows = (format: string) =>
      channelWireResolutionRows(
        channel,
        { effectiveWireName: 'Hill', hasWireNameOverride: false },
        {
          ...build,
          defaultEgressFormatId: format,
          defaultEgressProfileId: format === 'dm32' ? 'dm32' : 'radio-io-dm32uv',
          exportSettings: { ...build.exportSettings, defaultForbidTransmit: 'allow' },
        },
        emptyLibrary(),
      );
    expect(rows('dm32')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'transmit', value: 'Allow TX', layer: 'Build default' }),
        expect.objectContaining({ key: 'squelch', value: 'Tone', layer: 'Mode override' }),
      ]),
    );
    expect(rows('radio-io').find((r) => r.key === 'squelch')?.layer).toBe(
      'Mode override · Not carried by this output',
    );
  });
});
