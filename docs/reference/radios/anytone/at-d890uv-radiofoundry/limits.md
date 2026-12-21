# AT-D890UV (RadioFoundry) — limits

Board facts for the Anytone AT-D890UV running RadioFoundry firmware. Write only: the target has no codeplug file export.

**Code:** `src/core/radios/anytone/at-d890uv-radiofoundry/limits.ts` (`AT_D890UV_RADIOFOUNDRY_BOARD`).
**Upstream:** RadioFoundry `boards/d890uv/board.c` and `drivers/flash/nand_d890uv.c` at `d9ce371bc` (`radio/d890uv-bringup` plus the M17 port).

| Constraint             | Value                       | Notes                                                                                   |
| ---------------------- | --------------------------- | --------------------------------------------------------------------------------------- |
| RF bands (transmit)    | **136–174 and 400–480 MHz** | Receive-only 108–136 (AM airband) and 76–108 (broadcast FM) are not written by Studio   |
| Power levels           | **4**                       | `200 mW`, `2.5 W`, `5 W`, `7 W VHF / 6 W UHF` (`POWER_LABELS`); wire bytes 1, 4, 7, 10  |
| ID database            | **952698**                  | Area 1 plus area 2 up to the image end, 27 bytes a record; a test pins it to the layout |
| Physical codeplug base | **0**                       | Shared with the DM-1701, RT84, MD-9600 and RT90; only VERSION tells them apart          |
| Image end              | **0x1920000**               | The 24 MB ID database range ends where the native codeplug starts                       |

Firmware-wide caps (channels, zones, contacts, names) are the [RadioFoundry limits](../../radiofoundry/limits.md).

Do not bake these into library CRUD.
