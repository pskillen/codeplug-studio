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
- **No zones, no table on the radio: nothing sent.** When the build has no zones, the Write reads the table header
  (one `R` at `0xC000`, after the pre-write read). Open and MM9PDY decide whether a table exists from the header alone,
  so if it is not a valid MMZ1 header (blank, or any other bytes such as stock's leftovers) no zone frame is sent and
  nothing in `0xC000`-`0xCFFF` changes. A valid MMZ1 header still gets the empty table, which clears the old zones.
- **A NAK on the header frame is told apart from a failed save.** On 1.0.24 and newer the header frame first saves
  the sector buffer before it (the `0xA000` sector); if that flash erase or program fails, the radio NAKs the frame and
  then every later `W` (`s_failed` latches). A read-back cannot tell: the radio answers that sector from its buffer,
  as sent. So after the NAK Studio sends the last acknowledged clone frame again, byte for byte (no change on the
  radio):
  - **taken**: the radio only refused the zones (1.0.23 and older). Everything before was acknowledged and Open
    keeps it; the session ends cleanly, the Write is reported as done, and the finished write says: _"Your channels
    and settings were written. This radio's Open-UV5R-Mini firmware is older than 1.0.24 and has no zones, so the
    zones were not written. Update Open to 1.0.24 or newer, then write again to add them."_ Check write compares what
    was acknowledged, so it passes.
  - **refused or no answer**: the radio may have failed to save part of the write; the Write fails as a partial
    write (write again, or restore the backup).
- **A NAK anywhere else is still an error**: a channel, settings or later zone frame, or the header frame on any other
  target.

Code: `Uv5rMiniProtocol.extraUploadFrames` (`firstFrameRefusal`) and `download` in `uv5r-mini/protocol.ts`.

## Records checked against Open

Studio's channel record and MMZ1 encoder were checked field by field against Open's own reader and web CPS
(`src/store/channels.h`, `src/store/zones.h`, `web/lib/cps.js`, release ae447df). Nothing Studio writes differs:

| Field               | Open                                                                      | Studio                                                                                       |
| ------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| RX / TX, bytes 0-7  | LE BCD, 10 Hz; TX `FF` × 4 receive only; TX 0 = simplex                   | Same                                                                                         |
| Tones, bytes 8-11   | u16: 0 / `FFFF` none, 1-105 DCS N, 106-210 DCS I, 600-3000 CTCSS 0.1 Hz   | Same (same 105 codes, same order)                                                            |
| Bytes 12-15         | signal, PTT ID & 3, power & 3 (non-zero low), `0x40` narrow, `0x04` scan  | Same; a new record writes signal 1, PTT ID off                                               |
| Extras, bytes 16-19 | Open's own, valid only when byte 19 = `0x5A ^ (b16 + b17 + b18)`          | Kept as read on an unchanged channel; 0 (none) on a new or edited one                        |
| Name, bytes 20-31   | Printable ASCII, ends at `00` or `FF`                                     | ASCII wire names, zero padded                                                                |
| Empty slot          | Byte 0 `FF`                                                               | `FF` × 32                                                                                    |
| MMZ1 header         | `MMZ1`, 1, count ≤ 24, flags 0 0, u16 999                                 | Same                                                                                         |
| MMZ1 CRC            | CRC-16/XMODEM over header 0-61, then the counted names, then the bitmaps  | Same                                                                                         |
| Zone names          | 12 printable ASCII, zero padded, in 16-byte records with a u16 count      | Same; the Write projection folds and shortens names first, and the encoder refuses any other |
| Bitmaps             | 128 bytes, bit n & 7 of byte n >> 3; bits from 999 and bytes 125-127 zero | Same                                                                                         |

Open does not read the MMZS scan-set block Studio also writes; it sits outside what Open checks. Reading back, Studio is
more lenient than Open on a few bytes no Studio write produces (a CTCSS word over 3000, a TX that is not BCD).

## Journey test

`src/app/services/radioIoUv5rMiniOpenJourney.test.ts` runs the owner's journey on fakes: a radio as Open's web flasher
leaves it (stock codeplug in SPI, blank zone sector, Open 1.0.25) gets a library build with channels and two zones
written over the Nordic UART link. It checks every `W` stays in the write map, nothing outside it changes (Open's TX
lock block at `0x9040` included), and the result passes Studio's channel and MMZ1 decoders and the table CRC. Set
`UV5R_OPEN_JOURNEY_DUMP=<file>` to save the radio image for a check with Open's own CPS decoders (kept outside the
repo: Open's licence carries the Commons Clause).

## Bluetooth

Open-UV5R-Mini programs over a Nordic UART link with passkey pairing, not the stock `FFE0` service. On the radio,
switch MENU › BLUETOOTH › BLUETOOTH ON and stay on the main screen, or open BT CPS in that menu (earlier releases call it BT
CHIRP). The first time on a computer or phone, type the six digits the radio shows: `CODE` on the main screen
for two minutes after Bluetooth is switched on, or `KEY` for 60 seconds after pressing 5 in BT CPS. Details: [protocol.md — Open-UV5R-Mini (Nordic UART)](protocol.md#open-uv5r-mini-nordic-uart).

## Read into library

Over Bluetooth the Nordic UART service says the radio runs Open-UV5R-Mini, so a read sets the build's target to this one
without asking. By cable nothing separates Open from stock or MM9PDY, so Studio asks which firmware it is, after the
session has closed ([read-into-library.md](read-into-library.md#the-firmware-question)).

## Settings byte `0x22` (Wireless CPS)

Studio keeps byte `0x22` as it reads it. Open-UV5R-Mini never reads that byte, and Studio has no settings editor for this
target (the Mini settings page belongs to the NeonPlug egress only).
