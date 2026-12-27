# DM-1701 (RadioFoundry) — capabilities

## RF / modes

| Capability  | Support                                                                                                                    |
| ----------- | -------------------------------------------------------------------------------------------------------------------------- |
| DMR digital | Yes                                                                                                                        |
| Analogue FM | Yes                                                                                                                        |
| M17         | Yes. The channel stores a CAN and a destination; the radio sends the CAN on air and filters on it (firmware M6 and later). |
| NXDN        | Yes. A conventional NXDN channel is a receive-only DMR stand-in plus a kind tag; see the RadioFoundry NXDN notes.          |

Studio writes FM, conventional DMR, M17, conventional NXDN, conventional P25, dPMR and YSF to this radio. Multi-mode channels get one record per mode (`-F`, `-D`, `-NX`, `-M17`, `-P25`, `-DP`, `-Y`).

A firmware build without P25 parks conventional P25 channels. They tune, stay silent and refuse PTT. A build without dPMR does the same with dPMR channels, and one without YSF with YSF channels; Connect shows a note before a cable write. The radio transmits YSF only once it has a YSF callsign: see [YSF channels](../../../export-formats/radiofoundry/README.md#ysf-channels).

### Frequency ranges (Studio eligibility)

| Band (MHz) | Modes                              | TX  |
| ---------- | ---------------------------------- | --- |
| 136–174    | FM, DMR, M17, NXDN, P25, dPMR, YSF | Yes |
| 400–480    | FM, DMR, M17, NXDN, P25, dPMR, YSF | Yes |

Source: [limits.md](limits.md) and `src/core/radio-targets/rfCapabilities.ts`.

Satellite keps: over the debug link when the build has satellite tracking on; see [RadioFoundry satellite keps](../../radiofoundry/satellite-keps.md).

## Related

- [limits.md](limits.md) · [RadioFoundry firmware limits](../../radiofoundry/limits.md)
