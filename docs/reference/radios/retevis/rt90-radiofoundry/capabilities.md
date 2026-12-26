# RT90 (RadioFoundry) — capabilities

| Capability  | Support                                                                                                                    |
| ----------- | -------------------------------------------------------------------------------------------------------------------------- |
| DMR digital | Yes                                                                                                                        |
| Analogue FM | Yes                                                                                                                        |
| M17         | Yes. The channel stores a CAN and a destination; the radio sends the CAN on air and filters on it (firmware M6 and later). |

A firmware build without P25 parks conventional P25 channels. They tune, stay silent and refuse PTT. A build without dPMR does the same with dPMR channels, and one without YSF with YSF channels; Connect shows a note before a cable write. The radio transmits YSF only once it has a YSF callsign: see [YSF channels](../../../export-formats/radiofoundry/README.md#ysf-channels). The default build for this radio leaves dPMR out.

### Frequency ranges

| Band (MHz) | Modes                              | TX  |
| ---------- | ---------------------------------- | --- |
| 136–174    | FM, DMR, M17, NXDN, P25, dPMR, YSF | Yes |
| 400–480    | FM, DMR, M17, NXDN, P25, dPMR, YSF | Yes |

Satellite keps: over the debug link when the build has satellite tracking on; see [RadioFoundry satellite keps](../../radiofoundry/satellite-keps.md).

## Board revisions

RT90 stock firmware identifies V5 boards; RadioFoundry also detects V4A/V5. One V4A/V5 report has DMR transmit dropping out. A V4A/V5 board is detected and asks nothing; a V1–V4 board that asks for its revision does not transmit until it is set under Settings → Advanced → Hardware → Board revision.
