# Multi-mode channels: which records a radio gets

A library channel can hold several modes (FM, DMR, NXDN, M17, P25, dPMR, YSF). A radio holds a channel as one **record**, and what a
record can hold differs by radio. Studio has one rule per radio target for this, in core
(`src/core/import-export/channelExpansion/targetChannelRows.ts`). The Channels preview, every file export, every
cable write and the Write dialog's Review, Done and Build-check counts all read it, so they cannot disagree.

Modes a radio cannot hold at all never reach the rule: the build leaves them off the channel, and every export and
every cable write says so as an **info** note (not a problem), for example "Skipping 3 channel(s) with unsupported
mode(s)" or "mode P25 was dropped".

## The rules

| Rule                           | Radios                                                  | A record holds                | What a library channel becomes                                                                                                   |
| ------------------------------ | ------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| One record per channel, FM     | UV-5R Mini, UV-21, RT95 (every firmware)                | FM                            | The FM half only                                                                                                                 |
| FM+DMR on one record           | DM-32UV (stock and MM9PDY)                              | FM, or FM and DMR             | One record; the channel's main mode transmits (Fixed Analog or Fixed Digital), the same on CSV, NeonPlug and cable               |
| FM+DMR with talk-group fan-out | DM-32UV stock, AT-D890UV stock                          | FM, or FM and DMR             | One record, or one per talk group in the RX list plus a scratch copy                                                             |
| One record per mode            | OpenGD77 (DM-1701, MD-9600), RadioFoundry (every board) | One mode                      | One record per mode: `-F`, `-D`, and on RadioFoundry `-NX`, `-M17`, `-P25`, `-DP` and `-Y`. One mode only: no suffix                   |
| DMR or NXDN, never both        | AT-D890UV MM9PDY                                        | FM, FM and DMR, or NXDN alone | A channel with DMR and NXDN becomes `-D` and `-NX`; FM stays with the `-D` record. FM and NXDN without DMR become `-F` and `-NX` |

**Talk-group copies on the AT-D890UV stock are digital-first.** A channel with FM and DMR whose main mode is FM
still gets talk-group copies that transmit digital (`D+A TX D`), so each copy sends on its talk group. The scratch
copy and plain channels keep the main mode.

**The AT-D890UV MM9PDY split follows the radio.** NXDN is written only while the radio reports NXDN switched on. With it
off, a DMR+NXDN channel is one DMR record and the NXDN half is left out. With it on, an NXDN record holds NXDN alone
(the radio's NXDN channels are digital only), and every digital record is marked DMR or NXDN for the dual-mode firmware;
see [AT-D890UV NXDN](../../reference/radios/anytone/at-d890uv/nxdn.md#digital-mode-marker-0x7f).

RadioFoundry writes one conventional P25 record for each P25 profile. In a multi-mode channel, that record gets the `-P25` suffix. A dPMR profile is written the same way, with `-DP`, and a YSF profile with `-Y`.

## One list, four places

- **Channels preview:** the rows are the target's records, with the names and override keys the export uses
  (`-D`, `-NX`; a one-mode channel has no suffix).
- **File export:** the format writes those records.
- **Cable write:** the same records become the radio's channels, and zone and scan-list members use their slot
  numbers.
- **Write dialog:** Review, Done and the Build checks count those records, so a Hotspot with DMR, NXDN and M17 on a
  RadioFoundry board is three channels, not one.

Format specifics: [OpenGD77](../../reference/export-formats/opengd77/multi-mode.md),
[DM32](../../reference/export-formats/dm32/multi-mode.md),
[RadioFoundry](../../reference/export-formats/radiofoundry/README.md),
[AT-D890UV NXDN](../../reference/radios/anytone/at-d890uv/nxdn.md).
