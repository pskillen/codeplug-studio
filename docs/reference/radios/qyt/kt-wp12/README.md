# QYT KT-WP12

Mobile (vehicle) radio, FM only, 200 channels, 7-character channel names, 25 W High / 5 W Low. Studio talks to it over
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
