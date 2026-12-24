# AT-D890UV (RadioFoundry) — capabilities

| Capability  | Support                                                                                                                    |
| ----------- | -------------------------------------------------------------------------------------------------------------------------- |
| DMR digital | Yes                                                                                                                        |
| Analogue FM | Yes                                                                                                                        |
| M17         | Yes. The channel stores a CAN and a destination; the radio sends the CAN on air and filters on it (firmware M6 and later). |

A firmware build without P25 parks conventional P25 channels. They tune, stay silent and refuse PTT. A build without dPMR does the same with dPMR channels, and Connect shows a note before a cable write.

### Frequency ranges

| Band (MHz) | Modes                         | TX  |
| ---------- | ----------------------------- | --- |
| 136–174    | FM, DMR, M17, NXDN, P25, dPMR | Yes |
| 400–480    | FM, DMR, M17, NXDN, P25, dPMR | Yes |

## On the radio, not written by Studio

- **YSF** channels: the build stores them (kind 103); Studio's RadioFoundry encoder does not write them, so they are dropped with the usual "stores FM, DMR, M17, NXDN, P25 and dPMR only" note.
- **AM airband** (108–136 MHz) and **broadcast FM** (76–108 MHz) receive: the radio derives both from the frequency of an FM channel and stores nothing extra. Studio drops `am` channels, and writes an FM channel at 118 MHz with an out-of-band warning.
- AES, DMR Tier III and trunking: built into the firmware; Studio does not model them, so existing records of those kinds are dropped on write, as on every RadioFoundry board.

Satellite keps: over the debug link when the build has satellite tracking on; see [RadioFoundry satellite keps](../../radiofoundry/satellite-keps.md).

## Write only

The target has one egress, Web Serial. No codeplug file is offered. The codec profile exists only so the cable write can resolve the board and the power ladder. The Backup card (a read-only capture of the radio) is present as on every RadioFoundry board.
