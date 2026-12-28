# QYT KT-WP12 (MM9PDY firmware)

The KT-WP12 running the MM9PDY firmware: a complete replacement firmware with its own memory format and its own cable
protocol. To Studio it is a separate radio type beside the [stock KT-WP12](../kt-wp12/README.md), and nothing is shared
between the two.

> **Nothing here has been tested on a radio.** Every test runs against a fake radio and a synthetic memory image. The
> type is hidden on the production site unless [developer mode](../../../../features/developer-mode/README.md) is on.

| Job                       | State                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------- |
| Read into library         | Built: channels and zones                                                               |
| Backup                    | Built: all 16 KB, read twice and compared, whatever the memory holds                    |
| Write                     | Built: the whole codeplug, read back and compared. Hidden on production                 |
| Restore                   | Built: a full backup of this very radio. Hidden on production                           |
| Allow transmitting        | Built: the calibration check, against a backup of this very radio. Hidden on production |
| Updating the firmware     | Not offered                                                                             |
| CHIRP CSV, other CPS file | None. The cable is the only way in and out                                              |

## Pages

| Page                                 | Holds                                                         |
| ------------------------------------ | ------------------------------------------------------------- |
| [limits.md](limits.md)               | Channels, zones, names, bands, power                          |
| [protocol.md](protocol.md)           | Cable protocol 1: frames, commands, statuses, the write fence |
| [settings.md](settings.md)           | Settings and transmit ranges, and whose a load sends          |
| [memory-layout.md](memory-layout.md) | Memory format 1.0, byte by byte                               |

## What Studio models

- **Channels:** frequencies, tones (CTCSS, DCS normal and inverted), power, narrow or wide FM, receive only, busy
  lock, the scan flag, name. Slot N is the radio's channel N.
- **Zones:** up to 16. A channel may be in several or in none. The radio stores membership on the channel, so a zone has
  no order of its own: its channels run in channel-number order.
- **Scanning:** scanning a zone visits that zone's channels which have the scan flag. There is one flag per channel,
  shared by all its zones, so the build has **Zones** and a **Scan list** page but no scan choice per zone (traits
  `ZoneGrouping`, `ZoneAsScanList`, `PerChannelScanFlag`; not `ZoneScanSet`).

Read into library leaves out FM presets, DTMF memories, radio settings and transmit ranges, and says so. A backup has
all of them, and the build's [Radio settings page](../../../../features/radio-read-write/kt-wp12-mm9pdy-radio-settings.md)
reads the settings and ranges. Busy lock is read whether the radio locks on a busy channel or on tone. Studio has only the first, so the
read notes name the channels that had the second.

## From a build to the radio's channels

`src/app/services/radioIoKtWp12Mm9pdyProjection.ts`. Everything that doesn't fit is named in a warning.

- A channel is left out when it has no FM mode, when its receive frequency is outside the bands, or when its number is
  above 256. It takes no number and drops out of its zones.
- A channel with more modes than FM is written as FM.
- A zone with no channel left is left out, and so are zones after the sixteenth. The channels of such a zone are still
  written.
- Names are cut to 16 characters (zones 12) and reduced to the characters the radio has.
- Each channel gets one scan flag, from its scan choice in the build.
- **Forbid transmit and busy lock** come from the build, the channel or the library's defaults, in Studio's usual order.
  Busy lock is written as the radio's lock on a busy channel.

## When the radio's memory isn't a finished MM9PDY codeplug

A backup works on any memory. Read into library explains instead of importing when the memory is empty, still holds the
stock firmware's channels, holds a load that never finished, or is in a format version Studio doesn't know. A single
damaged channel or zone name is skipped and named in the read notes; the rest is read.

## Writing

A write is one whole load: every channel, zone, FM preset and DTMF memory, and the settings. Studio reads the memory
twice first, and what it finds decides the way in.

| Memory                               | Write                                                                                   |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| A complete MM9PDY codeplug           | Goes ahead. A backup is offered                                                         |
| A load that never finished           | Goes ahead and overwrites what is left of it. Review says so. A backup is offered       |
| Blank, or not an MM9PDY codeplug     | Only with a saved backup, the user's word that it is saved, and that it may be replaced |
| Another version of the memory format | The same. Studio reads nothing out of it                                                |
| Switched off, or not answering       | Refused                                                                                 |
| Still being read by the radio        | Studio waits up to 10 s, then refuses                                                   |

