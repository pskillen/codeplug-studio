# QYT KT-WP12 (MM9PDY firmware) cable protocol

Protocol version 1. The code is in `src/integrations/radio-io/radios/kt-wp12-mm9pdy/`.

> **Not tested on a radio.** Times marked "about" are the firmware author's estimates.

## Line and frame

115200 baud, 8 data bits, no parity, 1 stop bit. Studio asks, the radio answers.

| Byte   | What                                                        |
| ------ | ----------------------------------------------------------- |
| 0, 1   | `C5 5C`                                                     |
| 2      | Type: the command. The answer has the same type plus 80 hex |
| 3      | Sequence number. Studio picks it, the answer repeats it     |
| 4      | Payload length, 0 to 128                                    |
| 5 …    | Payload                                                     |
| last 2 | CRC-16 (CCITT-FALSE) over type to payload, high byte first  |

- Numbers in a frame have the high byte first. Memory pages are copied as stored, low byte first.
- A frame goes out in one write. After a gap of 5 byte times (0.43 ms) inside a frame the radio drops it.
- A damaged or unknown frame gets no answer.
- Outside a session the radio sends a line of status text each second. It never holds the byte C5, and Studio skips
  everything up to `C5 5C`.

## Asking

1. HELLO opens the session. It may be repeated at any time.
2. One command at a time, each with the next sequence number. The first number is random.
3. No answer in 0.5 s: Studio sends the same frame again. The radio doesn't do a finished command twice; it repeats the
   answer. READ is simply done again.
4. 5 s without any answer: Studio gives up.
5. END closes the session. 5 s without a good frame closes it too.

The first byte of an answer is a status:

| Status | Means                                              | What Studio does          |
| ------ | -------------------------------------------------- | ------------------------- |
| 0      | Done                                               |                           |
| 1      | Busy                                               | Asks again for up to 10 s |
| 2      | Wrong payload length                               | Stops                     |
| 3      | Address or length not allowed                      | Stops                     |
| 4      | No session                                         | Stops                     |
| 5      | No load begun                                      | Stops                     |
| 6      | The memory isn't an MM9PDY codeplug, or is partial | Stops                     |
| 7      | The checksum differs                               | Stops                     |
| 8      | The data isn't valid                               | Stops                     |
| 9      | Refused at the radio                               | Stops                     |
| 10     | The radio is asking its user                       | Asks again for up to 90 s |
| 11     | Supply too low to write                            | Stops                     |
| 12     | The memory doesn't answer, or didn't read back     | Stops                     |
| 13     | Restore pages out of order                         | Stops                     |
| 14     | The calibration is blank                           | Stops                     |
| 15     | Switched off, or still reading its memory          | Asks again for up to 10 s |

Statuses 1, 10, 11 and 15 aren't the last word on a command: the same frame is tried again, not answered from memory.
Each kind of wait has its own time, so a long question at the radio doesn't use up the 10 s for "busy" after it. While the
radio is at work on a command it answers any other with 1, and the same frame with nothing until it is done.

After switch-on, after END and after a load the radio needs about 1 s to read its memory.

## Commands

Pages are 64 bytes at multiples of 64.

| Type (hex) | Command                   | Payload                                        | Studio                             |
| ---------- | ------------------------- | ---------------------------------------------- | ---------------------------------- |
| 01         | HELLO                     | none                                           | Sends it                           |
| 10         | READ                      | address 2, length 1 (1 to 64), in 0000 to 3FFF | Sends it                           |
| 11         | BEGIN                     | flags 1: bit 0 = replace what isn't ours       | Sends it in a load                 |
| 12         | WRITE                     | address 2, page 64                             | Sends it in a load                 |
| 13         | SETTINGS                  | the settings block, 128                        | Sends it in a load                 |
| 14         | COMMIT                    | CRC-32 4, title 16, time 4                     | Sends it in a load                 |
| 15         | RESTORE                   | address 2, page 64, in 0000 to 30FF, top down  | Sends it to put a backup back      |
| 16         | SEAL                      | CRC-32 4, over 3C00 to 3DFF of a saved backup  | Sends it for the calibration check |
| 17         | END                       | none                                           | Sends it                           |
| 40 to 4F   | Kept for firmware updates |                                                | Never sent                         |

### The answer to HELLO, 42 bytes

