# Codeplug Studio — design constitution

**Background:** [docs/poc-migration/epic-1-context.md](docs/poc-migration/epic-1-context.md) — why Studio exists and how it differs from codeplug-tool.

Living product and architecture reference for **Codeplug Studio**. Agents and contributors read this before making structural decisions. User-facing copy lives in [README.md](README.md); agent workflow in [AGENTS.md](AGENTS.md)

---

## What this is

**Codeplug Studio** is a browser-based designer for amateur radio codeplug layouts. Operators design a **library** of channels, talk groups, and contacts, assemble **format-specific builds** for each radio workflow, and export CPS-ready files (and, where implemented, write radios directly over Web Serial or Bluetooth). Studio does **not** replace vendor CPS as the only programming path — file export and third-party tools (e.g. CHIRP, NeonPlug) remain first-class.

This document may change as we learn.

---

## What changed from codeplug-tool

The archived [codeplug-tool](https://github.com/pskillen/codeplug-tool) prototype optimised for **round-trip fidelity** — re-importing an export should match the original CPS file. That goal shaped the data model, merge logic, provenance fields, and test strategy.

**Codeplug Studio explicitly drops that goal.**

| Old (codeplug-tool)                              | New (Codeplug Studio)                                             |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| One codeplug per project, export to many formats | One **library** per project, many **format builds**               |
| Round-trip fidelity as quality bar               | **Import-first**; export is a **projection** with documented loss |
| Idempotent merge by wire name                    | **Best-effort** merge/match; user confirms ambiguity              |
| Heavy import provenance driving export           | Thin audit metadata; **model fields drive export**                |
| `Codeplug` as the primary edit surface           | **Library** is canonical; builds assemble subsets/layouts         |

Salvage from the old repo: wire-format reference docs, import parsers (simplified), UI primitives (map, tables, field widgets). Do not salvage the merge/provenance stack or route/store shape wholesale.

---

## Glossary

| Term                            | Meaning                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Project**                     | Named container: metadata + one library + zero or more format builds. Persisted as a unit.                                                                                                                                                                                                                                                             |
| **Library**                     | Master inventory — channels, talk groups, contacts, zones, and other shared entities. The operator's single source of truth for RF assets.                                                                                                                                                                                                             |
| **Format build** (or **build**) | A format-scoped assembly: library selection + **trait-shaped layout** (zones, flat memories, scan lists, …) for one CPS workflow.                                                                                                                                                                                                                      |
| **Build capability trait**      | A behavioural concern radios may or may not support (zone grouping, scan lists, m×n channel expansion, …). Builds and build UI compose from traits; wire adapters map the result to CPS.                                                                                                                                                               |
| **Trait profile**               | The set of traits enabled for a build, usually fixed per format/profile definition — e.g. OpenGD77-1701 vs CHIRP UV-5R.                                                                                                                                                                                                                                |
| **Format**                      | A wire interchange family at the import/export boundary — e.g. OpenGD77 CSV, DM32 CSV, CHIRP CSV, native YAML. Siblings; none is the internal model.                                                                                                                                                                                                   |
| **Variant / profile**           | Per-radio specialisation _within_ one format — selects trait profile and wire limits at export. Not a separate format.                                                                                                                                                                                                                                 |
| **Codeplug** (export sense)     | The CPS-facing output of a build — files the vendor CPS accepts. Not the primary in-app edit model.                                                                                                                                                                                                                                                    |
| **Scratch channel**             | Export-time companion memory per repeater (library channel): a faithful projection of the parent channel with a `Scratch` name marker so the operator can retune in the field without editing programmed talk-group rows. Not a zone export knob.                                                                                                      |
| **Flash** (firmware)            | Writing a firmware image to a radio's program flash through its bootloader. Distinct from codeplug **Write**.                                                                                                                                                                                                                                          |
| **Stock firmware**              | The vendor's firmware for the one version Studio pins per radio. Supplied by the user; never shipped.                                                                                                                                                                                                                                                  |
| **Firmware release (patch)**    | A firmware project's tagged release, shipped as a JSON patch applied in the browser to pinned stock.                                                                                                                                                                                                                                                   |
| **Contacts / ID directory**     | **Contacts** are DMR IDs the operator curates — selectable, callable, referenced from channels (library `DigitalContact`). The **ID directory** is bulk downloaded IDs the radio uses only for incoming-call alias lookup. **Add to contacts** promotes one entry. See [contact-directories](docs/features/contact-directories/README.md#terminology). |
| **Hard interlock**              | A radio-side safety refusal in an updater, enforced in code before any byte is sent. Not configurable.                                                                                                                                                                                                                                                 |

User-facing copy may say "codeplug" when the operator would; internal docs use **library** and **build** for clarity.

---

## Design principles

### 1. Import-first

CPS → internal types must be thorough, tested against real fixtures, and documented per format under `docs/reference/export-formats/<format>/`. Import is the hard problem we invest in.

### 2. Export as projection

Export reads the library + build state and serialises to CPS wire values. Re-importing that export **may** differ from what was exported. We document what each format drops or transforms — we do not fake fidelity with wire stash or provenance replay.

### 3. Library, then builds

Operators curate once. Each **radio build** gets a workflow suited to how that radio/CPS _behaves_ — not how its CSV happens to be laid out. Overlapping but disjoint terminology stays at the build layer, not in the library.

### 3a. Build workflows from capability traits

Radios differ along a small set of **behavioural concerns** (see [Build capability traits](#build-capability-traits)). Most radios are a permutation of these — not a unique snowflake requiring a one-off app model.

**RadioBuild** data and **build UI** are composed from a **trait profile** (which concerns apply and how) on a catalog **radio target**. **EgressPath** children hold adapter identity (`formatId` / `profileId`) and optional operation hydration. **Wire import/export adapters** remain specific to a format/profile (OpenGD77-1701 CSV, CHIRP UV-5R, …) but _project_ library + trait-shaped build state → wire at the boundary through the selected egress.

Zones are library entities. Membership and member order live in the library `Zone`. When the trait profile supports zones, the build holds zone export order, layout hints, and the per-zone scan projection. Each format maps these to its own CSV layout at the boundary.

### 4. Vendor-neutral core

Radio caps, column names, wire strings, and profile limits apply only in `core/import-export/formats/`, `docs/reference/export-formats/<format>/`, and `docs/reference/radios/<manufacturer>/<model>/`. The library model, domain mutations, validation, and library CRUD UI do not embed `OPENGD77_`* constants or format-specific cardinality.

### 5. Merge and match — best effort

Importing into an existing library may propose matches (same frequency, similar name, same DMR ID). Heuristics plus explicit user choices. Full idempotency is desirable but not guaranteed.

### 6. Model fields are export source of truth

Export adapters serialise from typed model fields (+ explicit boundary rules). Do not stash raw CPS cells in metadata and prefer them on export. If a column is genuinely lossy, say so in format reference docs and tests.

### 7. Privacy

Operator data and tokens (maps, OAuth) stay in browser storage. Never commit secrets or personal CPS exports.

---

## Architecture

Single Vite + React + TypeScript SPA. No backend. Deploy to Cloudflare Pages via GitHub Actions (prod on full release publish).

```text
src/
  core/              # Zero React. Models, domain logic, import/export, services.
  integrations/      # Browser I/O: persistence port, cloud, external repeater APIs.
  app/               # React: routes, features, components, thin state adapters.
docs/
  features/          # Tier 1 — our product behaviour and internal model
  reference/         # Tier 2 (domain) + Tier 3 (export-formats / radios / remote-directories)
```

**Persistence:** `ProjectPersistence` port in `integrations/` — per-entity rows with optimistic `revision`. Phase 1: in-memory; Phase 2: IndexedDB. See [docs/poc-migration/storage.md](docs/poc-migration/storage.md).

```mermaid
flowchart TB
  subgraph app [app]
    UI[Routes and features]
    State[Thin React state]
  end
  subgraph integrations [integrations]
    Persistence[ProjectPersistence port]
    Cloud[Google Drive]
    Repeaters[BrandMeister UK repeater APIs]
  end
  subgraph core [core]
    Models[Library Project RadioBuild EgressPath]
    Domain[mutations validation]
    IE[import-export formats]
    Services[import export assemble]
  end
  UI --> State
  State --> Services
  State --> Persistence
  Services --> Domain
  Services --> IE
  Integrations --> Services
```

### Application services

Routes and components call **services** (`importIntoLibrary`, `exportBuild`, `assembleBuild`, …), not format adapters or mutations directly. Keeps UI rewrites from breaking import logic.

---

## Data model (sketch)

Exact fields land in Phase 1. Shape at a glance:

```text
Project
  id, name, description, notes, author, createdAt, updatedAt
  library: Library
  radioBuilds: RadioBuild[]
  egressPaths: EgressPath[]

Library
  channels: Channel[]
  talkGroups: TalkGroup[]
  contacts: Contact[]
  rxGroupLists: RxGroupList[]    # if modelled at library level
  zones: Zone[]                  # library-level; the build holds order/layout only

RadioBuild
  id, radioTargetId, name
  trait layout from catalog target traits
  channelOverrides, zoneOverrides, …  # libraryEntityId + wireName / excluded
  layout: TraitLayout            # trait-shaped state (zone export order, scan projection, memory slots, …)
  exportSettings?, defaultEgressPathId?

EgressPath
  id, radioBuildId, formatId, profileId, kind (cps-file | web-serial)
  hydration?: CpsWireHydration   # NeonPlug donor / radio-clone retain (egress-scoped)
```

**Relationships:** UUID `id` foreign keys inside the library. `name` fields are display/export labels, not relationship keys.

**Separation:** `Library` holds RF semantics (frequency, mode, talk group ref, …). `RadioBuild` holds _target-specific_ state: which library rows participate, trait-shaped `layout`, and **persisted wire-name overrides** per selection. `EgressPath` holds how that assembly leaves Studio (adapter identity + optional hydration). Wire adapters read `assemble(build, library)` and serialise through the active egress — they do not dictate the internal library shape.

**Export is the union of persisted layers.** The library is not “the export format in neutral clothing”; the radio build supplies organisation, limits, and wire names; the egress supplies format/profile (and donor/clone retain when needed). The archive [codeplug-tool](https://github.com/pskillen/codeplug-tool) instead held one internal codeplug and re-projected at export time without durable per-target customisation.

**Naming:** Library `name` fields are human labels. CPS wire names for a given radio live on `RadioBuild` `*Overrides` (`wireName`, …) (pre-filled on import or by profile shortening rules; operator-editable and persisted). This matters especially for profile length limits (e.g. 16 characters) and m×n / multi-talkgroup expansion, where composed names like `GB7GL Glasgow Scotland TS2` must be abbreviated per target.

**Open questions** (resolve during Phase 1 modelling):

- Exact trait enum and which profiles enable which traits
- Whether trait layout types are a discriminated union per trait or a shared bag with optional sections
- Native YAML serialises the full project (library + builds) as interchange

---

## Import and export

### Import

1. Detect or select format (+ profile where needed).
2. Parse by **header name**, not column index.
3. Map wire → library types at the format adapter.
4. Optionally create or update a format build from import layout.
5. Offer merge UI when library already has overlapping entities.

### Export

1. Select build and **egress pathway** (CPS file or Web Serial).
2. `assemble(build, library)` → export projection.
3. Serialise projection → CPS files (or encode into hydrated radio image) via format adapter for that egress.
4. Surface warnings (truncation, dropped fields, cardinality limits).

### Formats and phases

| Phase | Formats / capabilities                        |
| ----- | --------------------------------------------- |
| 2     | No CSV/YAML I/O — in-app library editing only |
| 3     | Native YAML + Google Drive                    |
| 4     | OpenGD77 CSV                                  |
| 5     | Baofeng DM32 CSV                              |
| 6     | CHIRP CSV (UV-5R, RT-95, UV-21)               |

OpenGD77 is one format among many. DM32 and CHIRP are unrelated siblings, not variants of OpenGD77.

---

## Firmware flashing

Studio can flash community **modified firmware** releases, and the vendor's own **stock firmware**, to supported radios
over Web Serial and, per radio, over USB serial in the Android app (rule 8). This is a separate capability from
codeplug Write. Firmware belongs to the physical radio, not to a
project, library or build. The flasher needs no open project and stores nothing.

### Rules

1. **Studio never ships, hosts, mirrors or proxies vendor firmware.** No vendor file, image or excerpt goes in the repo,
   the bundle, a test fixture, or any network path Studio controls. Tests use synthetic images. No firmware-derived
   file is committed either: release patches are fetched from the firmware project's public release index.
2. **The user supplies stock firmware** during the session: the vendor zip, its extracted files, or the user's own copy of the pinned stock file. The wizard
   lists where to get it: the vendor's download link, how to ask the vendor where it publishes nothing and, only where
   no official copy exists, an unofficial copy labelled as such. All are plain links or text; Studio never fetches any
   of them, and the pinned hashes decide what is accepted. The bytes stay in that browser tab's
   memory and are dropped when the user leaves the page.
3. **Everything is pinned by SHA-256.** Each supported radio pins one stock version (the UV-5R Mini pins a short list of stock bases, and the patch's own
   stock hashes pick which): the hash and size of every file, and the zip hash where the vendor publishes a zip. A patch applies only to that pinned stock, and its result must match the hashes recorded in
   the patch. Anything else is refused before any radio contact.
4. **Hard interlocks can't be bypassed.** Each radio's updater refuses unsafe images and frames in code, before the
   first byte is sent and again on every write. Examples: address windows that keep away from the bootloader and the
   activation page; a model-ID match with the bootloader's own ident; an image length the radio's flash can hold
   (never shorter than stock, never past the app area the bootloader erases). No setting, flag, environment value or
   patch field can switch one off. A warning is not an interlock: where an action is safe but worth a second thought
   (rewriting the build the radio already runs, as a repair), the updater asks for an explicit confirm on Prepare and
   sends nothing without it. Only a check that a loader makes safe may be a
   warning.
5. **One pipeline.** Published release, user-supplied patch, and stock all take the same path:
   verify stock → (apply patch → verify result) → interlocks → bootloader ident → flash.
   "Flash stock" is the zero-patch case where offered. A radio may omit it when its stock image cannot be installed on its own; recovery uses a release patch. Such a radio's way back to stock is a **to-stock release patch** from the firmware project (its build name is the stock's own base name; its result is the stock with a loader that can install it), offered as a "Back to stock" choice that asks for that file. It takes the same path; the radio's interlocks recognise it by its build name and hold it to the stock bytes exactly, and it reads as the stock in the wizard and the flash log. The vendor CPS stays the fallback where applicable.
6. **Flash is not Write.** Codeplug Write rules, its env gate and the build/egress model don't apply to firmware, and
   firmware rules don't apply to Write.
7. **Per-radio prod gate.** Each radio's firmware updater has its own prod-disabled flag. A gated radio is hidden on
   the prod site, unless developer mode is on for the device (visibility only, never an interlock;
   [developer mode](docs/features/developer-mode/README.md)), and fully available on pre-prod (next, dev, staging). A radio's flag is cleared in its own commit once
   Studio has flashed at least one patched release to that radio on hardware.
8. **Per-radio Android setting.** The Android app offers a radio's flasher only by its own setting: hidden (the
   default), offered **only while developer mode is on** (in any build: the one place developer mode touches a
   platform check, visibility only), or offered. A radio moves to offered in its own commit once a full flash from a
   phone has been proven on hardware. Interlocks are the same code on every platform and never read developer mode.

### Patch sources

| Source                  | What it is                                                                                                                                                                                                                                                                                                                                                                                                                   | Trust                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Published releases**  | Listed at run time from the firmware project's public release index, `releases.json` in [pskillen/mm9pdy-firmware](https://github.com/pskillen/mm9pdy-firmware), which the firmware repos publish to on every tag. Each row carries the patch path and SHA-256, the result hashes, a summary, a verify hint and the notes. Finals are listed by default; release candidates appear behind a "Show release candidates" toggle | The firmware project chooses what ships: a tag passes its emulator gate and publishes. Studio checks the downloaded bytes against the index hash, then that the patch is this radio's project and version, built on the pinned stock, with the result hashes the index declared, before the usual result-hash and interlock checks. Studio needs no release of its own for a new firmware release |
| **User-supplied patch** | A `.patch.json` the user picks from disk, under an Advanced option, after accepting a risk statement                                                                                                                                                                                                                                                                                                                         | Unreviewed. The format, stock-hash, result-hash and interlock checks all still apply; Studio can't judge whether the firmware it produces is safe. A file identical to a published release is treated as that release. The flash summary records "user-supplied patch, sha256 …"                                                                                                                  |

### Where things live

| Concern                                                                                                           | Location                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Pinned stock (version, hashes, file names), update-mode entry, verify hints                                       | `src/core/radios/<mfr>/<model>/firmware.ts`, beside `limits.ts`; human mirror `docs/reference/radios/<mfr>/<model>/firmware.md` |
| Patch formats (pure apply, one module per patch format), release index parsing and checks, `prepareFirmwareImage` | `src/core/firmware/`, `src/core/services/firmware/`                                                                             |
| Fetching the public release index and patches                                                                     | `src/integrations/firmware-releases/`                                                                                           |
| Bootloader update protocols and hard interlocks (`FirmwareUpdater`)                                               | `src/integrations/radio-io/radios/<id>/firmwareUpdate/`                                                                         |
| Flasher wizard and thin orchestration                                                                             | `src/app/` (route `/firmware`, under Tools)                                                                                     |

Generic firmware code works on hashes and file roles only. File formats, offsets and wire bytes stay in the per-format
and per-radio modules.

### Network use

The flasher makes plain, credential-free GETs of two kinds of public file: the release index and the patch the
operator picks, from the firmware project's public repository (override with `VITE_FIRMWARE_RELEASE_INDEX_URL`).
Nothing about the operator, the radio or their stock is sent, and nothing is stored. If the index can't be fetched,
stock and a user-supplied patch still work.

### Future direction: one-click stock (not planned)

Studio could offer a one-click stock download through a fixed-URL streaming proxy, keeping the file picker as a
fallback (`StockSource` is the seam). It is blocked by:

- **Legal: relaying vendor firmware.** A proxy that stores nothing still serves vendor binaries from Studio's domain.
  That is a weaker position than the user downloading the file from the vendor.
- **Mechanical:** vendor hosts send no CORS headers, so stock needs a proxy; vendor URLs aren't versioned; streaming
  large zips through Pages Functions is unproven.

---

## Danger zone

**The Danger zone** holds rare jobs that change the radio itself rather than its codeplug, for example changing an
AT-D890UV's frequency range. They sit under a build's **Export** because the Web Serial egress is the door to a radio.
When Backup and Restore get a radio-level door of their own, the area moves to **Tools**. A tool is not Write, Restore
or Backup: it has its own wizard, and its own send path. The first tool is the AT-D890UV frequency
range change ([#1369](https://github.com/pskillen/codeplug-studio/issues/1369)).

### Rules

1. **A tool runs only from its own wizard.** Never from Write, Restore or Backup, and never as a side effect of them.
2. **Backup first, checked.** Studio refuses to touch the radio until the user has saved the backup files and ticked
   "I've saved both files".
3. **One guarded send path per tool, with its own allow-list, as narrow as the change.** Hard interlocks are code: no
   flag, setting, environment value or query parameter turns one off, and each has a refusal test. Generic write
   helpers never reach what a tool writes (the AT-D890 helpers' hard deny lands with #1410), and a test keeps every
   other module from importing the tool's sender or building its frame.
4. **Say "Nothing has changed" at every exit before the first write, and offer a resumable recovery after it.** The
   wizard knows which side of the first write it is on, and a journal survives a closed tab.
5. **No feature flag.** There is no prod-disabled switch for a tool. The owner tests each tool on a radio, on pre-prod
   builds, before a release that carries it.

Interlocks never read the owner-decisions file (copy, confirm method, timings): decisions are product choices, and
interlocks are not.

### Where things live

| Concern                                          | Location                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Core rules (targets, summaries, what is allowed) | `src/core/radios/<mfr>/<model>/`                                                               |
| Send paths, sessions, verifiers, boundary test   | `src/integrations/radio-io/radios/<id>/<tool>/`                                                |
| Journal (resumable recovery state)               | `src/integrations/persistence/`                                                                |
| Tool registry, owner decisions                   | `src/app/services/dangerZone/`                                                                 |
| Wizard and area UI                               | `src/app/routes/builds/danger-zone/`                                                           |
| Deep dive: rules, status, radio checks           | [docs/features/radio-read-write/danger-zone.md](docs/features/radio-read-write/danger-zone.md) |

---

## Build capability traits

Radios and CPS tools differ in how they _organise_ channels, not just in CSV column names. A manageable set of **traits** describes those behaviours. A **trait profile** (per format/profile) declares which traits apply; the build model and build UI inherit that combination.

Known traits (initial set — expect more):

| Trait                            | Behaviour                                                                                             | Example radios / formats                                         |
| -------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| **Zone grouping**                | Channels grouped into named zones; operator switches zone on radio                                    | OpenGD77, DM32                                                   |
| **Flat memory list**             | No zones — one ordered list of channels/memories                                                      | CHIRP analogue                                                   |
| **Per-channel scan flag**        | Scan enabled/skipped per channel; no separate scan-list entity                                        | Many analogue rigs                                               |
| **Scan lists**                   | Named lists of channels used for scanning, distinct from TX grouping                                  | DM32                                                             |
| **Zone as scan list**            | Zone membership doubles as scan scope (zone _is_ the scan list)                                       | OpenGD77                                                         |
| **Zone scan set**                | Each zone has its own scan set, apart from the per-channel flag used in All channels                  | RT95 and UV-5R Mini MM9PDY                                       |
| **Multi talk group per channel** | One RF channel; operator picks repeater + TG (or contact) on channel                                  | OpenGD77-style DMR                                               |
| **Talk group timeslot clones**   | Export/Write emits up to two contact-bank rows per TG (`TS1`/`TS2`) when RGL members need per-slot RX | OpenGD77 / OpenUV380 firmware                                    |
| **m×n channel expansion**        | Radio requires one memory per repeater×talkgroup pair                                                 | DM32, Most commerical digital radios                             |
| **Separate digital ID list**     | Contact list and digital ID list are distinct firmware banks; Write UX treats them separately         | OpenGD77, DM-32 (not Anytone AT-D890; N/A on analogue-only rigs) |

Most target radios are a **permutation** of these (plus caps: max channels, max zones, name length, …). Caps belong at the wire adapter / profile; traits belong in shared build model + UI modules.

```mermaid
flowchart LR
  Library[Library entities]
  Build[RadioBuild trait layout]
  Egress[EgressPath format profile]
  Traits[Trait profile per radio target]
  Adapter[Wire adapter format-specific]
  Library --> Build
  Traits --> Build
  Build --> Adapter
  Egress --> Adapter
  Adapter --> CPS[CPS files or radio]
```

**UI implication:** `app/features/builds/` shares trait modules — e.g. `zone-grouping/`, `scan-lists/`, `flat-memories/` — composed per profile. Format-specific pages wire the modules their profile needs.

**Adapter implication:** OpenGD77 and DM32 adapters both map **zone grouping** trait layout to different CSV shapes. CHIRP maps **flat memory list** + **per-channel scan flag** to its columns. Adapters stay format-specific; they should not each invent a different internal zone model.

---

## Testing

### Why round-trip was a trap

In codeplug-tool, **full import→export→re-import equality** often stood in for proper mapping tests because we lacked explicit fixtures for each direction. That pushed complexity into provenance, merge idempotency, and the data model.

**Do not repeat that.** Test each mapping independently with constructed fixtures.

### Required mapping tests

| Direction                    | Input                                 | Assert                                                                      |
| ---------------------------- | ------------------------------------- | --------------------------------------------------------------------------- |
| **Wire → internal (import)** | CPS fixture files                     | Expected library entities + build trait layout (golden JSON/YAML snapshots) |
| **Internal → wire (export)** | Constructed library + build in memory | Expected CPS columns/rows (golden files or normalised snapshots)            |
| **Assemble**                 | Library + `RadioBuild`                | Export projection object before serialisation                               |

Import and export tests use **different fixtures**. Export tests do not require importing first. Overlap between directions is a nice cross-check, not the definition of correctness.

| Layer              | Bar                                                                                                                                                                                                                                      |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Import mapping** | Per-format fixture suite → internal model                                                                                                                                                                                                |
| **Export mapping** | Per-format constructed model → wire output                                                                                                                                                                                               |
| **Trait assembly** | Library + trait layout → projection; shared across formats sharing traits                                                                                                                                                                |
| **Domain**         | Unit tests on mutations, validation, merge heuristics                                                                                                                                                                                    |
| **Round-trip**     | Optional smoke only; never the primary gate; document expected loss when used                                                                                                                                                            |
| **Pathway parity** | Constructed library + build → compare CPS CSV, Web Serial, and NeonPlug egress outputs for the same radio; orthogonal to import/export round-trip — see [export-pathway-parity.md](docs/features/import-export/export-pathway-parity.md) |

System tests target `core/services` and format adapters, not React routes.

---

## Documentation tiers

| Tier                                 | Location                                                                                                                      | Contents                                                             |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1 — Product / internal model         | `docs/features/`                                                                                                              | Library, builds, entities, UUID rules — no CPS column tables         |
| 2 — Domain reference                 | `docs/reference/*.md` (root only)                                                                                             | Bands, channel modes, display conventions — link out for wire detail |
| 3 — Adapter / radio / directory wire | `docs/reference/export-formats/<format>/`, `docs/reference/radios/<mfr>/<model>/`, `docs/reference/remote-directories/<dir>/` | CPS columns; radio caps/ladders/layout; remote API shapes            |

See [`.cursor/rules/documentation-boundaries.mdc`](.cursor/rules/documentation-boundaries.mdc).

---

## Phased delivery

Aligned with [Epic #1](https://github.com/pskillen/codeplug-studio/issues/1):

| Phase   | Outcome                                                             |
| ------- | ------------------------------------------------------------------- |
| **0**   | This document, `AGENTS.md`, cursor rules/skills                     |
| **1**   | Scaffold, core models, persistence port (in-memory), CI/Pages       |
| **2**   | Library UI, map, repeater APIs, IndexedDB persistence — no file I/O |
| **3**   | Native YAML, Google Drive                                           |
| **4–6** | CPS formats per epic                                                |

---

## Non-goals (for now)

- Replacing vendor CPS as the sole programming path (file export and sibling tools stay supported)
- Cloud backend (browser + optional Drive OAuth only)
- Perfect merge idempotency or round-trip fidelity
- Supporting every CPS format or every radio — extensible adapter / protocol pattern; targets added incrementally
- Hosting, mirroring or proxying vendor firmware; building firmware in the browser; bootloader or activation-page writes

### Intentional goals (phased)

- **CPS file interchange** (CSV, YAML, `.neonplug`, …) — shipped and ongoing
- **Browser radio I/O** (Web Serial / related transports) — planned under epic [#594](https://github.com/pskillen/codeplug-studio/issues/594); protocol work must credit reverse-engineering lineages (CHIRP, NeonPlug) in UI attributions
- **Target versions** — **CPS version** scopes file/CSV adapters; **firmware version** scopes direct-write ([#593](https://github.com/pskillen/codeplug-studio/issues/593))

---

## Revision log

| Date       | Change                                                                                                                                                                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-09 | Bluetooth LE as a radio link (UV-5R Mini read)                                                                                                                                                                                                             |
| 2026-11-18 | Firmware flashing rule 4: an image may be as long as the radio's flash takes, not only stock length (DM-32UV: up to the 1 MiB app-area bound)                                                                                                              |
| 2026-11-15 | Build capability traits: **Zone scan set** for zones over a flat channel list on the RT95 and UV-5R Mini MM9PDY targets ([#1755](https://github.com/pskillen/codeplug-studio/issues/1755))                                                                 |
| 2026-11-14 | Firmware flashing rule 8: the DM-32UV, the AT-D890UV and the RT95 front panel join the UV-5R Mini in the Android app while developer mode is on; the RT95 main board stays hidden there ([#1674](https://github.com/pskillen/codeplug-studio/issues/1674)) |
| 2026-11-14 | Firmware flashing rule 8: a per-radio Android setting; the UV-5R Mini is offered in the Android app while developer mode is on ([#1657](https://github.com/pskillen/codeplug-studio/issues/1657))                                                          |
| 2026-11-14 | Firmware flashing rule 2: the user's own copy of the pinned stock file replaces the own-radio built image ([#1654](https://github.com/pskillen/codeplug-studio/issues/1654))                                                                               |
| 2026-11-11 | Firmware flashing: own-radio stock images without a zip and radios without plain stock flash ([#1582](https://github.com/pskillen/codeplug-studio/issues/1582))                                                                                            |
| 2026-10-28 | Firmware flashing rule 2: stock sources are a list (vendor link, ask the vendor, labelled unofficial mirror), never fetched ([#1460](https://github.com/pskillen/codeplug-studio/issues/1460))                                                             |
| 2026-10-26 | Danger zone: rules for jobs that change the radio itself, first the AT-D890UV frequency range change ([#1369](https://github.com/pskillen/codeplug-studio/issues/1369))                                                                                    |
| 2026-10-24 | Firmware releases are listed and fetched at run time from the firmware project's public release index (pskillen/mm9pdy-firmware) instead of being bundled                                                                                                  |
| 2026-10-21 | Firmware flashing: user-supplied stock, bundled and user-supplied patches, hard interlocks, per-radio prod gate ([#1359](https://github.com/pskillen/codeplug-studio/issues/1359))                                                                         |
| 2026-07-22 | Browser WebSerial radio I/O as intentional goal; CPS/firmware versions ([#595](https://github.com/pskillen/codeplug-studio/issues/595))                                                                                                                    |
| 2026-06-29 | Initial draft on branch `2/pskil/design-md`                                                                                                                                                                                                                |
| 2026-06-29 | Build capability traits; bidirectional mapping test strategy                                                                                                                                                                                               |
