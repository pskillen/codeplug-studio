# QYT KT-WP12 (MM9PDY firmware)

The KT-WP12 running the MM9PDY firmware: a complete replacement firmware with its own memory format and its own cable
protocol. To Studio it is a separate radio type beside the [stock KT-WP12](../kt-wp12/README.md), and nothing is shared
between the two.

> **Nothing here has been tested on a radio.** Every test runs against a fake radio and a synthetic memory image. The
> type is hidden on the production site unless [developer mode](../../../../features/developer-mode/README.md) is on.

| Job                       | State                                                                     |
| ------------------------- | ------------------------------------------------------------------------- |
| Read into library         | Built: channels and zones                                                 |
| Backup                    | Built: all 16 KB, read twice and compared, whatever the memory holds      |
| Write                     | Not built. Export says "Studio can't write to this radio's firmware yet." |
| Restore                   | Not offered: the firmware refuses it for now                              |
| Calibration check         | Not offered: the firmware refuses it for now                              |
| Updating the firmware     | Not offered                                                               |
| CHIRP CSV, other CPS file | None. The cable is the only way in and out                                |

## Pages

| Page                                 | Holds                                                         |
| ------------------------------------ | ------------------------------------------------------------- |
| [limits.md](limits.md)               | Channels, zones, names, bands, power                          |
| [protocol.md](protocol.md)           | Cable protocol 1: frames, commands, statuses, the write fence |
| [memory-layout.md](memory-layout.md) | Memory format 1.0, byte by byte                               |

## What Studio models

- **Channels:** frequencies, tones (CTCSS, DCS normal and inverted), power, narrow or wide FM, receive only, the scan
  flag, name. Slot N is the radio's channel N.
- **Zones:** up to 16. A channel may be in several or in none. The radio stores membership on the channel, so a zone has
  no order of its own: its channels run in channel-number order.
- **Scanning:** scanning a zone visits that zone's channels which have the scan flag. There is one flag per channel,
  shared by all its zones, so the build has **Zones** and a **Scan list** page but no scan choice per zone (traits
  `ZoneGrouping`, `ZoneAsScanList`, `PerChannelScanFlag`; not `ZoneScanSet`).

Read into library leaves out busy lock, FM presets, DTMF memories, radio settings and transmit ranges, and says so. A
backup has all of them.

## From a build to the radio's channels

`src/app/services/radioIoKtWp12Mm9pdyProjection.ts`. Everything that doesn't fit is named in a warning.

- A channel is left out when it has no FM mode, when its receive frequency is outside the bands, or when its number is
  above 256. It takes no number and drops out of its zones.
- A channel with more modes than FM is written as FM.
- A zone with no channel left is left out, and so are zones after the sixteenth. The channels of such a zone are still
  written.
- Names are cut to 16 characters (zones 12) and reduced to the characters the radio has.
- Each channel gets one scan flag, from its scan choice in the build.

## When the radio's memory isn't a finished MM9PDY codeplug

A backup works on any memory. Read into library explains instead of importing when the memory is empty, still holds the
stock firmware's channels, holds a load that never finished, or is in a format version Studio doesn't know. A single
damaged channel or zone name is skipped and named in the read notes; the rest is read.

## The wrong radio type

Choosing the stock type for a radio with this firmware, or this type for a stock radio, is an easy mistake. Studio never
tries the other protocol: the choice stays the user's.

| Chosen type | Firmware in the radio | What Studio says                                                                      |
| ----------- | --------------------- | ------------------------------------------------------------------------------------- |
| MM9PDY      | stock                 | No answer: the radio may be off, the cable out, or it may not run the MM9PDY firmware |
| stock       | MM9PDY                | No answer: if it runs the MM9PDY firmware, choose that radio type (*)                 |

(*) Only where the MM9PDY type is offered. Where it is hidden, as on production, the message is a plain time-out.

What the wrong frames may do to the radio is in
[protocol.md](protocol.md#frames-that-reach-the-other-firmware).

## Source files

`src/integrations/radio-io/radios/kt-wp12-mm9pdy/`: `frame.ts`, `commands.ts`, `link.ts` (the session), `writeFence.ts`,
`layout.ts`, `records.ts`, `blocks.ts`, `image.ts` (the memory format), `protocol.ts` and `readIntoLibrary.ts` (the
adapter). The fake radio and the synthetic image are in its `__fixtures__/`; calibration in them is made up.
