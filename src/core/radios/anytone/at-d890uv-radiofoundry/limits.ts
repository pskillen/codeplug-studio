/**
 * Anytone AT-D890UV running RadioFoundry firmware: board facts (RadioFoundry boards/d890uv/board.c,
 * boards/d890uv/board.toml, drivers/flash/nand_d890uv.c at d9ce371bc = radio/d890uv-bringup 0f4d83ca2 plus the M17
 * port). Code mirror of docs/reference/radios/anytone/at-d890uv-radiofoundry/limits.md.
 * Firmware-wide counts live in `@core/radios/radiofoundry/limits.ts`. Export boundary only; not library CRUD.
 *
 * `BANDS_HZ` lists the transmit bands only. The build also receives 108-136 MHz AM airband and 76-108 MHz broadcast FM
 * from FM channels in those ranges; Studio does not write those (see the docs).
 */
import {
  RADIOFOUNDRY_LIMITS,
  type RadioFoundryBoardLimits,
} from '@core/radios/radiofoundry/limits.ts';

export const AT_D890UV_RADIOFOUNDRY_BOARD: RadioFoundryBoardLimits = {
  BANDS_HZ: [
    { minHz: 136_000_000, maxHz: 174_000_000 },
    { minHz: 400_000_000, maxHz: 480_000_000 },
  ],
  POWER_LEVELS: 4,
  /** The firmware's level names, lowest first (boards/d890uv/board.c:55-58). The top level is 6 W on UHF. */
  POWER_LABELS: ['200 mW', '2.5 W', '5 W', '7 W VHF / 6 W UHF'],
  /** Area 1 plus area 2 from 0xD8000 to the image end, 27 bytes a record; a test pins it to the layout. */
  ID_DATABASE_MAX: 952_698,
  PHYSICAL_CODEPLUG_BASE: 0,
  /** The 24 MB ID database range ends where the native codeplug starts (nand_d890uv.c:72). */
  IMAGE_END: 0x192_0000,
};

export const AT_D890UV_RADIOFOUNDRY_LIMITS = {
  ...RADIOFOUNDRY_LIMITS,
  POWER_LEVELS: AT_D890UV_RADIOFOUNDRY_BOARD.POWER_LEVELS,
  ID_DATABASE_MAX: AT_D890UV_RADIOFOUNDRY_BOARD.ID_DATABASE_MAX,
} as const;
