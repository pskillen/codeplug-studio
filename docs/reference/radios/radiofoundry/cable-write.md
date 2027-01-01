# RadioFoundry cable write

What a cable write sends and refuses, for every board running RadioFoundry. Each board's page gives its transport numbers and its ID-directory size: see [limits](limits.md) and the per-board pages it links. Firmware identity: [firmware.md](firmware.md).

## Digital contacts

The **Digital contacts** tick chooses Contacts, ID directory, or Both. What happens to the radio's contact table depends on both ticks, because channels, RX lists and the VFOs point into it by slot number:

| Ticked                                   | Contact table                                                                                                                   | Everything else                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Codeplug, with Contacts or Both          | Replaced by the build's talk groups and contacts                                                                                | Codeplug written; Both also writes the DMR ID database         |
| Codeplug alone, or with ID directory     | [Fitted](#codeplug-without-library-contacts): the build's talk groups and the contacts it uses, beside the radio's own contacts | Codeplug written; ID directory also writes the DMR ID database |
| Digital contacts alone, Contacts or Both | [Merged](#contacts-without-the-codeplug): contacts are added and updated                                                        | Nothing else is sent, except the DMR ID database for Both      |
| Digital contacts alone, ID directory     | Not sent                                                                                                                        | Only the DMR ID database is sent                               |

The DMR ID database has header `Id`, format `N` and 27-byte records sorted by DMR ID, at image `0x50000` (256 KB). Rows past that continue at image `0xD8000` and stop at the board's image end. Studio sends image offsets, never the physical base.

Rows that do not fit before the board's image end are dropped with a warning. The voice-prompt area, and the gap between the codeplug image and `0xD8000`, are not written. A codeplug-only write leaves `0x50000` and `0xD8000` unowned. An empty chosen source does not claim that contacts will be written.

### Codeplug without library contacts

Studio reads the contact table, the RX lists and the VFOs, then places the build beside what is there:

- Library contacts that no channel or RX list uses are not sent.
- A record the radio already has keeps its slot (a private contact keeps the name it has on the radio too), and each channel and RX list is written with the slots its contacts really have. Talk groups can therefore be in another order than after a Write with Contacts ticked; Review then says so and waits for **Write**. It also waits when a kept contact has another name in the library.
- The radio's private contacts stay, and so does every record a VFO calls or hears through its RX list. Its other talk groups are replaced, as before.
- When the table is too full, the radio's own private contacts are removed from the highest slot down, never one a VFO uses. Review counts them and waits for **Write**. If there is still no room, the Write stops before anything is sent.

### Contacts without the codeplug

A library contact whose ID is on the radio gets its name updated in place; the rest of its record stays. A new one takes the lowest empty slot that no channel, RX list or VFO on the radio names, because whatever names a slot calls the contact in it. Slots that are named are used last. Nothing is removed. Contacts that do not fit are left out. Review always shows the counts and waits for **Write**. Talk groups, all-calls, channels, zones, RX lists, settings, channel tags and APRS are not sent. The [firmware gate](#contacts-made-on-the-radio) for M17 contacts applies here too.

## Contacts made on the radio

The contact table is always read before a write. This is what a Write with **Codeplug** and **Contacts** (or Both) ticked keeps; the other choices are [above](#digital-contacts).

| On the radio                                                               | After a cable write                                                                                                                                 |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| A contact of a kind Studio does not know (type byte bit 7 set, not M17)    | Kept byte for byte. In its own slot when the write leaves that slot empty; otherwise moved to the next empty slot. Lost only when the table is full |
| An M17 contact, and the codeplug writes no M17 contact                     | Kept, the same way                                                                                                                                  |
| An M17 contact, and the codeplug writes M17 contacts                       | Replaced: the codeplug's M17 contacts are the list. Review says so. To keep one made on the radio, read the radio into the library first            |
| A DMR, P25 or NXDN contact (group, private, all-call) Studio did not write | Replaced, as before                                                                                                                                 |

Nothing on the radio points at a contact of a kind by slot number, so moving one is safe. Studio cannot tell an M17 contact made on the radio from one it wrote last time and has since deleted from the library, which is why the codeplug's list wins when it has one.

**Firmware gate.** M17 contact records are written only to a radio whose VERSION `features=` lists `M17_CONTACTS`. On any other radio, including one that reports no VERSION, those slots are written empty and the Connect pre-flight shows **M17 contacts: not in this build: left out** with an info note. An older firmware would read such a slot as empty and could reuse it.

## Written slots

A cable write replaces every byte of a channel, zone, contact, talk group, or RX-list slot it writes. The radio read is not a source for those bytes, except for the contacts kept as [above](#contacts-made-on-the-radio).

During download, block checksums (**Block checksums** progress) run before any block read. On a write pre-read, a block the armed source owns in full is compared to the radio by CRC instead of being read. The blocks of the contact table are the exception: they are always read.

The radio keeps working while Review is open, so **Write** asks for the codeplug's checksums again before the session with the radio begins. A block that changed is read again and the write is planned again on it. The radio's own contacts added or renamed in the meantime stay that way, and so do moved VFOs. What you ticked still replaces what is there. If that changes what Review said about contacts, the Write stops with nothing sent, and the next try counts again.

- A channel that is in use is all 56 bytes. Unmodelled fields are zero, which means: TX timeout follows the radio-wide timeout, SFR is off, beep is on, power saving is on, the channel is not roaming or out of band, VOX and talkaround are off, the vendor power and squelch bits are clear, channel byte 0x2D is 0, talker-alias APRS bits are clear, flag 2 holds only the timeslot, STE is off, and the VFO offset and step are zero. The text bit of talker alias still follows the library. Byte 0x2D is the OpenGD77 APRS index. This firmware does not read it, so the channel report slot is not stored there.
- An unused channel record is not written. The in-use bitmap is owned and cleared, and a clear bit means that record is empty.
- The zone bitmap and every zone record are owned. An unused zone slot is the zeroed empty record.
- Every contact slot is owned. Talk groups, private contacts and M17 contacts share the table. An unused slot is `0xFF` throughout, the empty record, unless it takes a contact kept from the radio. A slot after the last written contact does not keep a numeric contact that used to be there. This is the Write with library contacts; the other ticks [fit or merge](#digital-contacts) the table instead.
- The RX-list length table is owned and zeroed. 0 means unused. The firmware does not read a list record whose length byte is 0, so that record is not written. A list with members is replaced in full.

## APRS

### Destination

With **Codeplug** selected, Studio chooses the first private slot with a whole Target DMR ID from 1 to 16,776,415, in library order. Empty and group slots cannot supply it. Channel assignments, slot timeslots and the contact list do not select a destination. The radio sends private reports on its active DMR channel. TX on/off, interval, position source and Send via stay on the radio. Channel byte `0x2D` stays zero.

VERSION must list both `APRS` and `DMR`. Missing support or no usable ID leaves the key alone. `APRS_CPS` describes record layout only. Older builds can ignore an unknown key, which may take effect after an upgrade. Studio sets `0x0011` as a whole four-byte little-endian scalar, including explicit 310999. Removing the key would leave the radio’s own copy in force and a non-default value could return at startup. An explicit key continues to override later firmware defaults. Studio warns about a selected 5057 because BrandMeister retired it, then writes it if the operator continues. Read does not import this key.

### Sender and comment

Codeplug writes own eight [APRS records](../../export-formats/radiofoundry/README.md) at `0x1588`, each 64 bytes. Preview and upload merge record 1 from the same read of block `0x1000`. The library supplies name and comment. An X in path 1 leaves the firmware’s current path in effect. Zero frequency leaves tuning alone. Records 2–8 are erased.

A live record starts with a name byte other than 00 or FF and ends in 52 41 or 53 41. Studio copies sender byte `+0x08` as the firmware decodes it, mapping values above 15 to zero. Without a library configuration Studio clears the record to FF except for that decoded sender and the original magic. The erased name keeps it empty. Repeated clears retain those bytes. A later write can recover a sender from this exact empty form when the byte is 0–15. With nothing to recover, a new configuration writes zero and the report asks the operator to check the SSID. A previous nonzero marker can make the radio apply zero.

**Digital contacts** without **Codeplug** sends no APRS records, channels or settings, whichever source is chosen, so the sender SSID and the destination stay as the radio had them. Keps alone do not write the codeplug.

## What is not written

- An address the serialiser does not own. The byte read from the radio stays. That includes general settings other than the callsign and the radio DMR ID, voice prompts, factory calibration, the settings ring (including the radio’s own copy of the destination, beacon interval and position source), the sector journal, and the native codeplug area. The DMR ID database stays unowned unless that source is selected.
- The settings area as owned bytes. The cable image leaves `0xE000` blank. Studio merges the radio's own sector instead of overlaying those bytes. A source that owns any byte of the area is refused before a frame goes out. See [Settings area](#settings-area) and [settings area](../../export-formats/radiofoundry/settings-area.md).
- Anything below the open-firmware image.

Studio does not speak the stock DM-32 programmer, and it does not speak the OpenGD77 `R` / `X` / `W` codec. If the radio does not answer the fast command, the write stops.

**Code:** `src/integrations/radio-io/radios/radiofoundry/`.

Hardware caps: [limits.md](limits.md).

## Guards

- **INFO layout.** Studio refuses the handshake when the block size, the EEPROM image size (`0x10000`) or the flash image start (`0x20000`) differ from the layout the codeplug file uses. The image end is the lower of INFO's and the board's, and that is the ID database ceiling.
- **Physical base.** INFO reports the physical base of the open-firmware image. Connect refuses a radio whose base differs from the chosen board's (`RadioFoundryBoardLimits.PHYSICAL_CODEPLUG_BASE`): it is a different radio, or the wrong build for it. This runs before VERSION is sent.
- **Board name.** After INFO and the base check, Studio reads VERSION and refuses a `board=` that is not one of the board's names. A missing VERSION carries on. See [firmware.md](firmware.md).
- **Planned blocks.** A write sends only blocks it planned: the served image blocks plus the ID-directory area-2 blocks the write owns. Any other address is refused before a frame goes out. A physical base that lies inside area 2 is therefore never sent unless it is a directory block this write owns.
- **Image range.** A block must be 4 KB aligned and inside EEPROM, flash, or ID-database area 2 up to the ceiling.
- **Settings area.** Block `0xE000` is sent only when the merge changes the sector. See [Settings area](#settings-area).

**Code:** `src/integrations/radio-io/radios/radiofoundry/`.

## Settings area

A write that supplies a radio-wide setting or owns the channel bitmap or a channel record merges the radio's settings sector. The read has to be from this write attempt: checksum-confirmed blank (`0xFF` with no READ) counts, and a block Studio filled in because it already owned every byte does not. Studio then:

- Merges the [APRS destination](#destination) when selected and supported, even without channel ownership.
- When writing channels, drops every channel-tag key and appends the tags for this codeplug. This includes conventional P25 tags. Switching a P25 channel to FM removes its old tag.
- Copies other keys, including tones, systems and keys, in their original order.
- Updates the first 10 bytes of `0x0A06` for the default M17 callsign, the first 10 of `0x0A67` for the default YSF callsign, the first 2 bytes of `0x0A04` for the default NXDN unit ID and the first 4 bytes of `0x0A02` for the default P25 unit ID when the codeplug supplies the corresponding record. Appended bytes stay. Without a supplied record, the radio keeps its value. When the codeplug has a YSF channel and no default YSF callsign, Review warns: a radio with no YSF callsign of its own refuses to transmit YSF.

Channel and bitmap blocks go out before the one settings block. If the merged sector matches the radio, that block is not sent; a second write of the same codeplug omits `0xE000`. A write that does not own the channel table does not touch channel-tag keys.

Refused before BEGIN, with nothing written:

- No fresh settings read for this attempt.
- The area version is newer than Studio merges.
- The merged records do not fit in the sector.
- The source owns any byte of `0xE000` (the merge is the only way that sector is written).

A BEGIN with no answer also leaves the flash as it was. Studio uses direct mode only, where BEGIN opens a session in the radio's RAM and a block is written at its END (RadioFoundry's `docs/spec/cps-fast.md`), so the error says nothing was saved. From the first BLOCK on, the radio may hold part of the write.

Connect does not stop the write when VERSION has no exact `M17` feature (`M17_PACKET` alone does not count, and neither does a missing VERSION). Connect shows an info note if the codeplug contains M17, NXDN, P25 or YSF channels and VERSION lacks the corresponding feature (`M17`, `NXDN`, `P25`, `YSF`). Those channels still write and will be parked on the radio. They tune and stay silent. dPMR has a check of its own, with two feature names: see _Firmware_ under [dPMR channels](../../export-formats/radiofoundry/README.md#dpmr-channels).

## Refusals

RadioFoundry answers a codeplug command with **status 7 (refused)** and a **reason byte** (see RadioFoundry `cps-fast.md` §6). Studio maps each reason to a plain sentence and attaches debug detail (`RadioIoError.debugText`: operation, status, reason name, INFO flags, whether storage is writable, board, and firmware build when VERSION was read).

| Reason | Name       | Studio error type    | Meaning (plain)                                                            |
| ------ | ---------- | -------------------- | -------------------------------------------------------------------------- |
| 1      | RANGE      | Interlock (no retry) | Write outside the radio’s allowed range.                                   |
| 2      | STORAGE    | Interlock (no retry) | Flash still holds another firmware’s settings (foreign region); see below. |
| 3      | NO_STAGING | Protocol             | Staged writes not available.                                               |
| 4      | STAGE_FULL | Protocol             | Staging area full.                                                         |
| 5      | STAGE_BUSY | Protocol             | Staging area busy.                                                         |
| 6      | STATE      | Protocol             | Radio not in a state that accepts the command.                             |
| 7      | CRC        | Protocol             | Block checksum mismatch.                                                   |
| 8      | STREAM     | Protocol             | Block data stream rejected.                                                |
| 9      | FLASH      | Interlock (no retry) | Flash cannot be written.                                                   |

**What Studio shows.** The user-facing message names the operation and reason (`RadioFoundry refused BEGIN (reason 2, STORAGE): …`). When debug text exists, the Write stepper shows a collapsible **Debug details** block and logs `[radio-write]` to the console. **Interlock** refusals (reasons 1, 2, and 9) do not offer **Reconnect, read & write** — retrying the same session cannot fix them.

**Settings storage at pre-flight.** At connect, CODEPLUG INFO **byte 1 bit 1** (`storage_ready`) is false for **none**, **foreign** and **no flash map** alike — only a STORAGE INFO (command `0x0F`, op 0, read-only) before the pre-write read tells Studio which case it is. Studio refuses there when storage is not writable. **Foreign** alone offers **Unlock storage…** in the Write stepper (Danger zone wizard; see [storage-claim.md](storage-claim.md)) or RadioFoundry's own tools. The upload-time backstop when INFO cannot distinguish the case uses a generic not-ready sentence.

The Debug capture reads with `readImageBlocks`: the same paced `readSums` (50 ms between SUMS requests) and CRC-checked `readBlock` as the write path's read, without the pre-write READ skip. It wraps the port in its own frame guard ([debug-capture.md](debug-capture.md)).

| STORAGE INFO outcome       | Operator message (summary)                                                      |
| -------------------------- | ------------------------------------------------------------------------------- |
| `foreign`                  | Flash still holds another firmware’s settings — claim storage, then write again |
| `none`                     | Storage did not start — power-cycle and try again                               |
| Status 4 (no map)          | Firmware has no storage map for this radio                                      |
| Unknown / no reply / other | Storage not ready; firmware cannot say why                                      |
