import { describe, expect, it } from 'vitest';
import { getRadioRfCapabilities } from '@core/radio-targets/rfCapabilities.ts';
import { dmrIdDatabaseLayoutRecords } from '@integrations/radio-io/radios/radiofoundry/idDatabase.ts';
import { AT_D890UV_RADIOFOUNDRY_BOARD } from './limits.ts';

describe('AT_D890UV_RADIOFOUNDRY_BOARD', () => {
  it('holds the board facts', () => {
    expect(AT_D890UV_RADIOFOUNDRY_BOARD.BANDS_HZ).toEqual([
      { minHz: 136_000_000, maxHz: 174_000_000 },
      { minHz: 400_000_000, maxHz: 480_000_000 },
    ]);
    expect(AT_D890UV_RADIOFOUNDRY_BOARD.POWER_LEVELS).toBe(4);
    expect(AT_D890UV_RADIOFOUNDRY_BOARD.POWER_LABELS).toEqual([
      '200 mW',
      '2.5 W',
      '5 W',
      '7 W VHF / 6 W UHF',
    ]);
    expect(AT_D890UV_RADIOFOUNDRY_BOARD.ID_DATABASE_MAX).toBe(952_698);
    expect(AT_D890UV_RADIOFOUNDRY_BOARD.PHYSICAL_CODEPLUG_BASE).toBe(0);
    expect(AT_D890UV_RADIOFOUNDRY_BOARD.IMAGE_END).toBe(0x192_0000);
  });

  it('pins the ID database cap to the layout', () => {
    expect(dmrIdDatabaseLayoutRecords(AT_D890UV_RADIOFOUNDRY_BOARD.IMAGE_END)).toBe(
      AT_D890UV_RADIOFOUNDRY_BOARD.ID_DATABASE_MAX,
    );
  });

  it('gives the RF row the board bands', () => {
    const caps = getRadioRfCapabilities('anytone-at-d890uv-radiofoundry');
    expect(caps?.supportedModes).toEqual(['fm', 'dmr', 'm17', 'nxdn', 'p25']);
    expect(caps?.frequencyRanges).toEqual([
      { minMhz: 136, maxMhz: 174, modes: ['fm', 'dmr', 'm17', 'nxdn', 'p25'] },
      { minMhz: 400, maxMhz: 480, modes: ['fm', 'dmr', 'm17', 'nxdn', 'p25'] },
    ]);
  });
});
