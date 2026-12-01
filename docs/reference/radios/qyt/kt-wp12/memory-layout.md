# QYT KT-WP12 memory layout

The `0x4000`-byte clone image, from CHIRP `COLOR9900_MEM_FORMAT` (btech.py l. 5576) and `KTWP12` (l. 6237).

| Range              | Holds                                                                                                                                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0x0000`-`0x0C7F`  | 200 records: record 0 (kept as read) and channel records 1-199 ([channel-record.md](channel-record.md))                                                                                                                                          |
| `0x0E00`, `0x0E80` | settings                                                                                                                                                                                              |
| `0x0F00`           | VFO                                                                                                                                                                                                   |
| `0x0F80`, `0x0FE0` | power-on message, static message                                                                                                                                                                      |
| `0x1000`-`0x1C7F`  | 200 name records (0 kept as read, 1-199 channel names)                                                                                                                                                                              |
| `0x2400`-`0x25FF`  | 5-tone                                                                                                                                                                                                |
| `0x2900`-`0x2AF7`  | DTMF                                                                                                                                                                                                  |
| `0x2D00` onward    | 2-tone                                                                                                                                                                                                |
| `0x3100`-`0x3FFF`  | never written by Studio (factory data, band block, fingerprint)                                                                                                                                       |
| `0x3D80`           | band block: eight 3-byte limits, one decimal digit per byte, MHz. `vhf` low `+0x00`, high `+0x03`; `vhf2` `+0x10`/`+0x13`; `uhf` `+0x20`/`+0x23`; `uhf2` `+0x30`/`+0x33`. ASCII model text at `+0x0A` |
| `0x3F70`           | fingerprint `WP3094`                                                                                                                                                                                  |
| `0x4000`           | image end                                                                                                                                                                                             |

## Band edges

Studio uses the primary VHF and UHF pairs (as CHIRP does). VHF accepts `low <= f < high`; UHF accepts
`low <= f <= high + 50 kHz` (CHIRP `valid_bands` l. 690-693). A band block with a digit above 9, VHF outside 100-200
MHz, UHF outside 300-600 MHz or `low >= high` is ignored and the defaults in [limits.md](limits.md) apply.

## Write roles

| Region                                 | Span              | Role          | Notes                                          |
| -------------------------------------- | ----------------- | ------------- | ---------------------------------------------- |
| Channel records                        | `0x0000`-`0x0C7F` | replaced      | records 1-199 of 16 bytes, from the build; record 0 is kept        |
| Settings, VFO, messages                | `0x0C80`-`0x0FFF` | kept          | As the pre-write read                          |
| Channel names                          | `0x1000`-`0x1C7F` | replaced      | names 1-199 of 16 bytes, from the build; name 0 is kept          |
| Signalling and unmapped                | `0x1C80`-`0x30FF` | kept          | As the pre-write read                          |
| Band limits, fingerprint, factory data | `0x3100`-`0x3FFF` | never written | Checked after Write against the pre-write read |

Check write compares what Write sent against a full read-back, and the never-written span against its pre-write
read, so a hardware run can prove the fence.
