# RadioFoundry codeplug

One file, `codeplug.bin`, for a radio running RadioFoundry. This is the open-firmware codeplug image: a headerless binary whose file offset is the STM32 wire address. It is not a CSV zip, not a stock DM-32 codeplug, and not an OpenGD77 CSV.

|           |                                                                                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Format id | `radiofoundry`                                                                                                                                                           |
| Profile   | `radiofoundry-dm32uv` (default), `radiofoundry-dm1701` / `radio-io-dm1701-radiofoundry`, and sibling ids per board — each radio-io profile resolves to its codec profile |
| Delivery  | One CPS file (`cps-file`). Cable write is a separate egress on the same radio target: [programming cable](../../radios/baofeng/dm-32uv-radiofoundry/protocol.md).        |
| Export    | Shipped                                                                                                                                                                  |
| Import    | Shipped. The same `codeplug.bin` parses into library entities.                                                                                                           |

**Length:** 716384 bytes (0xAEE60). Bytes Studio does not write stay `0xFF`. The settings area at `0xE000`–`0xEFFF` stays `0xFF` unless the file contains an M17, NXDN, P25, dPMR or YSF channel, in which case the file carries a fresh sector ([settings area](settings-area.md)). The zone table is the exception to the `0xFF` rule: the bitmap and all 68 zone records are zeroed before real zones are written, so byte 0x806F is `0x00`–`0x04` and the radio keeps the 80-channel zone layout.

One codec serves every RadioFoundry radio. The counts below are firmware-wide and the same for each board; what differs per board (power steps, RF bands) comes from the board module of the radio profile the build or import names, so parse and export follow the profile rather than the DM-32UV. A build's profile id, or the cable write's, picks the profile; an unknown id is refused.

Hardware caps are the [firmware-wide limits](../../radios/radiofoundry/limits.md) plus the board module for the build's profile (for example [DM-32UV (RadioFoundry)](../../radios/baofeng/dm-32uv-radiofoundry/limits.md), [DM-1701 (RadioFoundry)](../../radios/baofeng/dm-1701-radiofoundry/limits.md)). Names on the wire are 16 ASCII characters, `0xFF` padded, with no NUL. The radio name is 8 characters, taken from the default DMR radio ID's name. An empty radio name is `0xFF` bytes. A 17th character in a channel, contact, zone or RX list name is cut and reported as a note, not a problem: it does not stop Review, and it shows in the notes with the cut name. A radio name past 8 is truncated and warned. Non-ASCII characters are replaced or dropped, with a warning.

References on the wire are 1-based indexes assigned at export. Names are labels, not keys.

## What is written

