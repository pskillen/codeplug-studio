# Digital contacts (internal model)

Tier-2 reference for the vendor-neutral **`DigitalContact`** library entity — private digital-mode contacts (DMR, D-STAR, etc.), not talk groups or analog DTMF contacts. A contact is one station with one or more modes.

Format-specific wire mapping lives in per-format references under `docs/reference/export-formats/<format>/` (e.g. Anytone: [anytone/talk-groups.md](formats/anytone/talk-groups.md)).

## Fields

| Field       | Type                   | Semantics                                                                                                                           |
| ----------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `id`        | UUID                   | Internal FK — relationships use `id`, not `name` or callsign                                                                        |
| `modes`     | `DigitalChannelMode[]` | The modes the station can be called in: at least one, no repeats, in the order `dmr`, `dstar`, `ysf`, `p25`, `nxdn`, `m17`, `tetra` |
| `name`      | string                 | Display / export label (may mirror operator alias or directory full name)                                                           |
| `digitalId` | number                 | DMR ID, 1–16777215 (also the number of a TETRA contact). `0` when the contact has neither mode                                      |
| `p25Id`     | number, optional       | P25 unit ID, 1–16777214. Set when `modes` has `p25`                                                                                 |
| `nxdnId`    | number, optional       | NXDN unit ID, 1–65519. Set when `modes` has `nxdn`                                                                                  |
| `callsign`  | string                 | Amateur callsign when known; may differ from `name`. The address in M17 (and D-STAR, YSF)                                           |
| `city`      | string                 | City or locality                                                                                                                    |
| `state`     | string                 | State, province, or region                                                                                                          |
| `country`   | string                 | Country name                                                                                                                        |
| `remarks`   | string                 | Wire-oriented remarks (CPS Remarks column on some formats)                                                                          |
| `comment`   | string                 | Internal operator notes — not exported on all formats                                                                               |

All string metadata fields default to `''` when unset. Legacy library rows without address fields round-trip as empty strings.

## Modes

- Code reads the modes and IDs through `src/core/domain/digitalContactModes.ts` (`contactHasMode`, `contactIdForMode`), never the fields directly.
- **One-mode view.** A writer whose bank holds one mode gets `contactAsMode(contact, mode)`: the same `id`, `modes` cut to that mode and `digitalId` holding that mode's ID. A contact with DMR and NXDN therefore reaches a DMR bank with its DMR ID and an NXDN bank with its NXDN ID. The view is made at the export boundary and never stored.
- **References carry no mode.** A channel or RX list names a contact by `id`. Which ID is written follows the channel's mode.
- **Schema 32.** Before it, a contact had one `mode` and its ID in `digitalId`. `migrateLegacyDigitalContact` turns each old row into one contact with that one mode: a P25 ID moves to `p25Id`, an NXDN ID to `nxdnId`, and `digitalId` becomes `0` for those and for callsign modes. It runs in the IndexedDB upgrade and on native YAML import. Revision and `updatedAt` are kept. Nothing is merged.
- A talk group still has one `mode`.

## Boundaries

- **Library CRUD** — no format cardinality caps; unlimited contacts per project.
- **Export** — format adapters may truncate or warn on wire length; project from model fields, not stashed CPS cells.
- **Import** — remote directory data (e.g. RadioID.net) maps at the integration boundary; see [contact directories](../features/contact-directories/README.md).

## Related

- [library feature hub](../features/library/README.md)
- [callsigns.md](callsigns.md) — channel/repeater callsign conventions (separate from contact `callsign`)
