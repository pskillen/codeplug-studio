# AT-D890UV — talkgroup record

Per-slot talkgroup element for Anytone AT-D890UV (`encode_D890UV` / `decode_D890UV`). Stored at `TalkgroupData`. Slot `i` (0-based) is banked: 1000 strides of **`0xc8`**, then a pitch of **`0x80000`**. Studio encodes **`0xc8`** bytes per occupied slot. Stock and MM9PDY AT-D890UV share this address; RX-group members are still these bank indexes.

**Hub:** [README.md](README.md) · **Regions:** [memory-layout.md](memory-layout.md)

Cite: anytone-cps `Talkgroup::encode_D890UV` + `Constants::CALL_TYPE` — facts only; do not paste GPL sources.

## Geometry

| Fact             | Value                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Record size      | `0xc8` (200) bytes encode; CPS reads `0x80` (used fields fit)                                                                        |
| Stride           | `0xc8` inside a bank of 1000                                                                                                         |
| Bank pitch       | `0x80000` from bank n to bank n+1                                                                                                    |
| Max slots        | `TalkgroupSet` bitmap `0x4F0` bytes × 8 bits                                                                                         |
| Occupancy        | **Inverted** bitmap — bit **set** → slot **empty** ([memory-layout.md](memory-layout.md))                                            |
| Name storage     | Offset `0x6`, wide-char (UTF-16 LE). Studio writes `0x20` bytes, the CPS `0x24`; both are terminated (bytes `0x26`–`0x29` stay zero) |
| Name display cap | 16 chars (CSV / [limits.md](limits.md))                                                                                              |

## Address formula

Slot `i` (0-based) is banked the same way channels are: a fixed number of strides, then a pitch to the next bank. Stride `0xc8` applies inside a bank of 1000 slots. The next bank starts `0x80000` later. Index 999 stays in bank 0. Index 1000 is the first slot of bank 1, not `0x3a00000 + 1000 * 0xc8`.

```text
bankIndex     = i / 1000
indexInBank   = i % 1000
talkgroupAddr = 0x3a00000
              + (bankIndex * 0x80000)
              + (indexInBank * 0xc8)
```

| Index | Address     |
| ----- | ----------- |
| 0     | `0x3a00000` |
| 999   | `0x3a30c78` |
| 1000  | `0x3a80000` |

`0x3a00000 + 1000 * 0xc8` is `0x3a30d40`. That is the length of one digital-contact data block, not talkgroup slot 1000. Ten banks of 1000 slots end at index 9999 (`0x3eb0c78`), still below `TalkgroupOrder` (`0x3f00000`). The writable window stays `[TalkgroupData, TalkgroupOrder)`.

Sparse serial/cache I/O uses a **16-aligned span** covering each banked slot because odd indices are not 16-aligned themselves. See [memory-layout.md](memory-layout.md).

## TalkgroupSet bitmap

| Item     | Value                                   |
| -------- | --------------------------------------- |
| Base     | `0x3980000`                             |
| Size     | `0x4F0` bytes                           |
| Sense    | Bit **set** → slot **empty** (inverted) |
| Indexing | Slot `n` → byte `n // 8`, bit `n % 8`   |

## Field offsets (encode `0xc8`)

| Offset     | Field      | Encoding / notes                                                                                                                                             |
| ---------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `0x0`      | Call type  | `Private=0`, `Group=1`, `All=2` (anytone-cps `CALL_TYPE`)                                                                                                    |
| `0x1`      | Call alert | Bit flags (defer detail until adapter needs them)                                                                                                            |
| `0x2–0x5`  | DMR ID     | BCD-as-hex: hex digit string parsed as **decimal** (no ×10 scale). Encode: `padStart(8)` of decimal `digitalId` → byte pairs. **Not** binary `toString(16)`. |
| `0x6–0x25` | Name       | Wide-char name (`0x20` bytes)                                                                                                                                |
| `0x2A`     | City       | `0x20` bytes wide-char; Studio caps 15 chars so a NUL fits `[I]`                                                                                             |
| `0x4A`     | Callsign   | `0x18` bytes wide-char; Studio caps 8 chars `[I]`                                                                                                            |
| `0x62`     | State      | `0x22` bytes wide-char; Studio caps 16 chars `[I]`                                                                                                           |
| `0x84`     | Country    | `0x22` bytes wide-char; Studio caps 16 chars `[I]`                                                                                                           |
| `0xA6`     | Remarks    | `0x22` bytes wide-char; Studio caps 16 chars `[I]`                                                                                                           |

