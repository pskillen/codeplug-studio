# Internal data model

Tier-1 reference for the vendor-neutral **library + radio build + egress** model. Wire-format mapping lives in `docs/reference/export-formats/<format>/` trees and import/export adapters — not here.

**Tracking:** Phase 1 [#4](https://github.com/pskillen/codeplug-studio/issues/4) · Persistence planning: [storage.md](../../poc-migration/storage.md)

**Source:** `src/core/models/`

## Two / three persisted layers (not one export format)

Codeplug Studio separates **what you know about RF** from **how a specific radio configuration is assembled** and **how that assembly leaves Studio**. All are persisted in the project — export / direct-write is the **union** of library + radio build (+ selected egress), not a one-shot projection from a single internal shape.

| Layer           | Model                                                        | Vendor-neutral?                | Persisted? | Role                                                                            |
| --------------- | ------------------------------------------------------------ | ------------------------------ | ---------- | ------------------------------------------------------------------------------- |
| **Library**     | `Channel`, `TalkGroup`, `Zone`, …                            | **Yes**                        | Yes        | Canonical RF inventory — frequencies, modes, contacts, grouping you curate once |
| **Radio build** | `RadioBuild` (`radioTargetId` + overrides / layout)          | No (scoped to a catalog radio) | **Yes**    | One **named** mapping of the library onto that radio’s traits and wire limits   |
| **Egress path** | `EgressPath` (`formatId` / `profileId` + optional hydration) | No (CPS file or Web Serial)    | **Yes**    | How that build is written or downloaded; donor / clone retain bags live here    |

**Many radio builds may share one `radioTargetId`.** Identity is the build UUID and display `name` (e.g. two UV-5R Mini builds for Team A vs Team B with different channel subsets). Each build owns its own egress children. See [builds hub](../builds/README.md) and [#654](https://github.com/pskillen/codeplug-studio/issues/654).

```mermaid
flowchart LR
  subgraph persisted [Persisted in project]
    Lib[Library — vendor-neutral]
    Build[RadioBuild — named radio config]
    Egress[EgressPath — Web Serial / CPS]
  end
  CPS[CPS wire or radio]
  Lib --> Assemble
  Build --> Assemble
  Assemble["assemble(radioBuild, library)"] --> Proj[Export projection]
  Proj --> Egress
  Egress --> CPS
```

### Contrast with codeplug-tool (archive)

The old repo held **one internal codeplug** already shaped like a single CPS workflow. Choosing another export format re-projected that same in-memory model at click time — there was no durable per-target build state, and wire-name shortening was largely an export-time side effect.

Studio instead keeps a **vendor-neutral library** plus **one or more persisted `RadioBuild` rows** per project, each with child **`EgressPath`** rows for CPS file and Web Serial pathways. The operator can accept pre-populated build values (from import or profile defaults) or customise them; those customisations survive the next export.

### Why radio builds exist

1. **Different radio concepts** — zones, scan lists, RX group lists, flat memory lists, and m×n channel expansion are not universal. Catalog radio targets declare which capability traits apply; `RadioBuild.layout` holds the trait-shaped organisation for that target.
2. **Different wire limits** — especially **name length** (e.g. 16 characters on Baofeng 1701). Library `name` fields are human-oriented labels; the wire name for a given export lives on the build (`channelOverrides[].wireName`, and analogous overrides on zones, talk groups, etc.). Import or profile rules may pre-fill shortened names; the operator can edit and persist overrides before export.
3. **Channel expansion** — when m×n or multi-talkgroup expansion applies, generated wire names like `GB7GL Glasgow Scotland TS2` routinely exceed profile limits unless aggressively abbreviated. That abbreviation is **build-scoped and persisted**, not recomputed silently on every export (so the operator can review and tune).

Wire adapters read `assemble(build, library)` — they do not define the internal library shape. See [DESIGN.md — Data model](../../../DESIGN.md#data-model-sketch) and [multi-talkgroup-expansion.md](../../reference/multi-talkgroup-expansion.md).

## Overview

A **project** holds operator metadata and references many **persistable rows**: library entities (channels, zones, talk groups, contacts, RX group lists), **radio builds**, and **egress paths**.

The library is the RF inventory (vendor-neutral). Each **radio build** is a persisted mapping from that library onto one catalog radio target (`radioTargetId`), including layout and per-entity wire-name overrides. **Egress paths** are children that carry `formatId` / `profileId`, delivery `kind`, and optional operation hydration.

```mermaid
erDiagram
  ProjectMeta ||--o{ Channel : rows
  ProjectMeta ||--o{ Zone : rows
  ProjectMeta ||--o{ TalkGroup : rows
  ProjectMeta ||--o{ DigitalContact : rows
  ProjectMeta ||--o{ AnalogContact : rows
  ProjectMeta ||--o{ RxGroupList : rows
  ProjectMeta ||--o{ AprsConfiguration : aprsConfiguration
  ProjectMeta ||--o{ RadioBuild : rows
  ProjectMeta ||--o{ EgressPath : rows
  RadioBuild ||--o{ EgressPath : children
  Zone }o--o{ Channel : members
  Channel ||--o| ChannelAprsBinding : aprs
  ChannelAprsBinding }o--o| AprsChannelSlot : reportSlotIndex
  AprsConfiguration ||--o{ AprsChannelSlot : channelSlots
  AprsChannelSlot }o--o| Channel : channelRef
  RadioBuild }o--o{ Channel : channelOverrides
  RadioBuild }o--o{ Zone : zoneOverrides
  RadioBuild ||--|| TraitLayout : layout
```

## Schema version

`STUDIO_SCHEMA_VERSION = 34` in `src/core/models/schemaVersion.ts`. Bumps when persisted row shapes change. v15 adds digital APRS entities (`AprsConfiguration`, `Channel.aprs`). v16 adds the IndexedDB `aprsConfigurations` object store. v17 migrates to a **singleton** `Library.aprsConfiguration`, replaces `ChannelAprsBinding.reportChannelRef` with `reportSlotIndex`, and removes `FormatBuild.activeAprsConfigurationId`. v18 adds `Library.channelDefaults` / `ProjectMeta.channelDefaults`, tri-state `Channel.forbidTransmit` / `Channel.txPermit`, and mode-profile behavioural overrides (`ChannelModeProfileDMR.sendTalkerAlias`, `ChannelModeProfileAnalog.analogSquelchMode`). v19 adds `Library.zoneDefaults` / `ProjectMeta.zoneDefaults`, tri-state `ZoneMemberEntry.includeInScanList`, build `defaultIncludeInZoneDerivedScanList`, and layout `scanMemberInclusion`. v20 adds optional `Zone.order` (1-based library baseline for top-level zone export order). v21 adds optional `FormatBuild.cpsWireHydration` (superseded on egress in v22). **v22** ([#654](https://github.com/pskillen/codeplug-studio/issues/654)): replaces legacy `formatBuilds` IndexedDB store with `radioBuilds` + `egressPaths`; hydration moves to `EgressPath.hydration` — no build-data migration.

**v31** adds typed M17 channel profiles and operator callsigns. Existing M17 mode-only profiles get defaults on load.

**v32** adds [contacts with several modes](../../reference/digital-contacts.md#modes).

**v33** adds typed P25 profiles and P25 Digital IDs; stored P25 stubs gain unset fields on load.

**v34** adds the dPMR channel profile. No stored row changes shape: a project at v33 opens as it was.

## Persistable rows

Every stored entity extends `PersistableRow`:

| Field       | Purpose                                     |
| ----------- | ------------------------------------------- |
| `id`        | UUID primary key                            |
| `projectId` | Owning project                              |
| `revision`  | Optimistic concurrency (integrations layer) |
| `updatedAt` | ISO timestamp                               |

See [storage.md](../../poc-migration/storage.md) — Phase 1 uses in-memory row maps; Phase 2 adds IndexedDB.

## Project metadata

`ProjectMeta` — name, description, notes, author, `createdAt`. One metadata row per project (`id === projectId`).

## Library entities

Vendor-neutral RF semantics only. UUID `id` FKs; `name` is a **human display label** — not the CPS wire string for a particular radio.

| Entity              | Notes                                                                                                                                                                                                                                                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Channel`           | Frequency (Hz), callsign, power, `location`, `maidenheadLocator`, `useLocation`, `hideFromInternalMap` (app-only map visibility), scan skip, `forbidTransmit`; `modeProfiles[]`                                                                                                                                |
| `Zone`              | Inventory grouping — `members` as channel `EntityRef[]`; export flags on the zone row                                                                                                                                                                                                                          |
| `TalkGroup`         | Digital group call — `mode`, `digitalId`                                                                                                                                                                                                                                                                       |
| `DigitalContact`    | Digital private call — `mode`, `digitalId`                                                                                                                                                                                                                                                                     |
| `AnalogContact`     | Analogue call sign / code                                                                                                                                                                                                                                                                                      |
| `RxGroupList`       | Promiscuous RX list — `members` as talk-group `EntityRef[]`                                                                                                                                                                                                                                                    |
| `OwnDigitalId`      | Your own DMR, NXDN or P25 ID, or M17 or YSF callsign (what the radio sends) — `name` (may be empty), `protocol`, `number` or `callsign`, `isDefault`; at most one default per protocol (`defaultOwnDigitalId`); not a contact, talk group or ID-directory row; see [library](../library/README.md#digital-ids) |
| `ScanList`          | Dedicated scan list — ordered `memberChannelIds`                                                                                                                                                                                                                                                               |
| `AprsConfiguration` | Digital APRS global config — beacon timing, position source, `channelSlots[]`; **one per project**; see [aprs](../aprs/README.md)                                                                                                                                                                              |

`Channel.aprs` (optional `ChannelAprsBinding`) holds per-channel digital APRS flags when enabled. Omit = APRS off for that channel.

Mode-specific channel fields live on `modeProfiles` entries. Union type `ChannelModeProfile`:

| Profile                    | `mode` values     | Key fields                                                                                                    |
| -------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `ChannelModeProfileAnalog` | `fm`, `am`, `ssb` | bandwidth, squelch, RX/TX tone; `ssbSideband` (`usb` \| `lsb`) when `mode === 'ssb'`                          |
| `ChannelModeProfileDMR`    | `dmr`             | colour code, timeslot, `ownDigitalIdId` (`null` = default DMR ID), contact ref, RX group list                 |
| `ChannelModeProfileDstar`  | `dstar`           | UR / RPT1 / RPT2 calls                                                                                        |
| `ChannelModeProfileYsf`    | `ysf`             | TX DG-ID (`dgId`), optional RX DG-ID (`rxDgId`), optional PTT voice (`voiceMode`), WIRES-X DTMF ID            |
| `ChannelModeProfileNxdn`   | `nxdn`            | RX/TX RAN, rate (`nxdnRate`), `ownDigitalIdId` (`null` = default NXDN ID), call (`contactRef`), RX group list |
| `ChannelModeProfileTetra`  | `tetra`           | MCC, MNC, GSSI, color code, talk group ref                                                                    |
| `ChannelModeProfileM17`    | `m17`             | CAN, receive CAN filter, destination text                                                                     |
| `ChannelModeProfileDpmr`   | `dpmr`            | addressing, channel code, Common ID, called ID, own ID, squelch mode                                          |
| `ChannelModeProfileP25`    | `p25`             | RX / TX NAC, squelch mode, talkaround, `ownDigitalIdId` (`null` = default P25 ID), call, RX group list        |

**NXDN profile.** `rxRan` / `txRan` are 0–63. `nxdnRate` is `nxdn48` (6.25 kHz), `nxdn96` (12.5 kHz) or `null` (leave the rate to the radio). `contactRef` is the call: an NXDN talk group (group call) or an NXDN digital contact (private call), as the DMR profile's `contactRef`. `rxGroupListId` names an RX group list. `unitId` is the operator's NXDN ID on the channel. NXDN IDs (unit IDs, talk groups and contacts with `mode: 'nxdn'`) must be 1–65519, a library rule from the NXDN air interface; an NXDN talk group may also be 65535, the all-call group (contacts and unit IDs may not); a radio's own limits are export warnings. Earlier projects stored the call as `talkGroupRef`; it is moved to `contactRef` on load (IndexedDB, Drive and native YAML). An RX group list may mix modes; the library warns, and each radio writes only the members that match the channel's mode.

**P25 profile.** NACs are three hexadecimal digits. `F7E` receives any NAC; `F7F` is refused. An unset RX NAC uses the radio default (conventionally `293`); an unset TX NAC uses RX, or `293` when RX is any. Squelch is all or selective; unset operating mode derives direct or repeater operation from the frequencies. P25 talk groups and contacts carry P25 mode; talk groups range from 1 to 65535, with 65535 meaning everyone and 1 the conventional default (a hint). P25 Digital IDs range from 1 to 16,777,214; values above 9,999,999 get a hint.

**dPMR profile (schema 34).** dPMR (ETSI TS 102 490 peer to peer voice, 6.25 kHz) is written by RadioFoundry radios only. `addressing` is `initial` (the channel's Common ID is its address) or `configured` (a called and an own ID); `null` is initial. `channelCode` is a TS 102 658 code number 0–63; `null` follows the transmit frequency. `commonId` is 1–254, or 255 for all call (initial addressing). `calledId` and `ownId` are seven-character dialed numbers: three digits, then four digits or `*`; `*******` and `n******` call every station, and an own ID has no `*` and runs `0000001`–`9999999` (configured addressing). A `null` called ID calls every station and a `null` own ID is the radio's own. `squelchMode` is `address` (calls to the channel, to the radio and to everyone) or `all`; `null` is by address. dPMR has no talk groups, contacts or Digital IDs in the library.

**Own IDs (schema 30).** `ownDigitalIdId` replaced the typed `dmrId` (DMR) and `unitId` (NXDN) numbers. `resolveChannelOwnId` returns the chosen row, else the protocol's default, else nothing; `channelOwnIdOverride` returns only an explicit choice. `migrateLegacyOwnIds` turns the old numbers into unnamed, non-default rows (pure, idempotent; run by the IndexedDB v30 upgrade and by `migrateProjectAggregate` for YAML, Drive and seed loads). Native YAML at schema 30 rejects the old keys. A radio with one global NXDN ID (the AT-D890UV on MM9PDY firmware) writes the default NXDN Digital ID and warns about channels that choose another.

**M17 (schema 31).** CAN is an integer from 0 to 15. An unset CAN uses 0 at export. With `playEveryCan` set to true, the channel plays every CAN. Otherwise it plays only its own CAN. A destination is up to nine ASCII letters, digits, hyphens, slashes, periods or internal spaces. Studio trims and uppercases the text. Blank, `ALL` and `@ALL` store as an empty broadcast destination. RepeaterBook and ukrepeater use the default M17 profile. An optional `destinationRef` names an M17 contact (a `DigitalContact` with mode `m17`) picked as the destination; `destination` then holds that contact's callsign as it was when picked, and export uses the contact's current callsign. The field is absent on a fixed or typed destination, so it needs no schema change. An M17 contact's address is its `callsign`; its `digitalId` is 0.

**YSF profile.** `dgId` (0–99) is the DG-ID sent. `rxDgId` (0–99) is the DG-ID heard; absent, `null` or 0 hears every one. `voiceMode` is `dn` or `vw`; absent is DN. The last two are optional and written only when set, so they needed no schema change. An `OwnDigitalId` with protocol `ysf` carries the callsign a radio sends in YSF: 1–10 letters, digits, `-` or `/`. Its row has the shape of an `m17` one. A Studio build from before YSF callsigns refuses a project file that holds one.

An `OwnDigitalId` with protocol `m17` carries a callsign of one to nine characters from the same alphabet, with no internal spaces. The first M17 row saved becomes the radio-wide default. `Channel.callsign` still identifies the repeater. Per-channel Digital ID UUIDs apply to DMR, NXDN and P25.

**One build carries DMR and NXDN.** There is no per-protocol build split. Radios that switch protocol globally do so in their radio settings, not in the build's channel set.

`maidenheadLocator` and `location` may both be set; export adapters prefer coordinates when they conflict. See `reconcileChannelLocation` in `src/core/domain/channelLocation.ts`.

`hideFromInternalMap` is **internal-only** — persisted in native YAML and IndexedDB; omitted from all CPS wire formats. When `true`, the channel is excluded from embedded Codeplug Studio maps but remains in lists, builds, distance sort, and export.

Library CRUD edits this layer only — no radio name-length caps, no format wire strings. See [library](../library/README.md).

## Radio build

`RadioBuild` — one **persisted** named configuration for a catalog radio target within a project. Multiple builds can reference the same `radioTargetId` with different organisation and wire names.

| Field                  | Purpose                                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `radioTargetId`        | Catalog radio target (`baofeng-uv5r-mini`, `baofeng-dm32uv`, …) — not unique per project  |
| `name`                 | Operator label for this build (e.g. "UV-5R Team A")                                       |
| `channelOverrides`     | Sparse channel customisation — `excluded` omits from build; `wireName` is CPS wire string |
| `zoneOverrides`        | Sparse zone customisation                                                                 |
| `talkGroupOverrides`   | Sparse talk group customisation                                                           |
| `contactOverrides`     | Sparse digital or analogue contact customisation                                          |
| `rxGroupListOverrides` | Sparse RX group list customisation                                                        |
| `scanListOverrides`    | Sparse dedicated scan list customisation                                                  |
| `layout`               | `TraitLayout` — trait-shaped organisation (zone order, flat memories, …)                  |
| `exportSettings`       | Assemble-affecting prefs (name shortening, scan defaults, expansion flags, …)             |
| `defaultEgressPathId`  | Preferred egress for Export UI                                                            |
| `exportUnlinked*`      | Inclusion toggles for orphan library entities on export                                   |

Traits for the build come from `src/core/radio-targets/catalog.ts` for `radioTargetId` (aligned with `TRAIT_PROFILES` for export limits).

### Entity overrides (wire names)

Each `*Overrides` row points at a library entity by `libraryEntityId`:

- **No row** — entity is included; wire name is generated at preview/export.
- **`excluded: true`** — entity is omitted from this build's export.
- **`forceInclude: true`** — zone overrides only; export as standalone zone despite library `omitFromExport` (`excluded` wins if both set).
- **`wireName`** — persisted CPS wire string for that entity.

This is the main place **profile-specific naming limits** land without polluting the vendor-neutral library.

### Trait layout

`TraitLayout` sections (`ZoneGroupingLayout`, `FlatMemoryLayout`, …) express export-time organisation driven by the profile's capability traits. Library `Zone` membership is the source of truth for which channels belong to a zone; the build layout controls order and format-specific export knobs (e.g. DM32 scratch channel / scan-list flags on `ZoneGroupingLayout` zone entries).

Build UI and layout compose from traits; wire adapters map `assemble(build, library)` at export through the active egress. See [builds hub](../builds/README.md).

## Egress path

`EgressPath` — one **persisted** delivery pathway under a `RadioBuild`. A target may seed several egress children (e.g. Web Serial + NeonPlug + CHIRP for UV-5R Mini).

| Field          | Purpose                                                                 |
| -------------- | ----------------------------------------------------------------------- |
| `radioBuildId` | Parent build FK                                                         |
| `formatId`     | Adapter family (`neonplug`, `chirp`, `radio-io`, …)                     |
| `profileId`    | Variant within the format — export limits and wire adapter selection    |
| `kind`         | `cps-file` or `web-serial`                                              |
| `label`        | Optional display label for the egress switcher                          |
| `hydration`    | Optional `CpsWireHydration` — NeonPlug donor or radio-clone retain only |

Hydration is an egress-scoped escape hatch for unmodelled retain (donor merge, full clone image). Wire names and trait layout stay on `RadioBuild`.

## Build capability traits

Declared per profile in `TRAIT_PROFILES` (`src/core/models/traits.ts`). Examples:

| Profile               | Traits                                                 |
| --------------------- | ------------------------------------------------------ |
| `opengd77-1701`       | zone grouping, zone-as-scan-list, multi-TG per channel |
| `dm32-baofeng-dm32uv` | zone grouping, scan lists, m×n expansion               |
| `chirp-uv5r`          | flat memory list, per-channel scan flag                |

### Export path (recap)

```text
library (vendor-neutral)  +  RadioBuild (persisted overrides, layout, exportSettings)
        → assemble(build, library)
        → export projection
        → EgressPath (formatId, profileId, optional hydration)
        → wire adapter (format/profile)
        → CPS files or radio image
```

Neither layer alone is the export format — the wire output is always the combination of library + build through the selected egress.

## Factories and validation

- `src/core/domain/factories.ts` — `newProjectMeta`, `newChannel`, `newZone`, `newRadioBuild`, `newEgressPath`, `newRadioBuildWithEgresses`, …
- `src/core/domain/validation.ts` — vendor-neutral guards (non-empty names, ref targets exist)

## Implementation status

| Area                      | Status                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------ |
| Core types                | Shipped (Phase 1)                                                                    |
| `ProjectPersistence` port | Shipped — in-memory + IndexedDB                                                      |
| IndexedDB persistence     | Shipped (Phase 2)                                                                    |
| Import/export adapters    | Phase 4+                                                                             |
| Library CRUD UI           | Shipped (Phase 2)                                                                    |
| Build CRUD UI + overrides | Shipped — [#82](https://github.com/pskillen/codeplug-studio/issues/82)               |
| RadioBuild + EgressPath   | Shipped — [#654](https://github.com/pskillen/codeplug-studio/issues/654); schema v22 |

## Related

- [DESIGN.md](../../../DESIGN.md) — product constitution
- [epic-1-context.md](../../poc-migration/epic-1-context.md) — migration background
