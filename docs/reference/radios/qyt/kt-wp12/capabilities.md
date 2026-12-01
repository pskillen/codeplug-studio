# QYT KT-WP12 capabilities

What Studio models for the KT-WP12 today. Numbers come from [limits.md](limits.md); the wire layout is in
[channel-record.md](channel-record.md) and [memory-layout.md](memory-layout.md).

| Area              | Studio                                                                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Target            | One target, **QYT KT-WP12 / Anysecu WP-9900** (the WP-9900 is a joined label on the same radio, not its own target)                                                  |
| Modes             | FM only. DMR, AM and digital channels are hidden from the build                                                                                                      |
| Organisation      | Flat memory list with a per-channel scan flag. No zones, no scan lists                                                                                               |
| Channels          | 199 (memories 1-199), each with a name of up to 7 characters                                                                                                         |
| Power             | Two steps: High (100 %, 25 W) and Low (20 %, 5 W)                                                                                                                    |
| Bands             | 136-174 MHz and 400-480 MHz until Studio has read the radio's own band block, then the radio's own limits                                                            |
| Web Serial        | Read, Backup, Read into library, Write and Restore (bench-written on the owner's radio, 2026-12-02)                                                                  |
| Read into library | Channels become FM channels. Not carried: busy channel lockout, PTT ID mode and signal code, optional signalling, speaker mute, scramble and the unnamed record bits |

Model ids the descriptor answers to: `QYT KT-WP12`, `KT-WP12`, `Anysecu WP-9900`, `WP-9900`. A WP-9900 identifies as a
KT-WP12; it has not been bench-tested.

## RX-only channels

Studio writes an RX-only channel with TX frequency `FF FF FF FF` (the same as CHIRP `duplex=off`). The owner's radio
still transmits on such a channel: the stock firmware appears not to honour TX inhibit. This is a radio limitation,
accepted (G29); do not rely on it to keep a channel receive-only.

## CHIRP CSV

Egress `chirp-kt-wp12` writes a CHIRP Generic CSV; Studio slot N is written as `Location` N: CHIRP's Location N is the radio's channel N, matching the display. Export loses everything CHIRP CSV already loses (`txPermit`, squelch mode, `DTCS-R` / `TSQL-R`, comments; see [channels.md](../../../export-formats/chirp/channels.md)) plus the per-channel extras CHIRP keeps outside the Generic CSV: BCL, PTT-ID, signal code, optional signalling, speaker mute and scramble.

## Related

- [backup-restore.md](backup-restore.md)
- [protocol.md](protocol.md)
