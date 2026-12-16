# Open-UV5R-Mini

Open-UV5R-Mini is an open firmware for the UV-5R Mini: a rewrite, not a patch of stock or of the MM9PDY mod. Studio gives it
its own radio target because the firmware is expected to diverge from both. Project: [Open-UV5R-Mini](https://github.com/MegaTheLEGEND/Open-UV5R-Mini).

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
sites. A Write, Restore or Check write from this target runs under its own write profile, `open` (below).

## Write allow-list

A Write or Restore from this target runs under the `open` write profile (`uv5rMiniFirmwareProfile` in
`uv5r-mini/zoneBackup.ts`; interlock in `uv5r-mini/writeInterlock.ts`). Its allow-list is its own literal list,
`UV5R_MINI_OPEN_WRITE_SPANS`, taken from Open's write map (`src/app/program.c` `in_place()` and `write_block()`,
fork `c1be427`), which NAKs (`0x15`) any other `W`:

| Span (end exclusive) | What it is                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `0x0000`-`0x8040`    | Channels, written in place, and the VFO frame at `0x8000` (exactly one 64-byte frame)          |
| `0x9000`-`0x9040`    | Settings (exactly one 64-byte frame)                                                           |
| `0xA000`-`0xA1C0`    | The `0xA000` region; Studio stops at `0xA1BF`, so Open's radio name record at `0xA800` is kept |
| `0xC000`-`0xD000`    | The zone table sector; a `W` at `0xC000` blanks the sector, so the header frame goes first     |

- **Still refused** on this profile as on every other: `0xE000` and above, the log sectors `0xB000`-`0xBFFF` and
  `0xD000`-`0xDFFF`, and the gaps `0x8040`-`0x8FFF` and `0x9040`-`0x9FFF` (rule O1 for the rest of the map).
- **64-byte frames only** (rule O2), by cable and over Bluetooth: Open refuses a 128-byte `W` at `0x8000` and `0x9000`.
- **Byte `0x22` is kept as read**: no Wireless Cps rule applies, over either link.
- **No member-order block.** The zone table is the MM9PDY layout ([mm9pdy-data.md](mm9pdy-data.md)) without the
  MMZO member-order stream, which Open does not read: a zone's members follow its slot order. Scan sets are written.
- **Bluetooth family rule** (L7, checked before anything else). Each Bluetooth link names a firmware family: the stock
  `FFE0` link is the stock family (stock and MM9PDY), the Nordic UART link is Open. A build whose target does not
  match is refused before any byte, with no retry offered:
  - a stock or MM9PDY build on an Open radio's link: _"This radio runs Open-UV5R-Mini firmware: its Bluetooth link
    says so. This build's target is for other firmware, so Studio won't write it over Bluetooth. Write it by cable
    to keep this target, or change the build's target to Baofeng UV-5R Mini (Open-UV5R-Mini) to write over
    Bluetooth. Nothing was written."_
  - an Open build on the stock link: _"This radio's Bluetooth link is the stock firmware's, so it isn't running
    Open-UV5R-Mini. Change the build's target to the radio's firmware (stock or MM9PDY) and write again. Nothing was
    written."_

  The MM9PDY target still writes to an Open radio by cable (with the member-order block, which Open ignores).

## Zones and firmware releases

Zones arrived in Open-UV5R-Mini 1.0.24 (10 Dec 2026); 1.0.25 is the web flasher's default. Radios on 1.0.23 and older
are still about, and a Write from this target must work on them too. On those releases a `W` anywhere in
`0xC000`-`0xCFFF` is refused with a NAK (`0x15`, `write_block` in `program-v1.0.23.c`), and an `R` there answers `FF`,
the same as a blank table on 1.0.24 and newer, so Studio cannot tell the release before it writes.

- **The zone table goes last**, header frame first: after every channel, VFO, settings and `0xA000` frame.
- **No zones, blank table: nothing sent.** When the build has no zones, the Write reads the table header (one `R` at
  `0xC000`, after the pre-write read) and, if every zone-sector frame this session read is all `FF`, sends no zone
  frame at all. A table already on the radio is still cleared.
- **A NAK on the header frame is not a failed write.** Everything before it was acknowledged, and Open keeps the
  sectors it has already taken. The session ends cleanly, the Write is reported as done, and the finished write says:
  _"Your channels and settings were written. This radio's Open-UV5R-Mini firmware is older than 1.0.24 and has no
  zones, so the zones were not written. Update Open to 1.0.24 or newer, then write again to add them."_ Check write
  compares what was acknowledged, so it passes.
- **A NAK anywhere else is still an error**: a channel, settings or later zone frame, or the header frame on any other
  target.

Code: `Uv5rMiniProtocol.extraUploadFrames` (`firstFrameRefusal`) and `download` in `uv5r-mini/protocol.ts`.

## Bluetooth

Open-UV5R-Mini programs over a Nordic UART link with passkey pairing, not the stock `FFE0` service. Open the radio's
BT CHIRP app (Apps menu) and keep it open while Studio works; press 5 in BT CHIRP to pair, and type the KEY the radio
shows when the computer or phone asks. Details: [protocol.md — Open-UV5R-Mini (Nordic UART)](protocol.md#open-uv5r-mini-nordic-uart).

## Read into library

Over Bluetooth the Nordic UART service says the radio runs Open-UV5R-Mini, so a read sets the build's target to this one
without asking. By cable nothing separates Open from stock or MM9PDY, so Studio asks which firmware it is, after the
session has closed ([read-into-library.md](read-into-library.md#the-firmware-question)).

## Settings byte `0x22` (Wireless CPS)

Studio keeps byte `0x22` as it reads it. Open-UV5R-Mini never reads that byte, and Studio has no settings editor for this
target (the Mini settings page belongs to the NeonPlug egress only).
