# Channel modes

Canonical reference for channel mode labels, categories, UI pill colours, and form-field applicability. Implementation in `src/app/lib/channelModes.ts` must match this table.

## Categories

| Category  | Meaning                                                                     |
| --------- | --------------------------------------------------------------------------- |
| `analog`  | Analog voice modes — show RX/TX tone fields in the edit form                |
| `digital` | Digital voice modes — hide tone fields; DMR-only fields apply only to `dmr` |
| `other`   | Unknown or unclassified                                                     |
| `mesh`    | Display-only colour reserved for mesh nodes; never a channel mode           |

## Colour design

**One colour per mode.** Analog modes share a warm yellow family; digital modes use distinct hues so DMR, YSF, D-STAR, P25, NXDN, dPMR, M17, and Tetra are distinguishable at a glance.

## Mode table

| ID           | Label      | Category | Hex       | Mantine    |
| ------------ | ---------- | -------- | --------- | ---------- |
| `fm`         | FM         | analog   | `#f0c419` | `yellow.5` |
| `am`         | AM         | analog   | `#fab005` | `yellow.6` |
| `ssb`        | SSB        | analog   | `#fd7e14` | `orange.6` |
| `dmr`        | DMR        | digital  | `#e03131` | `red.7`    |
| `ysf`        | YSF        | digital  | `#339af0` | `blue.5`   |
| `dstar`      | D-STAR     | digital  | `#7950f2` | `violet.6` |
| `p25`        | P25        | digital  | `#12b886` | `teal.6`   |
| `nxdn`       | NXDN       | digital  | `#868e96` | `gray.6`   |
| `dpmr`       | dPMR       | digital  | `#4263eb` | `indigo.5` |
| `m17`        | M17        | digital  | `#20c997` | `teal.5`   |
| `tetra`      | Tetra      | digital  | `#6741d9` | `indigo.6` |
| `other`      | Other      | other    | `#9c36b5` | `grape.6`  |
| `meshtastic` | Meshtastic | mesh     | `#82c91e` | `lime.6`   |

`meshtastic` reserves a colour for Meshtastic nodes on **Nearby repeaters** map markers. It is not a library mode: mode filters and pickers leave it out, and a stored `meshtastic` mode normalises to `other`.

OpenGD77 `Channel Type` wire mapping (`Analogue` / `Digital` / passthrough): [opengd77/channels.md](formats/opengd77/channels.md).

## Form field applicability

| Field group                                                   | Applies when                                                                             |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| RX/TX tone, bandwidth, squelch                                | `isAnalogMode(mode)` — `fm`, `am`, `ssb`                                                 |
| SSB sideband (USB / LSB)                                      | `ssb` profile only — `ssbSideband` on `ChannelModeProfileAnalog`, not a separate mode id |
| Colour code, timeslot, DMR ID, contact, RX group list         | `isDmrMode(mode)` — `dmr` only                                                           |
| UR / RPT1 / RPT2 calls                                        | `dstar` profile only                                                                     |
| TX and RX DG-ID, PTT voice, WIRES-X DTMF ID                                        | `ysf` profile only                                                                       |
| RX/TX RAN, rate, Digital ID (unit ID), call, RX group list    | `nxdn` profile only                                                                      |
| Digital ID (DMR ID)                                           | `dmr` profile only; `ownDigitalIdId`, `null` = the default DMR ID                        |
| MCC, MNC, GSSI, color code, talk group ref                    | `tetra` profile only                                                                     |
| CAN, Play every CAN, destination, radio-wide default callsign | `m17` profile only. Find M17 under **More** in the channel editor.                       |
| (hidden) tones                                                | `isDigitalMode(mode)` — all digital modes                                                |

YSF, D-STAR, P25, NXDN, dPMR, M17, and Tetra are digital but may lack format-specific CPS columns for some adapters. OpenGD77 mode wire rules: [opengd77/channels.md](formats/opengd77/channels.md).

M17 uses a Channel Access Number from 0 to 15. The receiver can filter by matching CAN. Destinations include callsigns, reflector modules and broadcast. See the [M17 Protocol Specification](https://spec.m17project.org/files/M17_spec.pdf) and the [library editor guide](../features/library/channel-modes.md#access-call-listen-you).

## Multi-mode composition

A logical library channel carries zero or more `ChannelModeProfile` entries (e.g. FM + DMR sharing name and frequencies). Field applicability above applies **per profile**. Format-specific export rules (expand vs collapse) live in per-format reference docs — OpenGD77: [opengd77/multi-mode.md](formats/opengd77/multi-mode.md).

## Related

- [Display conventions](./styleguide/display.md)
- [Data model](../features/data-model/README.md)
- [library](../features/library/README.md)
