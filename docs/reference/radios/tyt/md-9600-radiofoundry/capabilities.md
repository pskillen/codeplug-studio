# MD-9600 (RadioFoundry) — capabilities

| Capability  | Support                                                                                                                    |
| ----------- | -------------------------------------------------------------------------------------------------------------------------- |
| DMR digital | Yes                                                                                                                        |
| Analogue FM | Yes                                                                                                                        |
| M17         | Yes. The channel stores a CAN and a destination; the radio sends the CAN on air and filters on it (firmware M6 and later). |

A firmware build without P25 parks conventional P25 channels. They tune, stay silent and refuse PTT. A build without dPMR does the same with dPMR channels, and one without YSF with YSF channels; Connect shows a note before a cable write. The radio transmits YSF only once it has a YSF callsign: see [YSF channels](../../../export-formats/radiofoundry/README.md#ysf-channels). The default build for this radio leaves dPMR out.

### Frequency ranges (Studio eligibility)

| Band (MHz) | Modes                              | TX  |
| ---------- | ---------------------------------- | --- |
| 136–174    | FM, DMR, M17, NXDN, P25, dPMR, YSF | Yes |
| 400–480    | FM, DMR, M17, NXDN, P25, dPMR, YSF | Yes |

Satellite keps: over the debug link when the build has satellite tracking on; see [RadioFoundry satellite keps](../../radiofoundry/satellite-keps.md).

## Board revisions

One RadioFoundry image serves every MD-9600 revision. Upstream tested V1–V3 on the bench; V4 was never run on hardware. One V4A/V5 report noted DMR transmit dropping out. The radio detects a V4A/V5 board itself and asks nothing. It cannot tell V1–V3 from V4, so on those it does not transmit until the revision is set under Settings → Advanced → Hardware → Board revision (receive works meanwhile; the installers normally set it). Studio does not read or set the revision.

Studio's bench radio: not yet recorded.
