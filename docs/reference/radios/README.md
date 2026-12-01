# Radio references

Tier-3 **radio** knowledge: memory limits, name lengths, feature/RF capabilities, power ladders, and (where known) clone memory layout / direct-write protocol notes.

Layout: `docs/reference/radios/<manufacturer>/<model>/`.

Export/import **adapter** wire tables live under [`docs/reference/export-formats/`](../export-formats/). Product behaviour for browser read/write: [radio-read-write hub](../../features/radio-read-write/README.md).

## Index

| Manufacturer / model           | Path                                                                             | Notes                                                                                                                                                                                                |
| ------------------------------ | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baofeng UV-5R Mini             | [baofeng/uv-5r-mini/](baofeng/uv-5r-mini/README.md)                              | Caps, power, PROGRAM+R/W binary memory; CHIRP + NeonPlug                                                                                                                                             |
| Baofeng UV-21Pro V2            | [baofeng/uv-21-pro-v2/](baofeng/uv-21-pro-v2/README.md)                          | Caps, power; CHIRP `chirp-uv21`                                                                                                                                                                      |
| Baofeng DM-32UV                | [baofeng/dm-32uv/](baofeng/dm-32uv/README.md)                                    | Caps, power; V-frame + 4KB binary memory ([#637](https://github.com/pskillen/codeplug-studio/issues/637)); DM32 + NeonPlug (`DP570UV`)                                                               |
| RadioFoundry firmware          | [radiofoundry/limits.md](radiofoundry/limits.md)                                 | Limits every RadioFoundry radio shares; per-board pages link from it; [firmware version](radiofoundry/firmware.md); [satellite keps](radiofoundry/satellite-keps.md) over the debug link             |
| Baofeng DM-32UV (RadioFoundry) | [baofeng/dm-32uv-radiofoundry/limits.md](baofeng/dm-32uv-radiofoundry/limits.md) | Board limits; [capabilities](baofeng/dm-32uv-radiofoundry/capabilities.md); [codeplug file](../export-formats/radiofoundry/README.md); [programming cable](baofeng/dm-32uv-radiofoundry/protocol.md) |
| Baofeng DM-1701 / RT-84        | [baofeng/dm-1701/](baofeng/dm-1701/README.md)                                    | Caps, power P-ladder; OpenGD77                                                                                                                                                                       |
| Baofeng DM-1701 (RadioFoundry) | [baofeng/dm-1701-radiofoundry/limits.md](baofeng/dm-1701-radiofoundry/limits.md) | Board limits; [capabilities](baofeng/dm-1701-radiofoundry/capabilities.md); [programming cable](baofeng/dm-1701-radiofoundry/protocol.md); Write on production (bench-written 2026-11-23)            |
| OpenGD77 / OpenUV380           | [opengd77/](opengd77/README.md)                                                  | Binary memory + serial protocol (CSV ≠ binary)                                                                                                                                                       |
| Retevis RT84 (RadioFoundry)    | [retevis/rt84-radiofoundry/limits.md](retevis/rt84-radiofoundry/limits.md)       | Board limits; [capabilities](retevis/rt84-radiofoundry/capabilities.md); [programming cable](retevis/rt84-radiofoundry/protocol.md); Write hidden on production until bench-written                  |
| Retevis RT95 VOX               | [retevis/rt95/](retevis/rt95/README.md)                                          | Caps, power; PROGRAM→QX binary memory ([#642](https://github.com/pskillen/codeplug-studio/issues/642)); CHIRP `chirp-rt95`                                                                           |
| TYT MD-9600 / RT-90            | [tyt/md-9600/](tyt/md-9600/README.md)                                            | Caps, power P-ladder (+W- not modelled); OpenGD77                                                                                                                                                    |
| TYT MD-9600 (RadioFoundry)     | [tyt/md-9600-radiofoundry/limits.md](tyt/md-9600-radiofoundry/limits.md)         | Board limits; [capabilities](tyt/md-9600-radiofoundry/capabilities.md); [programming cable](tyt/md-9600-radiofoundry/protocol.md); Write hidden until bench-written                                  |
| Retevis RT90 (RadioFoundry)    | [retevis/rt90-radiofoundry/limits.md](retevis/rt90-radiofoundry/limits.md)       | Board limits; [capabilities](retevis/rt90-radiofoundry/capabilities.md); [programming cable](retevis/rt90-radiofoundry/protocol.md); Write hidden on production until bench-written                  |
| Anytone AT-D890UV              | [anytone/at-d890uv/](anytone/at-d890uv/README.md)                                | Caps, power; Anytone DMR PROGRAM→QX + u32 sparse binary ([#647](https://github.com/pskillen/codeplug-studio/issues/647)); Anytone CPS                                                                |
| QYT KT-WP12                    | [qyt/kt-wp12/](qyt/kt-wp12/README.md)                                            | Caps, power, bands; BTech clone protocol (Read); CHIRP `btech.py`                                                                                                                                    |

Studio `profileId` → radio home maps live in per-adapter [`profiles.md`](../export-formats/chirp/profiles.md) under `export-formats/<adapter>/`.

## Related

- [reverse-engineering-vendor-cps.md](reverse-engineering-vendor-cps.md) — lessons learned for statically reverse-engineering an official CPS and diffing it against our docs/code
- [export-formats/](../export-formats/README.md)
