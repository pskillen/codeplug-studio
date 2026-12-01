# QYT KT-WP12

Mobile (vehicle) radio, FM only, 199 channels, 7-character channel names, 25 W High / 5 W Low. Studio talks to it over
Web Serial with the clone protocol that CHIRP calls the "BTech family" protocol (about 20 radios share it).

## Sources

- CHIRP `chirp/drivers/btech.py` at commit `75918bed`: classes `KTWP12` (l. 6237), `BTechColorWP` (l. 6207),
  `COLOR9900_MEM_FORMAT` (l. 5576), `BTechMobileCommon` (l. 598). CHIRP is GPL: Studio cites file and line and never
  copies its code. Its test images are real users' codeplugs and are never copied; every fixture is synthetic
  ([fixtures.md](fixtures.md)).
- The CHIRP CSV for this radio is a different thing from the clone image. The CSV is an export format; the image is
  what the radio holds.

## Anysecu WP-9900

In CHIRP the WP-9900 shares the KT-WP12's magic, fingerprint and memory format, so Studio treats it as the same radio
(and a WP-9900 identifies as a KT-WP12). It has **not been bench-tested on a WP-9900**.

## Pages

| Page                                   | Holds                                                            |
| -------------------------------------- | ---------------------------------------------------------------- |
| [capabilities.md](capabilities.md)     | What Studio models: target, modes, power, bands, what Read drops |
| [backup-restore.md](backup-restore.md) | The two backup regions and their roles; Restore not yet          |
| [limits.md](limits.md)                 | Channel count, name length, power, default bands                 |
| [protocol.md](protocol.md)             | Clone protocol: ident and Read                                   |
| [fixtures.md](fixtures.md)             | The synthetic image and fake radio used in tests                 |

## Cable and USB

Plug the USB end in before the radio end (and before powering the radio): a cable powered from the radio may not
enumerate. On Linux (Chrome, `ftdi_sio`) a read that meets the restart banner can leave the FTDI wedged; unplug both
ends of the cable to recover. On Windows two reads in a row worked.

## Slots

Studio slot N is channel record N is CHIRP memory N, for N = 1-199. Record 0 is outside Studio's slots: Write keeps
its bytes and name as the pre-write read found them, and Read into library does not import it
([limits.md](limits.md)).
