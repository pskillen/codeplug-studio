# Open-UV5R-Mini

Open-UV5R-Mini is an open firmware for the UV-5R Mini: a rewrite, not a patch of stock or of the MM9PDY mod. Studio gives it
its own radio target because the firmware is expected to diverge from both. Project: [Open-UV5R-Mini](https://github.com/search?q=Open-UV5R-Mini&type=repositories).

| Item               | Value                                                              |
| ------------------ | ------------------------------------------------------------------ |
| Radio target       | `baofeng-uv5r-mini-open`                                           |
| Firmware variant   | `open-uv5r-mini` (label `Open-UV5R-Mini`, kind open)               |
| Web Serial profile | `radio-io-uv5r-mini-open` (the only egress: no NeonPlug, no CHIRP) |
| Driver and codec   | The stock Mini driver and channel codec                            |

## Traits

The target has zone grouping, zone as scan list, a per-channel scan flag and zone scan sets, the same as the
[MM9PDY target](mm9pdy-data.md), but declared separately in code:

- Zones live in the MMZ1 table at external flash `0xC000`-`0xCFFF`, up to 24 zones with 12-character names.
- Channels are numbered in zone order, so a zone's members sit at consecutive channel numbers.
- Each zone has its own scan set, apart from the per-channel scan flag.
- The RF ranges are Open's own table (equal to the stock Mini's today) and may move with the firmware.

## Write availability

Write on `radio-io-uv5r-mini-open` is hidden on the production site until the target has been tested on a radio (nobody has
programmed Open-UV5R-Mini with Studio yet). It is available with developer mode on, and on the `next`, `dev` and `staging`
sites. Until the Open write profile lands, a Write to this target runs as the MM9PDY one.

## Settings byte `0x22` (Wireless CPS)

Studio keeps byte `0x22` as it reads it. Open-UV5R-Mini never reads that byte, and Studio has no settings editor for this
target (the Mini settings page belongs to the NeonPlug egress only).