The five extra fields are CPS encoder offsets from the firmware repository's talk-group record reference (marked `[I]` there: inferred from the CPS, which writes all `0xC8` bytes). Studio fills them only for private (contact) entries; a talk group with none leaves `0x26`–`0xC7` zero.

### DMR ID packing examples

| Decimal ID | Wire bytes (hex) | Wrong (binary BE)                     |
| ---------- | ---------------- | ------------------------------------- |
| 9          | `00 00 00 09`    | `00 00 00 09` (same for single digit) |
| 99         | `00 00 00 99`    | `00 00 00 63`                         |
| 23559      | `00 02 35 59`    | `00 00 5c 07`                         |

Same packing bridge as channel frequencies ([channel-record.md](channel-record.md)) but **without** the 10 Hz scale — use `encodeBcdAsHexU32` in `bcd.ts`.

### Call type enum

| Wire value | Meaning      |
| ---------- | ------------ |
| `0`        | Private call |
| `1`        | Group call   |
| `2`        | All call     |

Studio `RadioWriteProjection` carries NeonPlug quick-contact call types (`0x03` private, `0x04` group, `0x05` all) for DM-32. The AT-D890 adapter **remaps** those to Anytone `0/1/2` at encode time — never write NeonPlug `0x04` as group on D890 wire.

## Studio writes (Contacts list, #1433)

### With the codeplug

The talk-group list is the radio's **Contacts list**: the entries listed under Contacts and selectable as a channel TX contact or RX-group member. With Codeplug ticked Studio replaces the list with:

1. the build's talk groups as group calls (wire `1`), from index 1;
2. then the build's library contacts as private calls (wire `0`), with the five extra fields above.