- Channels: FM (mode byte 0), DMR (mode byte 1), M17, conventional NXDN, conventional P25, dPMR and YSF. A library channel with more than one of those modes exports as **one channel record per mode**, in the channel's mode order, with the shared wire-name suffix (`-F` for FM, `-D` for DMR, `-M17` for M17, `-NX` for NXDN, `-P25` for P25, `-DP` for dPMR, `-Y` for YSF). A single storable mode keeps an unsuffixed name. With `expandModes: false`, a multi-mode channel keeps `primaryMode` when that mode is one of these modes, otherwise the first available mode in this order (DMR, FM, M17, NXDN, P25, dPMR, YSF), and notes which. Any other mode is dropped with a warning. The channel cap counts mode copies; excess copies are dropped with a warning. Zone members list every written copy's number, in order, where the library channel sat in the zone. An M17 copy is a receive-only DMR record (mode byte 1, bandwidth 12.5 kHz, contact, RX list, colour code, timeslot and per-channel ID zero, including the byte DMR leaves at `0x16`) plus a kind-6 tag in the settings area. The tag's TX bit follows the channel's transmit setting. The radio sends the CAN on air and filters on it (firmware M6 and later).
- An NXDN copy is the same receive-only DMR stand-in plus a kind-4 tag: see [NXDN channels](#nxdn-channels). A conventional P25 copy uses the receive-only DMR stand-in plus a kind-2 tag. See [P25 channels](#p25-channels). A dPMR copy uses the same stand-in plus a kind-7 tag: see [dPMR channels](#dpmr-channels). A YSF copy uses it plus a kind-103 tag: see [YSF channels](#ysf-channels).
- The default DMR radio ID, 8 BCD digits, big-endian, in general settings. Export fails with an error the operator can read when that ID is missing or outside 1–16776415. Other own IDs are not written into the radio-wide slot. A channel that points at a different own ID gets the per-channel override.
- Talk groups, private contacts and M17 contacts in one table: see [Contact table](#contact-table). Call type is group, private, or all-call. With the `talkGroupTimeslotClones` trait, each demanded timeslot gets its own group contact (see [Timeslots](#timeslots)); private contacts and all-call keep byte `0x17` at `0x01` (no override).
- An M17 channel's destination is the callsign in its kind-6 tag, never a contact slot. A destination picked from an M17 contact is written as that contact's current callsign. If the contact is gone, the callsign stored on the channel is written and Review warns.
- RX lists. The length-table byte is the member count plus 1, or 0 when the list is unused. Extra members are truncated with a warning.
- Zones. Member lists are 1-based channel numbers. The first 0 ends the list. Nested zone members are already flattened before this writer runs. Extra zones are dropped and extra members truncated, each with a warning.
- Power: null writes 0 (the radio's own default). A percent from 1 to 100 is split into equal steps, one per power level the board drives, and each level is written as a byte on RadioFoundry's 10-step scale (1 is the lowest, 10 the highest). A board with seven or more levels writes one byte per level with the top level at byte 9: byte = level + 1 + (9 − levels), so seven levels, as on the MD-9600 and RT90, write bytes 3 to 9, and nine write 1 to 9. A board with fewer levels gets the scale spread over them: five levels, as on the DM-32UV, DM-1701 and RT84, write bytes 1, 3, 6, 8 and 10. The rule is RadioFoundry's `power_to_byte` in `core/codeplug/codeplug.c` (lines 665-711 at `d138b46b8`). Watt names per level are the firmware's and nominal.
- Bandwidth: 25 kHz sets the bit. 12.5 kHz clears it. Any other value is written as 12.5 kHz, with a warning.
- Squelch percent maps onto 0–21. Null writes 0.
- FM RX and TX tones. None is `0xFFFF`. CTCSS is BCD tenths of Hz (88.5 Hz is `0x0885`). DCS sets bit 15, and bit 14 when inverted (`D023N` is `0x8023`, `D023I` and `D023P` are `0xC023`). A tone the radio would ignore is written as none, with a warning.
- Receive-only, from the channel's transmit setting. Scan skip sets both scan-skip bits; otherwise both are clear. A fixed location is the 24-bit coordinate and its flag. A DMR channel in direct mode sets that flag. Talker alias sets the text bit for the channel's timeslot. The APRS bits in that byte stay clear.
- A written channel slot replaces all 56 bytes. Fields the library does not model are zero, which means the radio uses its own TX timeout, SFR is off, beep is on, power saving is on, the channel is not roaming or out of band, VOX and talkaround are off, the vendor power and squelch bits are clear, channel byte 0x2D (the OpenGD77 APRS index) is 0, talker-alias APRS bits are clear, flag 2 holds only the timeslot, STE is off, and the VFO offset and step are zero. This firmware does not read byte 0x2D, so the channel report slot is not stored there. A cable write sends those zeros. It does not keep the radio's previous bytes in that slot.
- APRS configurations. All 8 records (EEPROM image 0x1588, 64 bytes each) are owned. In file output, Studio fills unused records with 0xFF, including all eight when the library has no APRS configuration. With a library configuration, record 1 carries the configuration name (8 bytes, 0xFF padded; an empty name is written as `APRS`, because a first byte of 0x00 or 0xFF means the record is empty) and the comment (23 bytes at offset 0x1F, 0xFF padded). A name or comment that does not fit is truncated and warned. The magic is 0x4153. The firmware reads only record 1, and from that record it uses the comment. It also takes the digipeater path, but only when the path is empty, `WIDE1-1`, `WIDE1-1,WIDE2-1`, `WIDE2-1`, or `WIDE2-2`. The library has no digipeater path. A blank path would be read as None and would replace the path the radio is using, so record 1's first path callsign is `X`, which this firmware ignores, and the radio keeps its current path. The file writes zero for fixed coordinates, frequency, symbol bytes and sender SSID. The firmware ignores the fixed coordinates and keeps tuning when frequency is zero. It can apply SSID zero over a previously marked sender. Records 2–8 stay empty. The file does not project a DMR destination. [Cable Write](../../radios/radiofoundry/cable-write.md#aprs) merges the sender and the destination using the connected radio.
- Unused channel records are not written. A channel is empty when its in-use bit is clear, and those bitmaps are cleared and owned.
- In a file, the contact table is fully replaced, up to the contact cap. An unused slot is `0xFF` throughout, which the firmware treats as empty. A later slot does not keep a contact that used to sit there. A cable write keeps some contacts made on the radio: see [cable write](../../radios/radiofoundry/cable-write.md#contacts-made-on-the-radio).
- An RX list is unused when its length-table byte is 0. That byte is owned. The list record is not written: the firmware does not read it when the length is 0. A list that has members is replaced in full.
- Zones: the bitmap and every zone record are owned. Unused zone slots are the zeroed empty record.
- Frequencies are BCD of 10 Hz units, stored as a little-endian 32-bit word. A frequency outside the board's bands ([DM-32UV limits](../../radios/baofeng/dm-32uv-radiofoundry/limits.md)) is a warning, not a failed export.

## Contact table

The radio has one table for every mode: 1,024 slots of 24 bytes at file offset `0xA7620`. DMR, P25 and NXDN channels read a numeric record (group, private or all-call) by slot number, and the record says which of those [modes](#contact-modes) it is for; an M17 contact is a record of its own type.

**Order.** One helper (`contactPool.ts`) orders the rows:

1. Rows something written to the radio uses: a DMR, NXDN or P25 channel's call target, an RX list member, or an M17 contact a channel picked as its destination.
2. The rest, which are in the build only under its **export unlinked talk groups / contacts** switches.

Within each group: DMR rows, then NXDN, then P25, then M17 contacts. DMR goes first because the radio names a DMR caller from the first slot holding that ID, so a DMR contact 3100 sits before an NXDN contact 3100. Numeric rows alike in everything but the mode (ID, type, timeslot byte and name) share one slot, marked for all their modes; the same ID under another name is a slot of its own.

**A contact with several modes** gives one row per mode it has that the table holds, each with that mode's ID: a contact with DMR, NXDN and M17 is a DMR private record, an NXDN private record and an M17 record. A DMR channel or RX list that names the contact gets the DMR row, an NXDN channel gets the NXDN row, and a P25 channel gets the P25 row. An M17 channel writes the callsign. The row key carries the mode, so the rows never stand in for each other. Two rows alike in everything but the mode (a contact whose DMR and P25 IDs are equal) share a slot as usual. A mode whose ID is out of range is left out on its own, with a warning; the other rows are still written.

**Past 1,024.** The cut is from the end, so unused rows go first. A row a channel or RX list uses is lost only when those rows alone do not fit. Review says how many rows were dropped and how many of them were in use. A DMR channel whose contact could not be written gets its own warning naming the channel: it is written with contact 0, and the radio then calls talk group 9. Review also shows the table's use per mode, for example `Contact table: 712 of 1024 slots (DMR 700, M17 12).`

**P25 and NXDN.** Their talk groups and contacts are ordinary records: a talk group is a group record (type 0), a contact a private record (type 1), byte `0x17` at `0x01`, the ID in BCD. A P25 or NXDN channel on the radio reads the record's number as its talk group or unit, and a group with ID 65535 calls everyone. There are no timeslot copies. A row outside the range the radio accepts is left out with a warning, because the radio would read it as group 1:

| Mode | Talk group | Contact (unit) |
| ---- | ---------- | -------------- |
| NXDN | 1–65535    | 1–65519        |
| P25  | 1–65535    | 1–16777214     |

The talk group or contact a P25 or NXDN channel calls counts as used, so it is written with the rows DMR channels use. A DMR channel or RX list never gets one: a DMR channel that names one is written with no contact, with a warning.

**Other modes.** A talk group or contact of any other mode (D-STAR, YSF, TETRA, an M17 talk group) is dropped with a warning. Talk-group timeslot copies are made for DMR talk groups only.

### Contact modes

RadioFoundry firmware with contact modes reads which modes a numeric record is for (RadioFoundry `docs/spec/codeplug-native.md` 2.1). It uses this to pick the name it shows and to filter contact lists. It does not change who a call goes to. Older firmware ignores the two bytes and shows every contact as before.

| Offset | Field                                                                                        |
| ------ | -------------------------------------------------------------------------------------------- |
| `0x15` | Scope. Bit 0 DMR, bit 1 P25, bit 2 NXDN. 0 is every mode                                     |
| `0x16` | Check: the low byte of CRC-32 (zlib) over bytes `0x10`–`0x15`. `0x00` when there is no scope |

- Every DMR, P25 and NXDN record is written with its row's mode; timeslot copies are DMR. A slot shared by rows of several modes has all their bits. All three are stored as no scope (`0x00 0x00`).
- A record without the DMR bit has no timeslot override.
- M17 records (type `0x86`) keep their address in these bytes. Contacts of a kind kept from the radio are not touched.
- Studio writes modes only, never a scope for one system.
- dPMR and YSF have no bit, and their channels do not use the contact table. Such a channel's DMR stand-in has contact 0, so it gives no contact a mode, on write or import. On a channel that also has DMR, the DMR half marks its contact DMR as usual.

**M17 contact record** (RadioFoundry `docs/spec/m17-codeplug.md` 5):

| Offset | Size | Field                                                                            |
| ------ | ---- | -------------------------------------------------------------------------------- |
| `0x00` | 16   | Name, `0xFF` padded                                                              |
| `0x10` | 4    | Address octets 0–3: the top four bytes of the 48-bit base-40 address, big endian |
| `0x14` | 1    | Type `0x86`: bit 7 marks a mode's contact, bits 0–6 are the kind (6 is M17)      |
| `0x15` | 2    | Address octets 4–5                                                               |
| `0x17` | 1    | `0x01`                                                                           |

`Paddy`, callsign `MM9PDY`, is bytes `00 00 99 43 86 43 15 01` at `0x10`. The address is the callsign in base 40, first character least significant, as a channel's destination. One record is written per callsign: a second library contact with the same callsign is dropped with a warning, as is one whose callsign is not a valid address. No channel and no RX list ever points at an M17 slot; the radio would read that as "none".

**Which firmware.** A firmware stores M17 contacts when its VERSION `features=` lists `M17_CONTACTS`. An older RadioFoundry reads a `0x86` slot as empty and may reuse it. A codeplug **file** always carries the build's M17 contacts, with an info note saying so. A **cable write** asks the radio first: see [cable write](../../radios/radiofoundry/cable-write.md#contacts-made-on-the-radio).

## NXDN channels

Conventional NXDN (RadioFoundry `docs/spec/nxdn-codeplug.md`). One library NXDN mode profile is one channel.

| Where                        | What                                                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base record                  | The safe stand-in: DMR, receive only, 12.5 kHz, the channel's name, frequencies and power. Colour code, timeslot and RX list are 0. A reader that knows no tags never transmits on it |
| Base record contact (`0x2E`) | The talk target: the slot of the NXDN talk group (a group call) or NXDN contact (a unit call) the channel calls. 0 when it calls none; the radio then calls group 1                   |
| Base record per-channel ID   | The channel's NXDN unit ID, when it names an NXDN Digital ID other than the default                                                                                                   |
| Tag `0x0400 + channel − 1`   | Kind 4, no system, the name check, flag bit 0 = transmit allowed (from the channel's transmit setting), then the 3-byte block                                                         |
| Block byte 0                 | Bit 2 set = 4800 bit/s (NXDN48, 6.25 kHz); clear = 9600 bit/s (NXDN96). A channel with no rate set is written as NXDN48. Squelch is by RAN (bits 0–1 = 0)                             |
| Block byte 1                 | RX RAN, 0–63. Not set is 0: every RAN                                                                                                                                                 |
| Block byte 2                 | TX RAN: bit 7 set and the RAN in bits 0–5 when it differs from the RX RAN; otherwise 0 and the radio sends the RX RAN                                                                 |
| Radio-wide record `0x0A04`   | The default NXDN Digital ID, 2 bytes little endian. With none set the record is left alone: the radio uses the one it has, else its DMR ID where that is 1–65519, else 1              |

- A channel whose talk target is not an NXDN talk group or contact in the table (a DMR one, one out of range, one cut past the limit) is written with no contact, with a warning naming the channel.
- The library's NXDN RX group list is not written: the radio keeps that field and does not read it. Selective squelch, encryption and NXDN systems are not written.
- A RAN outside 0–63 is written as not set, with a warning.
- **Firmware.** A firmware runs NXDN channels when its VERSION `features=` lists `NXDN`. On any other, the channel is parked: it tunes and stays silent. A cable write still stores it and the Connect pre-flight says so; a file says so in Review.
- **File and cable.** A file with an NXDN, M17 or P25 channel carries a fresh settings area, which replaces the radio's when written. A cable write merges the tags and the unit ID into the radio's own area ([settings area](settings-area.md)).

## P25 channels

Conventional P25 follows RadioFoundry's `docs/spec/p25-codeplug.md`. Each P25 mode profile produces one channel record.

| Where                        | What                                                                                                                                                                               |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base record                  | Receive-only DMR stand-in at 12.5 kHz with the channel's name, frequencies and power. Colour code, timeslot and RX list are 0. A reader without tag support keeps it receive-only. |
| Base record contact (`0x2E`) | Slot of the P25 talk group for a group call or P25 contact for a unit call. Slot 0 uses talk group 1.                                                                              |
| Base record per-channel ID   | An explicit P25 Digital ID other than the default sets bit 7 of `0x26` and stores the unit ID big-endian at `0x27`–`0x29`. Otherwise the channel uses the radio-wide ID.           |
| Base record direct bit       | Explicit Direct sets bit 2 of `0x26`. Automatic and Repeater leave it clear.                                                                                                       |
| Tag `0x0400 + channel − 1`   | Kind 2, no system, the name check, and flag bit 0 for transmit allowed, followed by the five-byte block.                                                                           |
| Block byte 0                 | Normal or unset squelch writes 0. Selective writes 1.                                                                                                                              |
| Block bytes 1–2              | RX NAC, little-endian. An explicit override sets bit 15 with the NAC in bits 0–11. Unset or `0x293` writes zero, selecting `0x293`.                                                |
| Block bytes 3–4              | TX NAC in the same encoding. Unset or equal to the fallback writes zero. The fallback is the effective RX NAC, or `0x293` when RX is `0xF7E`.                                      |
| Radio-wide record `0x0A02`   | The default P25 Digital ID, 4 bytes little-endian. Without a default, a cable write keeps the radio's record. The radio uses its DMR ID when it has no P25 unit ID.                |

- A channel pointing at a missing, out-of-range or omitted P25 talk target gets contact slot 0 and a warning naming the channel.
- Studio leaves the RX group list field clear. The radio does not read it for P25.
- Repeater on simplex writes Automatic behavior (direct) with a warning.
- **Firmware.** P25 runs when VERSION `features=` lists `P25`. Default firmware builds for Studio's supported RadioFoundry boards include P25. In a build without P25, the channel is parked. It tunes to the receive frequency, stays silent and refuses PTT. Connect reports this before a cable write.
- **File and cable.** A codeplug file with a P25 channel carries a fresh settings sector and an info note about firmware support. A cable write merges the tags and the default unit ID into the radio's own sector and preserves any bytes appended to the unit ID. See [settings area](settings-area.md).

## dPMR channels

dPMR (ETSI TS 102 490, peer to peer voice, 6.25 kHz) follows RadioFoundry's `docs/spec/dpmr-codeplug.md` (commit `ac2d8f582` on `feat/d890-dpmr`). Each dPMR mode profile produces one channel record.

| Where                      | What                                                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base record                | Receive-only DMR stand-in at 12.5 kHz with the channel's name, frequencies and power. The contact, per-channel ID and RX list are 0: the radio does not read them for dPMR.           |
| Tag `0x0400 + channel − 1` | Kind 7, no system, the name check, and flag bit 0 for transmit allowed, followed by the nine-byte block. Studio always writes all nine bytes.                                         |
| Block byte 0               | Bit 0: configured addressing (clear is initial, a Common ID). Bit 1: byte 1 holds the channel code (clear follows the frequency). Bit 2: squelch on every call (clear is by address). |
| Block byte 1               | Channel code number 0–63 (TS 102 658 table 6.1) when bit 1 is set, else 0.                                                                                                            |
| Block byte 2               | Common ID 1–254, or 255 for all call. Initial addressing only; unset writes 1. Configured addressing writes 0.                                                                        |
| Block bytes 3–5            | Called ID, 24 bits little-endian. Configured addressing only. Unset writes 0, which the radio reads as every station (`*******`, `0xF833A6`).                                         |
| Block bytes 6–8            | Own ID, 24 bits little-endian. Configured addressing only. Unset writes 0, which is the radio-wide own ID.                                                                            |

A called or own number in the library is a seven-character dialed number: three digits, then four digits or `*`. The address is `K1 × 1464100 + K2 × 146410 + K3 × 14641 + K4 × 1331 + K5 × 121 + K6 × 11 + K7`, with `*` as 10: `1234567` is `0x1B91FD`, `999****` is `0xDF6767`. `n******` is `0xF8339C + n` and `*******` is `0xF833A6`. An own ID has no `*` and runs `0000001` to `9999999`. `0000000` is refused as a called number too: its address is 0, which the radio reads as every station. A value Studio cannot encode is written as not set, with a warning naming the channel.

- **Own ID.** Studio does not write the radio-wide dPMR own ID (key `0x0A07`). Without one the radio derives it from the last seven digits of its DMR ID. A channel that needs another own ID sets it on the channel in configured addressing.
- **Firmware.** The radio runs a kind-7 channel only where the build has dPMR and the board's air interface carries it; elsewhere the channel is parked (tunes, stays silent). Studio looks for these whole names in VERSION `features=`: `DPMR_ADDR` means that the build reads the layout above. `DPMR` alone is an older marker: our builds from before `DPMR_ADDR` list it and read the same layout, but another project's dPMR firmware may use the name for a layout of its own. Default MD-9600 and RT90 builds leave dPMR out. When a cable write includes a dPMR channel, Connect shows an info note if only `DPMR` or neither name is listed; it never stops the write. A `codeplug.bin` carries no feature name, so Studio can't tell which firmware will read it: a file export always carries a note.
- **Read.** A live kind-7 tag replaces the stand-in with a dPMR channel. An address that is not a dialed number (the spec keeps and shows it in hex) is read as not set, with a warning.

## YSF channels

YSF (System Fusion, C4FM) follows RadioFoundry's `docs/spec/ysf-codeplug.md` (commit `9fe59ad11`). Each YSF mode profile produces one channel record.

| Where                      | What                                                                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base record                | Receive-only DMR stand-in at 12.5 kHz with the channel's name, frequencies and power. The contact, per-channel ID and RX list are 0: the radio does not read them for YSF. |
| Tag `0x0400 + channel − 1` | Kind 103 (`0x67`), no system, the name check, and flag bit 0 for transmit allowed, followed by the three-byte block. Studio always writes all three bytes.                 |
| Block byte 0               | TX DG-ID, 0–99. Unset writes 0.                                                                                                                                            |
| Block byte 1               | RX DG-ID, 0–99. 0 hears every DG-ID; any other number hears only that one. Unset writes 0.                                                                                 |
| Block byte 2               | Bit 0: PTT sends VW (voice wide). Clear is DN (digital narrow). The other bits are 0.                                                                                      |
| Radio-wide record `0x0A67` | The default YSF Digital ID: up to 10 characters `0`–`9`, `A`–`Z`, `-` and `/`, `0x00` padded to 10 bytes.                                                                  |

- **Callsign.** The radio takes its YSF callsign from `0x0A67` and nowhere else, and refuses to transmit YSF without one. Studio therefore warns when a YSF channel is written and the project has no default YSF Digital ID. It never fills the record from another mode's ID. A cable write then keeps the radio's own record; with a default set it replaces the first 10 bytes and keeps any after them.
- **Out of range.** A DG-ID outside 0–99 is written as 0, with a warning naming the channel.
- **Not stored.** The codeplug has no field for a WIRES-X DTMF ID. An info note names a channel that has one. YSF talk groups and contacts are not written either.
- **Firmware.** A build that runs YSF lists `YSF` in VERSION `features=`. Elsewhere the channel is parked: it tunes and stays silent. Connect shows an info note before a cable write when the token is missing and the write includes a YSF channel; a file export always carries a note.
- **Read.** A live kind-103 tag replaces the stand-in with a YSF channel. As on the radio, missing block bytes are 0, a DG-ID above 99 is 0, and other flag bits and further bytes are ignored. A callsign record holding any other character, lower case included, is no callsign.

## What is read

Import uses the same file. A file shorter than 716384 bytes is rejected with an error the operator can read. A longer file is a codeplug in the first 716384 bytes. Bytes after that, including padding or a DMR ID database, are ignored.

The reader walks channel-bank bitmaps and the zone bitmap. References are the same 1-based indexes the exporter writes.

- Power: byte 0 is the radio default. Any other byte selects a level by the same rule in reverse, so every byte from 1 to 255 maps to one of the board's levels (on a spread board bytes above 10 read as the top level; with seven levels bytes 1 to 3 read as the lowest and 9 and above as the top). The library keeps the lowest percent that writes that level, or 100 for the top.
- An in-use channel becomes a library channel. Mode 0 is FM and mode 1 is DMR. Any other mode byte is read as FM, the way the radio runs it, and the import lists a warning naming the channel and the byte. Name, RX and TX frequency, power, squelch, CTCSS/DCS, bandwidth, color code, timeslot, TX contact, RX list, per-channel DMR ID, RX-only, and fixed location are copied when the record has them. VFO A and VFO B are not channels.
- The receive-only flag becomes **RX only**. Without it, or with a live tag whose transmit bit is set, the channel's transmit setting is **Default**, not Allow TX, because the file doesn't say why a channel may transmit.
- The 8-byte callsign and the 8 BCD radio ID become the default own digital ID (name and number). A per-channel DMR ID that differs from that ID becomes another own digital ID.
- A group contact becomes a talk group. A private contact becomes a digital contact. A record with [modes](#contact-modes) is imported as those modes, whether or not a channel uses it: a contact holds several in one row; a talk group has one mode, so a record for two becomes two talk groups. A channel or RX list of a mode the record leaves out still gets it, and the contact (or a talk group copy) gains that mode. A record for one system is read as that system's mode (DMR for Tier III and AES, P25 for P25 trunked, NXDN for NXDN), the import says how many there were, and writing stores the mode. A mode that the record's number cannot be written in is left out, by the writer's ranges (see P25 and NXDN above), and the import says how many records that happened to. A group record with a timeslot override is imported as DMR as well as its modes, whatever the scope says. A record with no scope, a bad check, a reserved value, a system that does not exist or no usable mode has none: it starts as DMR and is assigned to other modes when a live NXDN or P25 channel references it. Writing such a record back marks it with the mode it was imported as. Call type 2 becomes talk group 16777215. A slot whose first byte is `0xFF`, or whose call type is `0xFF`, is skipped.
- A contact of type `0x86` with a valid address becomes an M17 contact (mode M17, the callsign, ID 0). An M17 channel whose destination is that callsign is pointed at the contact, as the radio shows the contact's name for it; `ECHO`, `INFO` and `UNLINK` stay fixed rows. A contact of any other kind (type bit 7 set), or a `0x86` record with an address the radio would not list, is not imported, and the import says how many there were. Studio keeps no raw bytes in the library, so a file export does not carry those records; a cable write keeps them on the radio.
- An RX list whose length-table byte is not 0 becomes an RX list. Member indexes point at contacts.
- An in-use zone becomes a zone. Byte 0x806F selects the record: `0x00`–`0x04` is 80 channels per zone, and `0xFF` is the 16-channel layout (68 records of 48 bytes, name then 16 channel numbers). Any other value is rejected. The exporter writes the 80-channel layout. A zone member that points at an empty channel number is left out, and the import lists a warning naming the zone and the number.
- The settings area (`0xE000`) is read. A live M17 tag becomes an M17 channel, and a valid `0x0A06` callsign becomes the default M17 own ID. A live NXDN tag over a stand-in becomes an NXDN channel: RANs and rate from the block, the talk target from the record's contact, the unit ID from the per-channel ID, and `0x0A04` as the default NXDN Digital ID. For a contact record with no scope, the contact an NXDN channel calls is read as an NXDN talk group or contact; when a DMR channel or RX list uses the same record, a talk group stays DMR and the NXDN channel gets a copy, while a contact stays one contact and gains the NXDN mode with the same number. A live P25 tag over a stand-in becomes a P25 channel with the decoded NACs and squelch, talk target, direct mode, per-channel ID and transmit setting. A valid `0x0A02` becomes the default P25 Digital ID. Shared numeric targets follow the same rule as NXDN, including targets already used by NXDN. A live YSF tag over a stand-in becomes a YSF channel, and a valid `0x0A67` becomes the default YSF own ID. Studio reports live DMR Tier III, P25 trunking or AES tags. It also reports NXDN, P25, dPMR and YSF tags that mark the base record as a channel of its own. Stale tags and other settings are counts only. See [settings-area.md](settings-area.md).

Contact byte `0x17` equal to `0x01` (or `0xFF`) means no timeslot override and imports as today. Clone rows with TS1/TS2 overrides fold as described in [Timeslots](#timeslots). APRS records, DTMF contacts, and the DMR ID database are not imported. There is no scan-list record to read.

## What export leaves out

Left as `0xFF`, with no records written:

- DMR ID database, LUCZ, boot text, VFOs, quick keys
- DTMF / analog contacts
- The settings area (`0xE000`–`0xEFFF`) when the file has no M17, NXDN, P25, dPMR or YSF channel. The radio keeps its own area and export adds an info note. If the records exceed the sector's capacity, export leaves it blank and warns. See [settings area](settings-area.md).
- Scan lists. Each scan list produces a warning. Studio does not add a carrier channel and does not run repeater-times-talk-group expansion.

## Timeslots

RadioFoundry has no per-member RX-list timeslot field. A DMR channel's TX contact otherwise lands on timeslot 1. Studio therefore applies the same **talk-group timeslot copies** workaround as OpenGD77 on every RadioFoundry export, cable write, and codeplug file when the build has the `talkGroupTimeslotClones` trait (all RadioFoundry targets).

Export writes one contact per demanded slot per talk group, named `Name TS1` or `Name TS2`. The channel TX contact and each RX-list member index point at the copy for the channel timeslot or the member's `timeSlotOverride`. Unreferenced talk groups still get a single `… TS1` row. Private contacts are unchanged.

Contact byte **`0x17`** (timeslot override): bit 0 set means no override (`0x01` or `0xFF`). Otherwise bit 1 is the timeslot minus 1 — TS1 is `0x00`, TS2 is `0x02`.

Import **folds** clones that carry an override back into one library talk group: contacts are grouped by group call type and DMR ID; a trailing ` TS1` / ` TS2` on the wire name is stripped when present. A channel's TX contact and an RX-list member resolve to that talk group; RX-list members pick up `timeSlotOverride` from the clone slot. Contacts without an override behave as before (two override-less rows with the same ID stay two talk groups).

Clones count toward the **1024** contact cap together with every other contact; see [Contact table](#contact-table) for what is dropped first.

Layout detail is RadioFoundry's own spec (`docs/spec/open-firmware-cps.md` and `docs/spec/tftp.md` section 3). This page does not restate that byte table.
