# QYT KT-WP12 limits

Code mirror: `src/core/radios/qyt/kt-wp12/limits.ts` (`KT_WP12_LIMITS`, `KT_WP12_DEFAULT_BANDS_MHZ`). Change both together.

| Limit               | Value       | Source                                                          |
| ------------------- | ----------- | --------------------------------------------------------------- |
| Channels            | 199         | CHIRP `KTWP12` memory bounds (btech.py l. 6237), memories 1-199 |
| Channel name length | 7           | CHIRP `BTechColorWP` (l. 6207)                                  |
| High power          | 25 W        | CHIRP power levels                                              |
| Low power           | 5 W         | CHIRP power levels                                              |
| VHF band (default)  | 136-174 MHz | see below                                                       |
| UHF band (default)  | 400-480 MHz | see below                                                       |

Record 0 (CHIRP memory 0) is outside Studio's slots: Write keeps its bytes and its name exactly as the pre-write read found them, and Read into library does not import it. Studio slot N is record N is CHIRP memory N.

**RX-only.** TX frequency `FF FF FF FF` is written for an RX-only channel, but the stock firmware does not appear to
honour it: the radio still transmits (bench, 2026-12-02). Accepted limitation, see [capabilities.md](capabilities.md).

## Default bands

Studio assumes 136-174 and 400-480 MHz until it has read the radio's own band block from the image (offset `0x3D80`,
see [protocol.md](protocol.md)). CHIRP's class fallback of 130-180 / 400-521 (`BTechMobileCommon` l. 614-616) is
always replaced by `set_options` (l. 6214) from the radio's own values, so it is not the radio's real range.