Only DMR talk groups and contacts are written to this list, to RX-group members and to the ID database ([#1438](https://github.com/pskillen/codeplug-studio/issues/1438)). Entries with another `mode` (NXDN, TETRA, …) are skipped with one warning; a channel whose DMR TX contact is one of them is written with no TX contact. No NXDN bank is written. A contact with several modes is written here with its DMR ID; with NXDN enabled on MM9PDY firmware the same contact also goes to the NXDN list with its NXDN ID.

Both share `TALK_GROUPS_MAX` (10,000). Talk groups take slots first; contacts past the cap are not written (a warning, and a channel that calls one gets no TX contact). A contact with DMR ID 0 gets no slot and leaves no gap. Channel TX contact (`+0x14`) and RX-group members point at these indices. The same ID as a group and as a private call gives two order keys one apart, so both stay in the order table.

The separate DMR contact DB (the **ID database**, `DigitalContact*`) is written only when the Write's Contacts part is ticked. The firmware names a caller from that DB first and the talk-group list second, so a private ID in both is harmless.

### Library contacts without the codeplug

With Digital contacts ticked (source Contacts or Both) and Codeplug not, Studio adds to the list the radio has (`contactListMerge.ts`):

- Talk groups, all-calls and records of an unknown call type stay byte for byte. No record moves and none is removed, so every channel, VFO and RX group still points at the same one.
- A private record with the DMR ID of a library contact gets its name, city, callsign, state, country and remark. Every record with that ID is updated. A field the library leaves empty stays as it is on the radio, and so do the other bytes of the record.
- New contacts go after the last used slot, in library order. They fill the gaps before it, lowest first, only when there is no room after it. Studio does not look at what names a slot, so a channel or RX group that still names a deleted contact calls the new one in its slot. That can happen for a contact deleted at the very end of the list, and for any deleted contact once gaps are filled.
- Of two library contacts with one ID the first is used. Contacts that find no empty slot are left out. Review shows the counts and waits for **Write** before anything is sent.
- When a record is added, the occupied bitmap and order table are rebuilt from every record then on the radio. The position table keeps [the radio's own order](#talkgroup-position-table-0x3900000), with the new contacts last.

The upload reads the whole list again, and every erase unit it will change, before its first `W`. If the list no longer gives the counts Review showed, nothing is sent. Only blocks in those erase units are sent. The ID database is left alone with **Contacts** as the source, and written after the list with **Both**.

## TalkgroupOrder (`0x3f00000`)

Companion write rebuilt whenever the talkgroup bank is encoded (anytone-cps `writeTalkgroupData`). Studio mirrors this on Write. [Restore](backup-restore.md#restore-path) rebuilds it, and the position table, from the restored list.

Each entry is two little-endian u32s: the key, then the 0-based talkgroup index (`tg.index - 1`). Entries sort by unsigned key. After that sort, a later entry whose key equals the previous one is dropped. An odd entry count is followed by one `FF×8` pad. An even count has no pad.

The key is the four BCD ID bytes read as one big-endian integer, times 2, plus 1 only for a group call (`anytoneCallType & 1`). Private (`0`) and all-call (`2`) add 0, so they share a key for the same ID.

| Fact         | Value                                                                        |
| ------------ | ---------------------------------------------------------------------------- |
| Base         | `0x3f00000`                                                                  |
| Size         | 80,000 bytes (`0x13880`): 10,000 entries, one per slot, in one erase unit    |
| Record shape | Sorted 8-byte pairs: **key** (u32 LE) + **index** (u32 LE, 0-based TG index) |
| Key          | BCD bytes as a big-endian integer, times 2, plus 1 for a group call          |
| Collision    | Private and all-call share a key; the later duplicate is dropped             |
| Padding      | Odd entry count: one `FF×8`. Even count: none                                |
| After that   | `FF` to the end of the table, so nothing of a longer older list stays        |

DMR ID `9` group at index 0 is `13 00 00 00  00 00 00 00` (key `0x13`). DMR ID `99` group at index 0 is `33 01 00 00  00 00 00 00` (key `0x133`). DMR ID `2351234` group at index 0 is `69 24 6A 04  00 00 00 00` (key `0x046A2469`). Private or all-call ID `9` is key `0x12`.

## Talkgroup position table (`0x3900000`)

The radio counts the talkgroup list by binary-searching this table for the boundary between a non-`0xFFFFFFFF` entry and `0xFFFFFFFF`. That boundary is the list count. Row `r` of the list then shows the record in the slot that entry `r` names, occupied or not. The order table above is not the list. The upper half at `0x3940000` is not written.

With the codeplug, Studio writes the identity the CPS writes. Entry `i` is u32 little-endian `i` for the `n` records just written, then `0xFFFFFFFF` through index `TALK_GROUPS_MAX - 1`.

`n` is the number of records this call writes (the same skips as the record encode: `digitalId <= 0`, index below 1). When those slots are not exactly `{0 .. n-1}`, `n` is one past the highest written slot, so every written slot sits in the prefix and a hole stays an identity entry. An empty write is `n = 0`, so entry 0 is `0xFFFFFFFF`.

| Fact       | Value                                                                  |
| ---------- | ---------------------------------------------------------------------- |
| Base       | `0x3900000` (`TalkgroupPosition`)                                      |
| Width      | `TALK_GROUPS_MAX` little-endian u32s                                   |
| Entry `i`  | u32 LE `i` while `i < n`; `0xFFFFFFFF` from `n` through the last index |
| List count | The `n` / `0xFFFFFFFF` boundary                                        |

[#1122](https://github.com/pskillen/codeplug-studio/issues/1122).

Library contacts without the codeplug, and [Restore](backup-restore.md#restore-path), work on a list that can have empty slots between its records. There every occupied slot gets one entry and no empty slot gets any (`contactListMerge.ts`):

1. The entries of the table as it is, in their order, up to the first `0xFFFFFFFF`. An entry that names an empty slot, or one already listed, is dropped. The table is the radio's own, or the backup's for Restore.
2. Occupied slots that table does not name, lowest first. A blank or unusable table therefore gives the slots in order.
3. New contacts, in library order.
4. `0xFFFFFFFF` to the end of the table.

## Studio module

`src/integrations/radio-io/radios/at-d890uv/talkGroupCodec.ts` — `encodeAtD890TalkgroupRecord` (incl. the private-entry text fields; caps in `contactFieldCaps.ts`), `encodeTalkgroupsIntoAtD890Image` (records, bitmap, order table, and position table), `encodeAtD890TalkgroupOrder`. The projection that appends contacts after talk groups is `buildTalkGroupsAndRx` in `src/app/services/radioIoWriteProjection.ts`.

## Related

- [#721](https://github.com/pskillen/codeplug-studio/issues/721) — BCD ID + call-type fix
- [#717](https://github.com/pskillen/codeplug-studio/issues/717) — channel BCD (same packing class with ×10)
- [#725](https://github.com/pskillen/codeplug-studio/issues/725) — TalkgroupOrder rebuild on Write
- [#1122](https://github.com/pskillen/codeplug-studio/issues/1122) — position table is the talkgroup list count
- [#1433](https://github.com/pskillen/codeplug-studio/issues/1433) — library contacts written to the Contacts list as private entries
