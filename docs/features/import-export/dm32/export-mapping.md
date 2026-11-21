# DM32 export mapping

Product-level overview of how Codeplug Studio projects **library + build** into Baofeng DM-32UV CPS CSV files.

**Wire tables:** [docs/reference/export-formats/dm32/](../../../reference/export-formats/dm32/README.md)  
**Code:** `src/core/import-export/formats/dm32/`

## Input

- **`AssembledBuild`** — export projection from `assemble(build, library)` (channels, zones, contacts, talk groups, RX lists with wire names and overrides).
- **`LibrarySlice`** — raw library entities for RX-list member expansion (`expandMultiTalkGroupMemberWireRows`).
- **`CpsExportOptions`** — export-time name shortening, TG abbreviation, profile override.

## Output files

| File               | Source                                                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `Channels.csv`     | Expanded channel rows (RX-list fan-out; optional scratch companion; `expandModes: false`)                                                 |
| `Zones.csv`        | Assembled zones; member names match expanded channel wire names                                                                           |
| `Talkgroups.csv`   | Assembled talk groups with profile name limits                                                                                            |
| `Contacts.csv`     | Digital contacts — `city`/`state`/`country`/`remarks` → City/Province/Country/Remark; Type=`Private Call`; Alert Call=`0`; Repeater empty |
| `RXGroupLists.csv` | Assembled RX group lists                                                                                                                  |
| `DTMFContacts.csv` | Analog contacts                                                                                                                           |
| `Scan.csv`         | Zone-derived scan synthesis ([#129](https://github.com/pskillen/codeplug-studio/issues/129)) when enabled                                    |

Talk groups and contacts are written as DMR only. A talk group or contact with no DMR mode (NXDN, P25, M17) is left out, with one warning, and RX lists lose those members. A [contact with several modes](../../library/README.md#contacts-with-several-modes) is written once, with its DMR ID. The cable write does the same.

## Expansion rules (DM32-specific)

| Option                       | Value   | Effect                                                                                       |
| ---------------------------- | ------- | -------------------------------------------------------------------------------------------- |
| `expandModes`                | `false` | Multi-mode channels stay on one row (`Fixed Analog` / `Fixed Digital`)                       |
| `expandRxGroupLists`         | `true`  | One channel row per RX-list member                                                           |
| `exportScratchChannels`      | `true`  | One scratch companion per expanded repeater ([export-projections.md](export-projections.md)) |
| `skipExpandWhenTxContactSet` | `true`  | Skip fan-out when channel has both TX contact and RX list                                    |
| Non-expandable lists         | `ALL`   | Native CPS list — no fan-out                                                                 |

## Documented loss

- `DMR-ID.csv` — not exported; channel `DMR ID` column uses profile default label.
- Scan import — export may emit `Scan.csv`; import deferred to Phase 5b.

## Related

- [dm32/README.md](README.md) — feature hub
- [name-shortening.md](../name-shortening.md) — wire name pipeline
