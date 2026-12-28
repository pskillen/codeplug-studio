# DM-32UV — contacts, zones, and lists

Organisation and contact banks for binary codeplug memory. Caps for file adapters stay in [limits.md](limits.md); this page is wire geometry for adapter [#638](https://github.com/pskillen/codeplug-studio/issues/638).

**Hub:** [README.md](README.md) · **Memory:** [memory-layout.md](memory-layout.md)

Cite: NeonPlug `structures.ts`, `protocol.ts`, `constants.ts`.

> **Serial vs qDMR:** This page describes the **serial sparse map** used by NeonPlug and Studio Web Serial. qDMR’s virtual image reuses many metadata prefixes but different payloads — see [memory-layout.md — Two memory worlds](memory-layout.md#two-memory-worlds). Do not “fix” Studio Write from qDMR contact-bank tables.

## Contacts (address book) — V-frame `0x0F`

Separate from config-range metadata `0x0F` (RX groups).

| Fact           | Value                                                                          |
| -------------- | ------------------------------------------------------------------------------ |
| Range source   | V-frame `0x0F` (start/end + capacity heuristics)                               |
| Capacity hint  | V-frame `0x10` (3-byte or 4-byte little-endian count) or firmware L01 fallback |
| Entry size     | **`0x5C` (92)** bytes                                                          |
| First block    | 16-byte header; entries from `0x10`; ~44 contacts                              |
| Later blocks   | Entries from `0x00`; 44 per 4KB                                                |
| Empty sentinel | Name byte `0x00` or `0xFF`                                                     |

**Read (Web Serial):** clone download **skips** the digital address-book bank — it is not needed for the hydration stash (channels / zones / scan / TG / RX / settings). Connect still records V-frame `0x0F`/`0x10` range metadata. A count-based fold helper remains on the protocol (`foldContactBankIntoDownloadCache`) for a future contacts Read; do **not** walk V-frame start→end (L01 end near `0xFFF000` caused ~3464-block runaways).

| World                  | Contact storage                             | Record size                       |
| ---------------------- | ------------------------------------------- | --------------------------------- |
| **Serial** (this page) | V-frame `0x0F` address-book blocks          | **92** bytes (`0x5C`) per entry   |
| **qDMR virtual**       | Metadata prefix `0x44` at virtual `0x44000` | **24** bytes per `ContactElement` |

Studio Web Serial encodes the **serial** address book only.

### Contact entry (`0x5C`)

| Offset        | Field    | Notes    |
| ------------- | -------- | -------- |
| `0x00`–`0x0F` | Name     | 16 ASCII |
| `0x10`–`0x13` | DMR ID   | u32 LE   |
| `0x14`–`0x1B` | Callsign | 8 bytes  |
| `0x1C`–`0x2B` | City     | 16 ASCII |
| `0x2C`–`0x3B` | Province | 16 ASCII |
| `0x3C`–`0x4B` | Country  | 16 ASCII |
| `0x4C`–`0x5B` | Remark   | 16 ASCII |

**Studio Web Serial (#667, #685, [#1220](https://github.com/pskillen/codeplug-studio/issues/1220)):** Write **allocates** `ceil(n/44)` 4KB blocks from V-frame `0x0F` `contactsBase` (capped at `CONTACT_BANK_MAX_BLOCKS`) and includes those addresses in upload — clone **Read still skips** the bank (H6). A huge L01 `contactsEnd` is **not** treated as a clear/read span. Analog / DTMF contacts are **not** encoded — they stay as on the radio; use CPS / NeonPlug file egress to change them. RadioID directory and library privates share this bank; operator radio IDs stay metadata `0x67`.

## Talk groups — metadata `0x44` (+ quick access `0x0B`)

Talk-group cardinality is metadata **`0x44`** plus metadata **`0x0B`** (u16 LE at bytes 0–1). Max **800** ([limits.md](limits.md)).

| Fact           | Value                                                                                                                                                                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Data block     | Metadata **`0x44`**                                                                                                                                                                                                                                    |
| Cardinality    | Metadata **`0x44`** payload, plus metadata **`0x0B`** bytes 0–1                                                                                                                                                                                        |
| Max            | **800** ([limits.md](limits.md))                                                                                                                                                                                                                       |
| Related        | Metadata **`0x0B`** holds quick-access / sorted TG index tables                                                                                                                                                                                        |
| Entry stride   | **24** bytes: flag, 16-byte name, NUL, 3-byte LE DMR ID, call type (3 private, 4 group, 5 all), two reserved bytes. The first entry is preceded by one `0x00` header byte, so it spans 25 bytes and entry _n_ (one-based) starts at `1 + (n - 1) * 24` |
| One page holds | **170** entries (`floor(4095 / 24)` after the header). Tags `0x45`-`0x48` exist and are read raw; their payload layout is not established, so one page never shows the whole list. Not verified on hardware                                            |

NeonPlug `parseQuickContacts`: variable packed entries (flag + 16-char name + 3-byte DMR ID + call type). First entry may skip a leading `0x00` header byte. Prefer NeonPlug encode/parse behaviour over inventing a new packing.

| World                          | Metadata `0x44` meaning                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------- |
| **Serial** (NeonPlug / Studio) | **Talk groups** — this section                                                        |
| **qDMR virtual**               | **Contact bank** at `0x44000` — different structure; not authoritative for Web Serial |

TX-contact indices (`0x42`/`0x43`) point into the **serial** talk-group list (`0` = none).

## Analogue (DTMF) contacts — metadata `0x06`

A different bank from the V-frame `0x0F` address book above. Byte **`+0x1FF`** is the count of 32-byte analogue (DTMF) contacts that start at **`+0x200`**. It is not the talk-group count. NeonPlug names this byte `CONFIG_TG_COUNTER`; firmware reads it as the analogue contact count.

**Studio Web Serial Write** does not change `+0x1FF` and does not encode these records. The page is retain-only (echoed from Read). Use CPS / NeonPlug file egress to edit them.

## TX contact — metadata `0x42` / `0x43`

| Block  | Scope                                                                      |
| ------ | -------------------------------------------------------------------------- |
| `0x42` | Channels 1–2047 — 2 bytes/channel; offset `(ch − 1) × 2`                   |
| `0x43` | Channels 2048+ — offset `(ch & 0x7FF) × 2`; VFO A `0x0FFA`; VFO B `0x0FFC` |

### 2-byte entry

| Bits           | Meaning                   |
| -------------- | ------------------------- |
| Byte0 bits 7–4 | TG index high (bits 11–8) |
| Byte0 bit 0    | Digital flag              |
| Byte1          | TG index low (bits 7–0)   |

12-bit index into talk-group list (`0` = none).

## Zones — metadata `0x5c`

| Fact             | Value                                                                                                                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entry size       | **145** bytes                                                                                                                                                                                                             |
| Start offset     | **16** in first block                                                                                                                                                                                                     |
| Per-block approx | `(4096 − 16) / 145 ≈ 28`                                                                                                                                                                                                  |
| Name             | **16** bytes at +0 (`NAME_LENGTH_CHANNEL_ZONE_CONTACT_TG` in `src/core/radios/baofeng/dm-32uv/limits.ts`). Shorter names are NUL-terminated and the rest of bytes 0–15 stay `0xFF`. A 16-character name fills bytes 0–15. |
| Members          | Count at +16; u16 LE channel numbers from +17; max **64**; unused member bytes stay `0xFF`                                                                                                                                |

Further zone pages are tags `0x5D`–`0x64` in tag order; the page range is in [memory-layout.md](memory-layout.md).

### First-block header (bytes 0–15)

VFO A/B selected zone and channel indices live in the **zone bank** first block header (not settings `0x04`). Offsets cite qDMR `ZoneBankElement`; wire values are **1-based** (`0` = unset).

| Offset | Field                    |
| ------ | ------------------------ |
| `0x00` | Zone count (first block) |
| `0x01` | Channel index A          |
| `0x03` | Channel index B          |
| `0x05` | Zone index A             |
| `0x07` | Zone index B             |

**Studio Web Serial Write:** bytes 1–15 are preserved from the last Read bag, then **sanitized** — if a retained index exceeds the projected zone or channel count after a shrink, it is clamped to `1` (or cleared to `0` when the count is zero). Prevents radio UI hang when stale header values reference removed zones/channels ([#708](https://github.com/pskillen/codeplug-studio/issues/708)).

**Studio Web Serial Write (zone records):** zone blocks are filled `0xFF` then rewritten from projection; shrinking the zone list clears prior zone records. Unused zone slots in each block are explicit `0xFF` empty records (byte 16 must not remain `0xFF` — firmware may treat that as 255 members). Do **not** write a `0x0000` terminator after the last zone (NeonPlug pads with `0xFF` only).

## Scan lists — metadata `0x11`

| Fact         | Value                                  |
| ------------ | -------------------------------------- |
| Entry size   | **57** bytes                           |
| Count        | Byte at `0x00`                         |
| Entry offset | `(57 × N) − 56` for list `N` (1-based) |
| Max lists    | **32** bank / **32** channel-FK        |
| Max members  | **15** named channels                  |

**Studio Web Serial Write:** zone-derived scan lists are rewritten from projection; the block is **`0xFF`-filled** (NeonPlug `writeAllData` parity), then slots after the projected count are **vacant-cleared** (`+0x00` name, `+0x0B` member count `0x00`) so firmware does not treat `0xFF` at `+0x0B` as 255 members (zone vacant-slot parity). A non-empty list stores `+0x0B` as named members + 1 (the implicit current channel; at most 16). An empty projected list stays `0`. Named members stay u16 LE at `+0x1A` (at most 15); the extra count is not a 16th stored member. Write replaces the scan-list block, so the scan settings are always Studio's own and none is copied from the radio, priority channels included: PTT during a scan transmits on the channel last heard, the scan waits 5 s after a signal ends, and there is no priority or designated channel. Each exporting zone gets a `{zone} Scan` carrier channel prepended to the zone; the list does not name it as its transmit channel. Channel-record `scanListId` is bits 5–0 (`0` = none, ids **1–32**) — Studio caps addressable zone-derived lists at 32. **Members** stay `scanListId` 0 on the channel record; only **scan carriers** carry the zone list FK.

### 57-byte entry (summary)

| Offset  | Field                                                                                                                        |
| ------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `+0x00` | Name (11)                                                                                                                    |
| `+0x0B` | Named members + 1 for a non-empty list (implicit current channel, max 16). Empty projected lists and vacant slots stay **0** |
| `+0x0C` | High nibble: channel PTT transmits on during a scan. Low nibble: CTC/DCS detection. Studio writes `0x13`                     |
| `+0x0D` | Hang time, the wait after a signal ends, in units of 0.5 s. Studio writes **10** (5 s)                                       |
| `+0x0E` | Priority types; how the two are packed is not established. `0` = none, which Studio writes                                   |
| `+0x0F` | Designated transmit channel (u16 LE channel number, `0` = none). Studio writes `0`                                           |
| `+0x11` | Priority channel 1 (u16 LE channel number, `0` = none). Studio writes `0`                                                    |
| `+0x13` | Priority channel 2 (u16 LE channel number, `0` = none). Studio writes `0`                                                    |
| `+0x15` | Bit 1: Talkback. Studio writes `0`                                                                                           |
| `+0x1A` | Channel list (30 bytes, u16 LE, max 15)                                                                                      |

| Nibble | High: PTT during a scan transmits on  | Low: channels whose CTCSS/DCS must match |
| ------ | ------------------------------------- | ---------------------------------------- |
| `0`    | The channel the scan was started from | None (not detected)                      |
| `1`    | The channel last heard                | Non-priority channels                    |
| `2`    | The designated channel at `+0x0F`     | Priority channels                        |
| `3`    | —                                     | All (detected)                           |

These fields were checked against the stock firmware, not on a radio. The channel numbers are plain, with no offset. NeonPlug's encoder uses another layout here, which Studio copied until this was corrected: a list Studio wrote before then has `+0x0C` = `0x08` or `0x04`, a hang time of 25 s, and its own `… Scan` channel, less 2, as priority channel 1. The radio transmits on the channel the scan was started from with such a list. Writing the radio again replaces it.

A receive-only channel refuses PTT during a scan too: the radio does not fall back to another channel. So with "channel last heard", each channel's own transmit setting decides. Before the scan has heard anything, PTT probably uses the channel the scan was started from (not confirmed).

The Memory and Compare tabs of the [radio debug page](../../../../features/radio-debug/README.md) show these fields decoded, and a nibble with no known meaning as its number.

## RX groups — metadata `0x0F`

**Not** V-frame `0x0F`.

| Fact       | Value                                         |
| ---------- | --------------------------------------------- |
| Entry size | **109** (`0x6D`)                              |
| Header     | Bitmask u32 LE at `0x00`; entries from `0x11` |
| Max groups | **32** (bitmask width)                        |
| Name       | 11 bytes at entry `+0x00`                     |
| Members    | Up to 32 × 3-byte LE DMR IDs from `+0x0B`     |

### Per-member timeslot store

MM9PDY firmware only (baofeng-dm32-firmware#69). Stock firmware ignores the tail, and the stock target leaves it `0xFF`. Offsets are relative to the page start.

| Offset             | Size      | Content                                                                                                                                                        |
| ------------------ | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `+0xDFC`           | 4         | Marker `54 53 01 00`                                                                                                                                           |
| `+0xE00 + (g-1)*8` | 8 / group | 2 bits per member by record position (0..31, empty positions included): member i is byte `i>>2`, bits `2*(i&3)+1..2*(i&3)`. `01` TS1, `10` TS2, `00`/`11` none |
| `+0xF00 + (g-1)`   | 1 / group | `0xA5` XOR the group's 96 member bytes (record `+0x0B..+0x6A`)                                                                                                 |

The firmware uses a group's slots only when the marker and that group's check match. Studio writes the store only when a member has an override.

### Step keys (settings `0x04`)

MM9PDY independent talk groups step with key-function codes 20 (TG Prev; CPS "Previous Record") and 21 (TG Next; CPS "Next Record"). Studio's optional `assignMm9pdyStepKeys` sets P1 short (`+0x8D`) to 20 and P2 short (`+0x8F`) to 21.

## DMR radio IDs — metadata `0x67`

| Fact         | Value                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Count        | Byte at `0x00` (max **250**)                                                                                                                                                                                                                                                                                                                                                                                              |
| Entries from | `0x10`                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Entry size   | **16** bytes                                                                                                                                                                                                                                                                                                                                                                                                              |
| Channel ref  | Channel byte `0x2B` is 0-based index; `0xFF` = none — Web Serial Write builds the bank from the library's [Digital IDs](../../../../features/library/README.md#digital-ids): the **default DMR ID first** (when there is one), then the distinct IDs channels choose, in channel order ([#687](https://github.com/pskillen/codeplug-studio/issues/687), [#1444](https://github.com/pskillen/codeplug-studio/issues/1444)) |

An empty or non-positive projection leaves the discovered block untouched ([#1291](https://github.com/pskillen/codeplug-studio/issues/1291)). A projection with any ID still replaces the whole page from the default DMR ID and the IDs channels choose. With a default every channel (analogue too) points at an entry, so no channel is left on `0xFF`: a channel with no ID makes the radio refuse to transmit ([#1445](https://github.com/pskillen/codeplug-studio/issues/1445)). With no default the list and indices are as before (a channel on Default stays `0xFF`). Hand-entered IDs that are not on a channel are dropped on that non-empty Write; merge-by-id is not this path.

## Related

- [channel-record.md](channel-record.md) · [memory-layout.md](memory-layout.md) · [settings.md](settings.md)
- CSV cross-check: [export-formats/dm32](../../../export-formats/dm32/README.md)
