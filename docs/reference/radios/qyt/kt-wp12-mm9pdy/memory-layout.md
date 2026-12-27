# QYT KT-WP12 (MM9PDY firmware) memory format

Format version 1.0, 16 KB. Code mirror: `layout.ts`, `records.ts`, `blocks.ts` and `image.ts` in
`src/integrations/radio-io/radios/kt-wp12-mm9pdy/`.

Addresses are hexadecimal; offsets and sizes are decimal. Numbers have the low byte first. Text is ASCII 20 to 7E, padded
with 0: it ends at the first 0, and what follows doesn't count. Spare bytes are 0. An empty record is all FF.

## Map

| Address      | Size     | What                                                               | Written by      | In a backup            |
| ------------ | -------- | ------------------------------------------------------------------ | --------------- | ---------------------- |
| 0000, 0040   | 2 x 64   | Header                                                             | radio           | Header                 |
| 0080, 00C0   | 2 x 64   | Radio page: calibration check and trims, belong to this radio      | radio           | This radio's own page  |
| 0100, 0140   | 64, 16   | Journal: a page, and its record                                    | radio           | Edit in progress       |
| 0200, 0280   | 2 x 128  | Settings                                                           | radio, SETTINGS | Radio settings         |
| 0300         | 16 x 16  | Zones                                                              | WRITE, radio    | Zones                  |
| 0400         | 16 x 16  | FM presets                                                         | WRITE, radio    | FM presets             |
| 0500         | 8 x 32   | DTMF memories                                                      | WRITE, radio    | DTMF memories          |
| 0600         | 16 x 64  | Working state                                                      | radio           | Working state          |
| 0E00         | 512      | The stock firmware's settings, left alone                          | nobody          | Unused                 |
| 1000         | 256 x 32 | Channels                                                           | WRITE, radio    | Channels               |
| 3000         | 256      | A gap                                                              | nobody          | Unused                 |
| 3100 to 3FFF |          | Calibration, identity, factory data. The check covers 3C00 to 3DFF | **never**       | Marked as inspect only |

The rest is spare. The backup regions cover all 16 KB with nothing left out (`backupRegions.ts`).

## Checksums

- **CRC-16:** CCITT-FALSE. "123456789" gives 29B1. A record's CRC covers its kind letter (`C`, `Z`, `F`, `D`), its index
  in 2 bytes, and the record without the CRC. Because of the index, a good record in the wrong place counts as damaged.
- **CRC-32:** the one of zip. "123456789" gives CBF43926.

## Channel, 32 bytes, at 1000 + (n - 1) x 32

| Offset | Size | What                                                      |
| ------ | ---- | --------------------------------------------------------- |
| 0      | 3    | Receive frequency / 62.5 Hz. 134 to 174 or 400 to 500 MHz |
| 3      | 3    | Transmit frequency, the same                              |
| 6      | 3    | Tones: bits 0 to 11 receive, 12 to 23 transmit            |
| 9      | 1    | Mode, below                                               |
| 10     | 1    | Bit 0: included in scans                                  |
| 11     | 2    | Zones, bit 0 = zone 1                                     |
| 13     | 1    | Spare                                                     |
| 14     | 16   | Name                                                      |
| 30     | 2    | CRC-16                                                    |

| Bits of the mode byte | What                                                             |
| --------------------- | ---------------------------------------------------------------- |
| 0, 1                  | Transmit allowed only if they are exactly 01. 00 is receive only |
| 2, 3                  | Power: 0 low, 1 mid, 2 high; 3 counts as low                     |
| 4                     | 1 = narrow                                                       |
| 5, 6                  | Busy lock: 0 off, 1 carrier, 2 tone; 3 counts as carrier         |
| 7                     | Spare                                                            |

| Tone, 12 bits           | Means                                          |
| ----------------------- | ---------------------------------------------- |
| 0                       | None                                           |
| 600 to 2600, decimal    | CTCSS in 0.1 Hz: 118.8 Hz is 1188              |
| C00 to DFF, hexadecimal | DCS: C00 + the code read as octal. D023 is C13 |
| E00 to FFF, hexadecimal | The same, inverted. D023 inverted is E13       |

A channel is damaged, and skipped, when its CRC is wrong, a character of its name isn't ASCII 20 to 7E, a tone is none of
these, or either frequency is out of range, on a receive-only channel too. A name may be empty when read (the library
then gets "Channel 12"); Studio's encoder asks for one. As many characters count as the header's name length says.

## Zone, FM preset, DTMF memory

| Record        | Offsets                                                                                                                           |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Zone, 16      | 0 name 12; 12 spare 2; 14 CRC-16                                                                                                  |
| FM preset, 16 | 0 name 12; 12 frequency / 10 kHz, 2; 14 CRC-16                                                                                    |
| DTMF, 32      | 0 name 12; 12 length 1 to 32; 13 spare; 14 digits, two in a byte, the first in the low half, 0 to 15 for `0-9 A-D * #`; 30 CRC-16 |

These names may be empty. An FM frequency is 64 to 108 MHz in steps of 0.1 MHz. A record with another one is read as it
is; Studio's encoder refuses it.

## Blocks with a sequence number

Header, radio page and settings begin with their kind letter (1), the major version (1), two bytes of their own and the
sequence number (4), and end with a CRC-32 of everything before it. Of the good copies the one with the highest number
counts; FFFFFFFF is not a number.

