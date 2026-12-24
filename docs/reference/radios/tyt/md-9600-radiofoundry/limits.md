# MD-9600 (RadioFoundry) — limits

Board facts for TYT MD-9600 running RadioFoundry. Power names reflect upstream wattmeter readings on V1–V3 boards.

**Code:** `src/core/radios/tyt/md-9600-radiofoundry/limits.ts` (`MD9600_RADIOFOUNDRY_BOARD`).
**Upstream:** RadioFoundry `boards/md9600` at `d138b46b8`.

| Constraint             | Value                       | Notes                                                                                 |
| ---------------------- | --------------------------- | ------------------------------------------------------------------------------------- |
| RF bands               | **136–174 and 400–480 MHz** | `BANDS_HZ`                                                                            |
| Power levels           | **7**                       | `POWER_LABELS`: 1 W, 2.5 W, 5 W, 10 W, 20 W VHF / 15 W UHF, 25 W, 40 W VHF / 35 W UHF |
| ID database            | **520646**                  | Through image end `0xE00000`                                                          |
| Physical codeplug base | **0**                       |                                                                                       |
| Image end              | **0xE00000**                |                                                                                       |

## Firmware older than 2026-12-11

Studio writes the seven-level bytes. A RadioFoundry build from before 2026-12-11 has five levels and reads them as other levels: 2.5 W transmits 1 W, 10 W transmits 5 W, and 20 W VHF / 15 W UHF transmits 25 W. The 40 W VHF / 35 W UHF level selects that build's top level. Studio does not check the build date. Update the firmware before writing. Studio also reads on the seven-level scale, so a codeplug file or radio read from such a build imports with the wrong powers.

Do not bake these into library CRUD.
