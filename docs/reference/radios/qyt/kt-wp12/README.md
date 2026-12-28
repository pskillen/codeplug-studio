# QYT KT-WP12

Mobile (vehicle) radio, FM only, 199 channels, 7-character channel names, 25 W High / 5 W Low. Studio talks to it over
Web Serial with the clone protocol that CHIRP calls the "BTech family" protocol (about 20 radios share it).

This page is about the stock firmware. The same radio with the MM9PDY firmware is a separate type:
[kt-wp12-mm9pdy](../kt-wp12-mm9pdy/README.md).

## Sources

- CHIRP `chirp/drivers/btech.py` at commit `75918bed`: classes `KTWP12` (l. 6237), `BTechColorWP` (l. 6207),
  `COLOR9900_MEM_FORMAT` (l. 5576), `BTechMobileCommon` (l. 598). CHIRP is GPL: Studio cites file and line and never
  copies its code. Its test images are real users' codeplugs and are never copied; every fixture is synthetic
  ([fixtures.md](fixtures.md)).
- Studio also exports a CHIRP CSV (`chirp-kt-wp12`). The CHIRP CSV for this radio is a different thing from the clone image. The CSV is an export format; the image is
  what the radio holds.

## Anysecu WP-9900

In CHIRP the WP-9900 shares the KT-WP12's magic, fingerprint and memory format, so Studio treats it as the same radio
(and a WP-9900 identifies as a KT-WP12). It has **not been bench-tested on a WP-9900**.

## Pages

| Page                                   | Holds                                                            |
| -------------------------------------- | ---------------------------------------------------------------- |
| [capabilities.md](capabilities.md)     | What Studio models: target, modes, power, bands, what Read drops |
| [backup-restore.md](backup-restore.md) | The two backup regions and their roles; and Restore              |
| [limits.md](limits.md)                 | Channel count, name length, power, default bands                 |
| [protocol.md](protocol.md)             | Clone protocol: ident, Read, Write, the restart after a session  |
| [fixtures.md](fixtures.md)             | The synthetic image and fake radio used in tests                 |

## Cable and USB

Plug the USB end in before the radio end (and before powering the radio): a cable powered from the radio may not
enumerate. On Linux (Chrome, `ftdi_sio`) a read that meets the restart banner can leave the FTDI wedged; unplug both
ends of the cable to recover. On Windows two reads in a row worked.

## Slots

Studio slot N is channel record N is CHIRP memory N, for N = 1-199. Record 0 is outside Studio's slots: Write keeps
its bytes and name as the pre-write read found them, and Read into library does not import it
([limits.md](limits.md)).

## Bench results

The owner's radio, 2026-12-01 and 2026-12-02. Checks not listed here were not run.

| Check                       | Result                                                                                                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HW-1                        | Read and Backup work. CH001 is record 1 and record 0 is empty (slots 1-199, record 0 kept)                                                                                                        |
| HW-2                        | Write succeeds on Windows and on Ubuntu Chrome once Studio waits out the restart; the radio LCD shows "Write..."                                                                                  |
| Boot                        | The radio restarts after every clone session (about 5 s) and prints startup text. A magic sent during boot restarts it again; Studio waits at least 7 s, then 2 s of quiet, before the next ident |
| Linux                       | A second new connection soon after a session can wedge the FTDI (`ftdi_sio`) until both ends are unplugged. Plug the USB end in first                                                             |
| RX-only                     | A channel with TX frequency `FF FF FF FF` is written, but the radio still transmits on it: see [capabilities.md](capabilities.md)                                                                 |
| H3, H4, H5, H6, H8, H9, H11 | Not run                                                                                                                                                                                           |

Check write after a Write in the same connection waits out the restart too (an upload is a session end).