| Offset     | Size | What                                                                                                    |
| ---------- | ---- | ------------------------------------------------------------------------------------------------------- |
| 0          | 1    | Status, always 0                                                                                        |
| 1          | 1    | Protocol version, 1                                                                                     |
| 2          | 3    | Firmware version, as in 0.1.0                                                                           |
| 5          | 2    | Memory format the firmware knows: major, minor                                                          |
| 7          | 1    | Memory: 0 closed, 1 being read, 2 good, 3 blank, 4 unknown, 5 other version, 6 half loaded, 7 no answer |
| 8          | 1    | 1 = a load has begun in this session                                                                    |
| 9          | 1    | Calibration check: 0 none, 1 good, 2 differs, 3 the calibration is blank                                |
| 10         | 4    | CRC-32 of the calibration, as read at start-up                                                          |
| 14         | 1    | Largest payload, 128                                                                                    |
| 15         | 2    | Channels, 256                                                                                           |
| 17, 18     | 2    | Channel record size 32, name length 16                                                                  |
| 19, 20, 21 | 3    | Zones 16, FM presets 16, DTMF memories 8                                                                |
| 22         | 16   | Title of what is loaded                                                                                 |
| 38         | 4    | When it was written, Unix seconds                                                                       |

Offsets 9 to 13 count only when the memory is good, and 22 to 41 also when it is half loaded.

## Read and Backup

Studio reads all 256 pages, then reads them all again, and keeps the copy only if both are the same. If they differ it
keeps neither and says so. Read into library decodes the same copy.

## A load

1. **BEGIN** marks the memory "loading" and stops transmitting. If the memory is anything but good or half loaded, it
   needs flag bit 0, and a full 16 KB backup must be saved first. The radio can't check that one was.