A copy whose contents can't be used isn't a good one, so the older copy counts instead:

- **Header:** without the text `KT12-MEM`. In our major version also with other than 256 channels of 32 bytes, a name
  length outside 1 to 16, or a title that isn't text. The other three counts aren't checked.
- **Radio page and settings:** of another major version. Settings also with a start-up line that isn't text.

| Block              | Its own fields                                                                                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header `H`, 64     | 2 minor version; 3 state (5A complete, A5 loading); 8 the text `KT12-MEM`; 16 channels, 2; 18 channel size; 19 name length; 20 zones; 21 FM presets; 22 DTMF memories; 24 title, 16; 40 time written, 4 |
| Radio page `R`, 64 | 8 CRC-32 of the calibration, 4; 12 four trims, 2 each, signed, in 62.5 Hz, at most 48: receive VHF, receive UHF, transmit VHF, transmit UHF                                                             |
| Settings `S`, 128  | 2 spare, 2; 8 one byte each, below; 20 spare, 4; 24 four transmit ranges, each lowest 3 and highest 3 in 62.5 Hz, 0 = unused; 48 and 64 the two start-up lines, 16 each                                 |

| Offset | Setting                        | Values                                               | Default |
| ------ | ------------------------------ | ---------------------------------------------------- | ------- |
| 8      | Backlight level                | 1 to 10                                              | 8       |
| 9      | Backlight time                 | 0 to 60, x 5 s; 0 = always on                        | 6       |
| 10     | Beep                           | 0, 1                                                 | 1       |
| 11     | Transmit time-out              | 1 to 60, x 10 s                                      | 18      |
| 12     | Scan mode                      | 0 Timed, 1 Wait, 2 Stay                              | 1       |
| 13     | Scan wait, for Wait            | 5 to 100, x 0.1 s                                    | 30      |
| 14     | Monitor hold                   | 5 to 100, x 0.1 s                                    | 20      |
| 15     | Tail squelch                   | 0, 1                                                 | 1       |
| 16     | Auto key lock                  | 0 to 60, x 5 s; 0 = off                              | 0       |
| 17     | Power-on                       | 0 as it was left, 1 always start, 2 wait for the key | 0       |
| 18     | Tone burst                     | 0 to 3: 1750, 1000, 1450, 2100 Hz                    | 0       |
| 19     | Scan listening time, for Timed | 2 to 60 s                                            | 5       |

A value out of range counts as its default. A transmit range may reach outside the bands: the radio keeps to its bands as
well.

## What Studio's encoder does

- **Spare bits and bytes** of a channel or zone are 0: Studio builds the whole record, and what was at that number before
  may have been another channel. FM presets and DTMF memories are copied whole, and the radio's own settings go back
  with their spare bytes. A settings block made from a build's settings has 0 there.
- **A frequency between two steps of 62.5 Hz** goes to the nearest one. A transmit range gets narrower, never wider. The
  encoder returns each such change, asked and stored, and Review shows it before anything is sent.

## Working state, 64 bytes, 16 copies

How the radio was left. Studio only reads it. A copy with a value out of range, in any of the four VFOs, isn't a good
one: the older copy counts.

| Offset | Size   | What                                                                                                         |
| ------ | ------ | ------------------------------------------------------------------------------------------------------------ |
| 0      | 4      | Sequence number                                                                                              |
| 4      | 1      | Bits 0, 1 number of VFOs less 1; 2, 3 picked VFO; 4 was on; 5 key lock; 6 FM receiver; 7 multi-monitor       |
| 5, 6   | 2      | Volume 0 to 50, squelch 0 to 9                                                                               |
| 8      | 2      | Tuning steps, 4 bits per VFO, the first lowest: 0 to 9 for 2.5, 5, 6.25, 10, 12.5, 20, 25, 50, 100, 1000 kHz |
| 10     | 2      | FM frequency / 10 kHz                                                                                        |
| 12     | 4 x 12 | The VFOs, below                                                                                              |
| 60     | 4      | CRC-32 over the bytes `V` and 1, which aren't stored, then offsets 0 to 59                                   |

| Offset in a VFO | Size | What                                                                                       |
| --------------- | ---- | ------------------------------------------------------------------------------------------ |
| 0               | 3    | Bits 0 to 22 frequency / 62.5 Hz; bit 23 channel mode                                      |
| 3               | 3    | Transmit shift / 62.5 Hz, signed                                                           |
| 6               | 3    | Tones, as in a channel                                                                     |
| 9               | 1    | Bits 0 to 6 as the channel's mode byte; 7 takes part in multi-monitor                      |
| 10              | 1    | Channel, 0 = channel 1                                                                     |
| 11              | 1    | Bits 0 to 4 zone, 0 = all; 5, 6 power instead of the channel's: 0 no, 1 low, 2 mid, 3 high |

## Journal

How the radio changes a single record safely: the new page goes to 0100, then the record to 0140, then the page to its
place, then the record is set to FF. The record holds `KTJ1`; the address, 2; 0, 2; the CRC-32 of the page, 4; and the
CRC-32 of these 12 bytes, 4. When a read finds a good record and page there, that edit is the newer one: Read into
library applies it to its own copy and says so. A backup keeps the bytes as they were.

## Versions

A higher minor version may give spare bytes a meaning. Studio doesn't read a different major version at all; a
backup still works.
