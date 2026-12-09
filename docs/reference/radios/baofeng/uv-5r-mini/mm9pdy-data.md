# UV-5R Mini MM9PDY zones and scan sets

The stock UV-5R Mini has no zones. The MM9PDY modded firmware shows up to 24 zones from a table in the radio's
external SPI flash, which the stock firmware, the official CPS and CHIRP never touch. Studio's MM9PDY target writes it
over the clone protocol; the radio only reads it.

**The firmware project owns the byte layout.** This page says what Studio does with it and does not copy it. The
format is the firmware project's MMZ1 v1 contract. A change to the layout is a new version (new magic), never an edit
of v1.

## Where

External SPI `0xC000`-`0xCFFF`, one 4 KiB sector. One-line map: header `0xC000` (one 64-byte frame), zone name
records `0xC200 + 16 i`, member bitmaps `0xC400 + 128 i` (channel 1 is slot 0, one bit per slot, 999 slots). The scan-set stream occupies `0xC040–0xC1FF` and `0xC380–0xC3FF`; unused bytes remain erased (`FF`). The stock clone image does not reach this range.

## What Studio does

| Rule        | Studio                                                                                                                                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Write order | Header frame first (a write to a 4 KiB-aligned address erases the sector), then name frames, then each zone's two bitmap frames, then the scan-set and zone-order stream frames. An interrupted write never yields wrong zones |
| Integrity   | The table CRC-16/XMODEM covers the header, names and bitmaps; a bad table shows no zones. The scan-set block has its own CRC and carries the table generation; if the block fails, zones still load without sets               |
| Generation  | Derived from the CRC, so an identical rewrite keeps the radio's saved state                                                                                                                                                    |
| Empty table | Zero zones is valid and retires an older table                                                                                                                                                                                 |
| Write rules | The `mm9pdy` profile of the Mini write interlock adds `0xC000`-`0xCFFF`: 64-byte frames by cable, 128-byte frames over Bluetooth. Stock is unchanged. `0xB000`-`0xBFFF` and `0xD000` upward are refused on every profile       |

## The MM9PDY target

The [Open-UV5R-Mini target](open-uv5r-mini.md#write-allow-list) writes the same table without the zone-order (MMZO)
stream.

Radio target `baofeng-uv5r-mini-mm9pdy`, Web Serial profile `radio-io-uv5r-mini-mm9pdy`, on the stock Mini driver.
Write (and Restore) is available on every site, production included. The radio needs the MM9PDY firmware for the
zones to show: a stock radio ignores the zone table and behaves as stock.

- **Write order.** Studio encodes the table before the first frame, so a bad input fails before the radio sees
  anything. Then the stock clone blocks exactly as the stock target writes them, then the table frames in the codec's
  order: the header at `0xC000` first (that write erases the sector), the name frames, then each zone's two bitmap
  frames, then the scan-set and zone-order stream frames (`0xC040`–`0xC1FF`, then `0xC380`–`0xC3FF`). The progress window shows the table as its own **Zone table** stage.
  Over Bluetooth the radio takes only 128-byte frames, so Studio regroups the same frames into the aligned 128-byte
  frames that hold them, with bytes from the final sector image, each kept at its first use: the header frame
  (`0xC000`-`0xC07F`, which also carries the start of the stream) still goes first, and the table is at most 32
  frames. The cable keeps the 64-byte frames above.
- **Checks before any write.** The model reply check refuses a radio that does not answer as a Mini, and the write
  interlock checks the whole plan (stock blocks and table frames) before the handshake. On this target the interlock
  adds `0xC000`-`0xCFC0` to the stock spans and nothing else; a Restore on it is held to the same spans.
- **Verify.** After a Write, verify reads `0xC000`-`0xCFFF` back (64 frames) along with the clone and compares every
  frame written. A difference shows as a **Zone table** mismatch.
- **Stock targets never touch the range.** The stock Mini target writes no frame at or above `0xC000`, and its
  interlock refuses one. Firmware detection for Read into library reads only the header frame at `0xC000` and the report at `0xEFC0` on any Mini, and never writes.
- **Scan sets.** Studio writes an MMZS v1 block with every table, including an empty table. Each zone's set is independent of the All channels scan flag. Firmware 1.1.0 and later reads it; 1.0.0 keeps the zones and ignores the sets: it scans a zone’s live SCAN ADD members, or all live members when none has SCAN ADD. The Write session reads the clone but not the separate radio report, so it cannot identify the installed build. Firmware detection for Read into library can: [read-into-library.md](read-into-library.md). When an effective scan set skips a member, Studio shows an informational note about older firmware. A capacity fallback scans all members and does not trigger the note. Studio always writes the sets.
- **Zone order.** Studio writes each zone’s member order in MMZO after MMZS. Older firmware ignores it and shows channel-number order. Scan sets take room first; zones whose order does not fit fall back to channel-number order and are named in a warning, while later zones are still tried.
- **Capacity.** A zone with all members included uses no member bits. Other zones are tried in order against 4,432 bits; one that does not fit scans all members, and Studio names it in the room warning. Later zones are still tried. A written set with fewer than two members gets a scan warning.
- **An empty table is still written.** A build with no zones writes the header with zero zones, which retires an older
  table on the radio.
- **Backup and Restore.** On this target, Backup adds the table as a fourth region (`zones`) and Restore writes it
  back header first, after the clone. Restore is disabled on the production site like Write. A stock target leaves
  the table out of Restore and refuses a request that names it. Details: [backup-restore.md](backup-restore.md).

Channels are numbered in zone order: the first zone's channels first, then the next zone's new channels, then any
channel in no zone. A pinned channel keeps its number. Zones point at channel numbers.

## What the operator should know

- **Zones match by channel number.** A CPS or CHIRP edit after a Studio Write can move channels, and a zone then points
  at whatever now sits at its old numbers. Write again from the MM9PDY target after such an edit.
- **A radio factory reset keeps the zones.**
- **Choosing a zone.** On the radio, Menu › Zones A / Zones B.

## Where the code is

`src/integrations/radio-io/radios/uv5r-mini/modData/`: `layout.ts` (constants), `encode.ts`
(`encodeUv5rMiniZoneTable`), `decode.ts` (`decodeUv5rMiniZoneTable`, mirrors the radio's table reader rules), `scanSets.ts` (MMZS encoder and fill), `scanSetsDecode.ts` and `orderDecode.ts` (MMZS and MMZO readers), and `zoneRead.ts` (combined zone projection). `Uv5rMiniProtocol.readZoneTable` reads the sector and `readZones` decodes it. The allow-list
is `uv5r-mini/writeInterlock.ts`. The write path is `uv5r-mini/protocol.ts` (`Uv5rMiniProtocol.setZoneIntent`, seeded
by the descriptor from the Write projection), the plan `uv5r-mini/plannedStages.ts`, verify the family's
`writeVerifyHooks.ts` with the table as an extra span. The projection is
`src/app/services/radioIoUv5rMiniMm9pdyProjection.ts`. Vectors are in `uv5r-mini/__fixtures__/mmz1Vectors.ts` and `mmzs-v1.json`. Limits are in
[limits.md](limits.md).
