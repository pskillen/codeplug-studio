# UV-5R Mini read into library

This page describes how a Read of this radio is decoded for the library; product behaviour is in `docs/features/radio-read-write/read-into-library.md`.

## Firmware detection

| Signal            | Address  | Meaning                                                 |
| ----------------- | -------- | ------------------------------------------------------- |
| Radio report      | `0xEFC0` | `MM9R`, format 2; stock answers with erased `FF` bytes. |
| Zone table header | `0xC000` | `MMZ1`, version 1; erased on stock.                     |
| Bluetooth link    | -        | The Nordic UART service is Open-UV5R-Mini's link.       |
| TX lock block     | `0x9040` | Open-UV5R-Mini only: `T`, a mode 0-4, a region 0-3, 0.  |

Detection reads only the two frames at `0xC000` and `0xEFC0`; it never writes. It never reads `0x9040` either: what that read does on stock firmware is unknown. The lock block counts only if a read in the same session already covered it; today no Studio read does (the clone stops at `0x903F`, and Open answers the block only to a 4-byte `R`), so by cable the stock-or-Open question is always asked. It runs in the same session straight after the clone read, because the radio ends the session about two seconds after the last byte. These probes are covered by fakes only and have not yet been confirmed on a radio.

A report with an unknown format or layout, or an invalid report, is refused on every link rather than guessed at. Otherwise the link and the two signals decide, in this order:

| Link                      | Evidence          | Result                                   | Asks? |
| ------------------------- | ----------------- | ---------------------------------------- | ----- |
| Bluetooth, Nordic UART    | the service       | Open-UV5R-Mini                           | No    |
| Cable or Bluetooth `FFE0` | valid report      | MM9PDY                                   | No    |
| Bluetooth `FFE0`          | zone table header | MM9PDY                                   | No    |
| Bluetooth `FFE0`          | neither           | stock or MM9PDY (stock ticked)           | Yes   |
| Cable                     | Open's lock block | Open-UV5R-Mini                           | No    |
| Cable                     | zone table header | MM9PDY or Open-UV5R-Mini (MM9PDY ticked) | Yes   |
| Cable                     | neither           | stock or Open-UV5R-Mini (nothing ticked) | Yes   |

Open-UV5R-Mini answers `R` with `FF` at `0xEFC0` and, as far as Studio knows, keeps its own zone table at `0xC000`, so over the cable it looks like stock (no table) or like MM9PDY (table): the cable cannot tell it from them. Source: fork commit `89a21f5`, `src/app/program.c`. A radio fresh from Open's web flasher keeps the stock codeplug and a blank zone table, so it is the stock-looking case; Studio ticks nothing there rather than steer it to stock.

## The firmware question

When the evidence cannot decide, the read finishes, the radio session closes, and Studio asks "Studio can't tell which firmware this radio runs over the cable (or over Bluetooth). Which is it?" before saving anything. Each option carries one line that helps tell them apart (for example, Open's menu has a BLUETOOTH section with BT CPS; stock's has Wireless Cps). When an option is ticked, **Use this firmware** saves it as it stands; when none is (stock or Open by cable), the button waits for a choice, and a read saved without one is refused. The answer picks the build's target (stock, MM9PDY or Open-UV5R-Mini). **Cancel** saves nothing. Read into library on a build's Backup tab and Start from my radio ask the same question; Write never asks (the build's target decides, and over Bluetooth the write interlock refuses a mismatch).

The zone table is read whenever the detection saw a header, whatever the answer, so zones never depend on it.

## Reading zones

After detecting a zone table (MM9PDY, Open-UV5R-Mini over Bluetooth, or an ambiguous cable read), the zone table sector `0xC000`–`0xCFFF` can be read in 64 frames. Zone list order follows the table. Valid MMZO data (firmware 1.1.0 and later) supplies each zone's member order; otherwise members are in ascending channel number. Valid MMZS data supplies each zone's scan set; without it no scan set is read. A table rejected by the radio's reader is treated as no zones, not an error. A valid table can have an empty zone list.

## What a read carries and drops

| Radio field       | Carried to              | Note                                                                                                            |
| ----------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| RX / TX frequency | Channel frequencies     | TX all FF means receive-only.                                                                                   |
| RX / TX tone      | Channel tones           | Includes reverse DCS.                                                                                           |
| Power             | Channel power on create | High 5 W and low 1 W map to 100% and 20%.                                                                       |
| Bandwidth         | Channel bandwidth       | The NFM bit is inverted compared with classic UV-5R.                                                            |
| Scan              | Scan inclusion          | Per-channel flag.                                                                                               |
| Name              | Channel name            | Up to 12 ASCII characters; no callsign.                                                                         |
| Mode              | Channel mode            | FM, or AM when RX is 108–135.999999 MHz. The clone has no AM bit; like CHIRP, Read infers it from RX frequency. |

Dropped fields (see [channel record offsets](channel-record.md)): DTMF signal code `scode` (12), PTT ID `pttid` (13), voice scramble (14 bits 5–4), RX DTMF (15 bits 5–4), busy channel lockout (15 bit 3), frequency hopping (15 bit 0), unnamed bits (14 bits 7–6 and 3–2, 15 bits 7 and 1), and reserved bytes (16–19). Busy channel lockout is dropped even though the library models it, because Mini Write does not encode it.
