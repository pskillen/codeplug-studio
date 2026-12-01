# QYT KT-WP12 clone protocol

Facts from CHIRP `chirp/drivers/btech.py` at `75918bed` (cited, not copied). Framing code:
`src/integrations/radio-io/kit/codecs/btechClone.ts`; radio module: `src/integrations/radio-io/radios/btech-family/`.

| What              | Fact                                                                               | CHIRP                                     |
| ----------------- | ---------------------------------------------------------------------------------- | ----------------------------------------- |
| Line              | 9600 baud 8N1; every read timeout 1.5 s                                            | `_do_ident` l. 420-431; `STIMEOUT` l. 143 |
| Enter             | discard received bytes, send the 8-byte magic `55 20 18 11 02 FF DC 02`            | `MSTRING_KTWP12` l. 332                   |
| Ident             | read 50 bytes; byte 0 must be `0x06`; ASCII `WP3094` must occur anywhere in the 50 | l. 436-458; `KTWP12_fp` l. 300            |
| Settle            | wait 100 ms after a good ident                                                     | l. 462                                    |
| Read frame        | 5 bytes: `06 53 addr_hi addr_lo 40`                                                | `_make_frame` l. 382, `_download` l. 497  |
| Read reply        | 69 bytes: ACK (`0x06` or `0x05`), `58 addr_hi addr_lo 40`, 64 data bytes           | `_recv` l. 391-417                        |
| Read loop         | `0x0000`, `0x0040`, ... `0x3FC0`: 256 blocks, image `0x4000` bytes                 | `MEM_SIZE`, `BLOCK_SIZE` l. 41-42         |
| Read end          | one bare `0x06`; the radio sends nothing back                                      | l. 514                                    |
| Image fingerprint | `WP3094` at image `0x3F70`                                                         | mem format `#seekto 0x3F70`               |

A short read, a bad ACK, or a header whose command, address or length differ is an error naming the block
(`0x%04x`). Neither CHIRP nor Studio retries. Every download and every upload is preceded by exactly one ident;
`connect` with a handshake counts as the ident for the next operation.

Wire time for a Read: 256 blocks x about 74 bytes at 9600 baud, roughly 20 s.

## Write

Later.
