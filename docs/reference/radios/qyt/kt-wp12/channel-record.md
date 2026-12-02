# QYT KT-WP12 channel record

Code: `src/integrations/radio-io/radios/btech-family/channelCodec.ts`, `dcsTable.ts`. Source: CHIRP
`chirp/drivers/btech.py` at `75918bed`, `COLOR9900_MEM_FORMAT` l. 5576 (cited, not copied). CHIRP numbers bits MSB
first; this page says bit 7 ... bit 0.

Channel record `i` (Studio slot `i`, CHIRP memory `i`, `1 <= i <= 199`; record 0 is kept as read, see [limits.md](limits.md)) is 16 bytes at `16 * i`. Its name record is 16 bytes at
`0x1000 + 16 * i`.

| Byte  | Field                                                                     | Studio                 | Fresh encode                                                                | Decode                                   |
| ----- | ------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------- | ---------------------------------------- |
| 0-3   | RX frequency, 8 BCD digits of 10 Hz units, least-significant pair first   | `rxHz`                 | rounds to 10 Hz                                                             | digits x 10                              |
| 4-7   | TX frequency; `FF FF FF FF` = TX inhibit                                  | `txHz`, `rxOnly`       | absolute TX; RX-only writes `FF` x 4                                        | `FF` x 4 gives `rxOnly`, `txHz = rxHz`   |
| 8-9   | RX tone, little endian                                                    | `rxTone`               | see Tones                                                                   | see Tones                                |
| 10-11 | TX tone, little endian                                                    | `txTone`               |                                                                             |                                          |
| 12    | bits 3-0 signal code, bits 7-4 unknown                                    | none                   | `0`                                                                         | ignored                                  |
| 13    | bits 5-4 speaker mute, bits 1-0 optional signalling                       | none                   | `0`                                                                         | ignored                                  |
| 14    | bit 4 scramble, bits 1-0 power                                            | `powerPercent`         | `null` or 60 and above (including Above High) gives `0`; below 60 gives `1` | `0` is 100, `1` is 20, other is `null`   |
| 15    | bit 6 **narrow** (1 = narrow), bit 3 BCL, bit 2 scan add, bits 1-0 PTT-ID | `bandwidth`, `scanAdd` | `0x40` if NFM, `0x04` if scan add                                           | bit 6 gives `NFM`; bit 2 gives `scanAdd` |

The bandwidth bit is inverted compared with its CHIRP name `wide`: CHIRP's field is set for narrow.

An example: 145.500 MHz is `00 00 55 14`; 446.00625 MHz is `25 06 60 44`. A nibble above 9 makes the record
unreadable: it decodes as an empty slot and `listUnreadableBtechSlots` reports it.

**Empty slot:** byte 0 is `0xFF`. Studio writes `FF` x 16 to both records for an empty slot (CHIRP `set_memory`
l. 992). There is no occupancy bitmap.

## Name record

Bytes 0-6 are the name, padded with `0xFF`; bytes 7-15 are unknown and written `0xFF` for a fresh name. Studio writes
printable ASCII `0x20`-`0x7E` (anything else becomes a space), trims trailing spaces and cuts at 7. Decode drops
trailing `0xFF`, turns an inner `0xFF` into a space and trims trailing spaces (CHIRP l. 814).

## Tones

Cite: CHIRP `_decode_tone` / `_encode_tone` l. 723-770. Value `0x0000` or `0xFFFF` is none. A value above `0x0258` is
CTCSS in tenths of a Hz (88.5 Hz is `0x0375`, bytes `75 03`). Otherwise DCS: `1` to `0x69` is normal, index
`value - 1`; `0x6A` and above is inverted, index `value - 0x6A`, into this radio's own 105-code table (the 104
standard codes plus 645, sorted; CHIRP `DTCS` l. 48). Checks: D023N `0x0001`, D023I `0x006A`, D645N `0x005E`,
D645I `0x00C7`, D754N `0x0069`, D754I `0x00D2`. Encoding refuses a DCS code outside the table and a CTCSS outside
60.1-6553.5 Hz.

## Write: the band check

On Write, a channel whose RX (or TX, unless RX-only) is outside the band limits the radio reports (see
[memory-layout.md](memory-layout.md)) is **left empty** and listed on Review as a problem with its slot, radio name and
RX frequency. When the radio's band block cannot be read, the defaults in [limits.md](limits.md) apply and Review says
so.

## Write: what is kept

Every slot 1-199 is rewritten on Write; record 0 and its name are not touched. An unlisted slot becomes empty unless it already was (its bytes are kept). A listed
slot whose modelled fields (RX, TX or RX-only, both tones, power, bandwidth, scan, name) decode the same as what the
radio holds keeps **both 16-byte records exactly as read**. Any other listed slot gets a fresh record and name.

What a new or edited channel loses: BCL, PTT-ID, signal code, optional signalling, speaker mute and scramble go back
to zero; frequencies round to 10 Hz; AM is not available (FM only).