That backup is also what [puts the old data back](#restoring-a-backup) and what
[transmitting](#allowing-the-radio-to-transmit) needs.

| Part                                 | Over a memory of ours, finished or not                                                 | Over anything else                         |
| ------------------------------------ | -------------------------------------------------------------------------------------- | ------------------------------------------ |
| Channels and zones                   | From the build                                                                         | From the build                             |
| FM presets and DTMF memories         | The radio's own. A damaged one is left out and named                                   | Empty                                      |
| Settings and transmit ranges         | The build's if it has any, or the radio's own if a good copy is there, or the defaults | The build's if it has any, or the defaults |
| Calibration, identity, trims, header | Never sent                                                                             | Never sent                                 |

- **Review** always stops a write to this radio. It lists channels and zones left out and why, names shortened,
  frequencies that go to the radio's nearest step, and channels that will only receive because their transmit frequency
  is outside the transmit ranges. It says [whose settings go](settings.md#whose-settings-a-load-sends) and lists each
  change to the radio's, transmit ranges first.
- **Just before the load** Studio asks the radio about itself again and reads all of its memory again. If either differs
  from what Review was made from, it stops and sends nothing. The working state, which the radio writes by itself, may
  differ over a memory of ours.
- **After the load** it reads the memory once more and calls the write a success only if everything matches, and nothing
  outside the load has changed but [what the radio writes by itself](protocol.md#the-read-back).
- **A load that stops part-way** leaves a radio that receives with its defaults and refuses to transmit. Connect and
  write again to finish it. No backup has to be saved for that.
- **After Cancel**, or a cable that comes out, the message says how far it had got: nothing was sent, the radio had not
  begun, the load isn't finished, Studio can't tell whether it finished, or it finished and wasn't read back.
- **A write doesn't change whether the radio may transmit.** A radio whose calibration check was never done still
  receives only. Review and Done both say how the check stands.

## Restoring a backup

On the build's Backup / Restore page, under **Use a saved backup**, apart from the Restore of the other radios. It has
never been tried on a real radio, and the page says so.

**Which backups count.** A Studio backup zip with all 16 KB in it, read over the cable, that passes its own checksum and
length checks. It may come from this radio type or from the [stock type](../kt-wp12/README.md). The stock type reads the
memory once, so a byte it misread below 3100 can't be noticed; Review says so. A partly read file or a debug capture doesn't count.

**Only the radio it came from.** Studio compares everything from 3100 up, where the calibration and identity are, with the
connected radio, in the same session, and the function that sends the frame checks that it did. Another radio's backup, or a radio
where that area is blank or can't be read, is refused, and there is no way round it.

1. Studio reads the radio twice and compares it with the file.
2. Review says what is replaced. Restore can be pressed once a fresh backup of what the radio holds now has been saved,
   and the user has said that it is saved and that the memory may be replaced. This goes for a second go too.
3. The radio asks "Restore a backup?". It asks for about half a minute. A no, or no answer, changes nothing.
4. Studio sends 0000 to 30FF, reads the radio back, and reports success only if it matches.

Calibration, identity and factory data are never written. A restore that is cut off leaves part of each memory in the
radio; Studio says so, and restoring the same backup again starts from the top and puts it right.

A backup from the stock firmware goes back exactly as it was, but the MM9PDY firmware can't use it: the radio receives with
its defaults and doesn't transmit until a codeplug is written, or the stock firmware is back on it. The same goes for a
backup of a blank or half loaded memory, or of another version of the format. Review says so before anything is agreed, by what
the file holds and not by the type that made it, and Done says it again.

## Allowing the radio to transmit

The radio transmits only while its calibration is the one it was approved with. After the first write, choose this radio's
saved backup and press **Allow transmitting** on the same page. Studio sends a checksum taken from the file, never the radio's
own. If the radio's calibration matches it, the radio asks "Allow transmit?" for about half a
minute, and afterwards Studio reports what the radio says.

| Check     | Means                                                                             |
| --------- | --------------------------------------------------------------------------------- |
| Not done  | Nobody has approved the calibration. The radio only receives                      |
| Good      | Transmitting is allowed, in the transmit ranges                                   |
| Differs   | The calibration has changed since it was approved. The radio only receives        |
| Blank     | There is no calibration to approve. The radio only receives                       |
| Not known | The radio holds no complete MM9PDY codeplug, so it receives only and does not say |

The radio also keeps to its own band limits, and answers "Out of range" outside them. If a VFO says "Set frequency", type a
frequency or pick a channel.

Studio shows the check after a backup, a read, a write, a restore and the check itself. Where Allow transmitting is hidden, no
screen points to it. If the calibration has changed since the
backup was made, Studio won't allow transmitting on it: a new backup would only record the changed calibration.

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

## Known gaps

- A build's settings last until the page is reloaded. They aren't saved in the project.
- Busy lock by tone isn't something Studio has: a build can only lock on a busy channel. Review names the radio's
  channels that have it now and lose it.
- Nothing has been tried on a radio: speeds and waiting times are estimates.

## Source files

`src/integrations/radio-io/radios/kt-wp12-mm9pdy/`: `frame.ts`, `commands.ts`, `link.ts` (the session), `writeFence.ts`,
`safetyBackup.ts` (the proof a replacing load or a restore needs), `savedBackup.ts` (which files count),
`restoreInterlock.ts` (only its own radio), `restore.ts`, `calibrationCheck.ts` (the check in words), `layout.ts`, `records.ts`, `blocks.ts`, `image.ts` (the memory
format), `settingsPlan.ts` and `loadImage.ts` (what a load sends), `protocol.ts`, `readIntoLibrary.ts` and `readSettings.ts` (the adapter). Review's part is in
`src/app/components/builds/RadioWriteStepper/ktWp12Mm9pdy/`, Restore and Allow transmitting in
`src/app/components/builds/KtWp12Mm9pdyRestore/`. The fake radio and the synthetic image are in the adapter's
`__fixtures__/`; calibration in them is made up.