2. **WRITE** all 140 pages of the tables: 0300 to 05FF and 1000 to 2FFF.
3. **SETTINGS.** Studio always sends them: the build's, the radio's own or the defaults
   ([whose](settings.md#whose-settings-a-load-sends)). The firmware would keep the old ones without it.
4. **COMMIT** with a title, the time, and the CRC-32 over 0300 to 05FF followed by 1000 to 2FFF. It takes about 0.9 s,
   longer than Studio waits before it asks again, so the same frame usually goes out twice.
5. **END:** the radio starts up from the new memory. Studio opens a new session, waits for that, and reads all of it
   back.

If anything stops in between, the radio receives with its defaults and refuses to transmit until a load is complete.

An answer can be lost. Once a BEGIN has gone unanswered, the radio may have marked its memory "loading", so Studio says it
may hold part of a load even if the radio refuses the same BEGIN afterwards. A COMMIT that went
unanswered may have finished the load, whatever the radio says to the same COMMIT afterwards: a radio that restarted has
forgotten the session, not the load. Studio then says it can't tell. Only "CRC differs" settles it: the load isn't
finished.

### The read-back

Studio compares all 16 KB, byte for byte, with what it sent and with the memory as it was before the load. Only these may
differ from before (`MAY_CHANGE` in `protocol.ts`):

| Area          | Why, and what is checked instead                                                         |
| ------------- | ---------------------------------------------------------------------------------------- |
| Header        | The radio writes it at BEGIN and COMMIT. HELLO must report the load's title and time     |
| Journal       | The radio's own                                                                          |
| Settings      | The radio picks the copy and numbers it. The good copy must say what was sent            |
| Tables        | They are the load. They must be what was sent, with a save the radio had pending applied |
| Working state | The radio writes it while it is on                                                       |

A load leaves the radio page alone, so a change there fails the read-back too.

People take longer over Review than the 5 s a session lasts. Studio lets it lapse, opens it again with HELLO, and proves
that it is the same radio and the same memory before BEGIN.

### The replace flag

`safetyBackup.ts` holds the proof, and `link.ts` checks it in the function that sends the frame. BEGIN goes out with
bit 0 set only when all of these hold; otherwise it throws before a byte is sent.

- The backup was made for this, over this connection, from a memory that is blank, unknown or of another version.
- It is all 16 KB, and two reads of it were the same.
- It was saved as a file, and that file, opened again, holds the same bytes. A save that failed or never ended doesn't
  count. A browser can't tell, so the user's word below matters.
- The user said that the file is saved, and that the memory may be replaced.
- HELLO's answer and the whole memory, read again just before, are the same as in the backup.

Over a memory that is good or half loaded Studio sends BEGIN without the flag. If the radio answers 6, Studio reports it
and never tries again with the flag.

## Putting a backup back

`restore.ts`. RESTORE needs no BEGIN. It alone may write anything from 0000 to 30FF, header and radio page included.

1. Read everything twice. Everything from 3100 up must be the file's ([its own radio only](#only-its-own-radio)). Save what
   the radio holds now as a file, and have the user agree to replace it.
2. HELLO, and read everything again: nothing may have changed. While the memory is good, the working state may.
3. **RESTORE** 196 pages from the top down: 30C0, 3080, and so on to 0000. The first one puts "Restore a backup?" on the
   radio. It answers 10 until its user has decided, and 9 for no. Studio asks again every 0.6 s for up to 90 s. One yes is
   good for the whole session. The page sent last may be sent once more; any other order is refused with 13.
4. **END**, then HELLO, and read everything back. 0000 to 30FF must be the file's, and the rest as it was before. If the
   radio now works from that memory, two things may differ: the working state, and an edit that the backup caught half-way,
   which the radio finishes.

**Cut off part-way**, the memory holds part of the backup and part of what was there. Restoring the same backup again
starts from the top and puts all of it right. A 9, or a first page that was refused, means that nothing was changed.

What the memory means afterwards is for HELLO to say. A backup from the stock firmware is not an MM9PDY codeplug: this
firmware then receives with its defaults and refuses to transmit until a codeplug is written.

## The calibration check

The radio transmits only while its calibration has the checksum it was approved with. SEAL asks for that approval.

1. HELLO. The memory must be good and the calibration not blank. If the check is good already, nothing is sent.
2. Read 3100 to 3FFF, which must be the file's.
3. **SEAL** with the CRC-32 of 3C00 to 3DFF **in the saved backup**, high byte first. If the radio's own is another, the
   answer is 7 and nobody is asked: the calibration has changed since that backup. Otherwise the radio shows "Allow
   transmit?" and answers 10 until its user has decided, and 9 for no. The calibration itself is never written.
4. **END**, then HELLO: what it says now is what Studio reports.

After a lost answer Studio can't tell whether the approval was stored. Connecting again shows it.

## The write fence

`writeFence.ts` checks every frame in the one function that writes to the port, whatever the firmware would refuse by
itself. It lets through HELLO, READ inside the 16 KB, BEGIN, WRITE to one of the 140 table pages, a good SETTINGS block,
COMMIT, RESTORE to one of the 196 pages from 0000 to 30C0, SEAL with one checksum, and END. Everything else throws before
a byte is sent. So Studio can't send a write at 3100 or above, where the calibration, identity and factory data are, nor
a firmware-update command. `writeFence.test.ts` has a refusal for each, and pins that no other file of the adapter writes
to the port.

### Only its own radio

RESTORE and SEAL go by a saved backup file, and only to the radio it came from. The same function refuses them, with no way
round, unless all of this holds (`restoreInterlock.ts`, `savedBackup.ts`):

- **The file is whole.** It is a full backup of a KT-WP12 that Studio read over a cable, made with this type or with the
  stock KT-WP12 type. Its parts cover all 16 KB once and match their checksums in the archive. Its calibration, and the
  whole part from 3100 up, aren't blank.
- **The radio is the file's.** Everything from 3100 up was read since the last HELLO, and is byte for byte the file's.
  Another radio on the cable needs a HELLO of its own, and that forgets what was read.
- **RESTORE:** the page is the file's at that address, and what the radio holds now was saved first, with the same proof as
  for [the replace flag](#the-replace-flag).
- **SEAL:** the checksum is the file's. What the radio reports about its calibration is never used.

An archive tool can change a file and give it new checksums. From 3100 up the radio itself shows that; below, nothing does.

## Frames that reach the other firmware

Nobody has tried either case on a radio. This is what can be said from the two protocols.

**This type, stock radio.** The stock radio listens at 9600 baud and wakes to an 8-byte magic
([stock protocol](../kt-wp12/protocol.md)). Studio never sends that magic from this type.

- When nothing answers, Studio has sent one kind of frame only: HELLO, 7 bytes, about ten times over 5 s. No WRITE can
  follow, because no session was opened.
- 7 bytes at 115200 baud last 0.6 ms, less than one character at 9600 baud (1 ms). The stock radio would see at most a
  stray character or a framing error each time, not the magic.
- **Unknown until a bench test:** what the stock firmware does with stray characters, in use or while it starts up, and
  whether opening the port does anything to it.

**Stock type, radio with this firmware.** Studio sends the stock magic at 9600 baud, and nothing more unless the right
50-byte answer comes.

- A frame needs `C5 5C`, a known type and a matching CRC-16. The magic holds none of that, and at the wrong speed it
  arrives as other bytes still. The radio should drop it.
- The radio's status text goes out at 115200 baud, so the stock type may receive garbage instead of silence. It then says
  that the radio didn't identify itself as a KT-WP12, and that message doesn't mention this firmware.
- **Unknown until a bench test:** that the radio really ignores it, and which of the two messages the user gets.

## Example frames

| What                             | Frame                                                                     |
| -------------------------------- | ------------------------------------------------------------------------- |
| HELLO                            | `c5 5c 01 01 00 c8 9d`                                                    |
| READ 16 bytes at 1000            | `c5 5c 10 02 03 10 00 10 9a 99`                                           |
| Its answer                       | `c5 5c 90 02 11 00 c0 85 23 c0 85 23 00 00 00 19 01 02 00 00 32 6d f6 30` |
| BEGIN over a memory that is ours | `c5 5c 11 03 01 00 83 b2`                                                 |
| Done                             | `c5 5c 91 03 01 00 5e 8a`                                                 |
| END                              | `c5 5c 17 06 00 a0 c9`                                                    |
| RESTORE answered no at the radio | `c5 5c 95 09 01 09 c2 93`                                                 |
