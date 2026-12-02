# Native YAML interchange

Studio's **full-project** portable format: `ProjectMeta`, all library entities, and every `FormatBuild` in one YAML file.

**Tracking:** [#56](https://github.com/pskillen/codeplug-studio/issues/56)–[#60](https://github.com/pskillen/codeplug-studio/issues/60)  
**Tier 3 schema:** [docs/reference/export-formats/native-yaml/README.md](../../../reference/export-formats/native-yaml/README.md)

**Source:** `src/core/import-export/formats/native-yaml/` · services in `src/core/services/`

## Purpose

Native YAML lets operators and contributors:

- Back up an entire project outside IndexedDB
- Move projects between browsers and Google Drive ([#61](https://github.com/pskillen/codeplug-studio/issues/61)–[#62](https://github.com/pskillen/codeplug-studio/issues/62))
- Round-trip Studio's own model **losslessly** — unlike CPS CSV export

IndexedDB remains the live edit store with per-entity revision concurrency. YAML is **interchange**, not the session working copy ([storage.md](../../../poc-migration/storage.md)).

## What is in the document

| Section        | Internal type   | Notes                                                                     |
| -------------- | --------------- | ------------------------------------------------------------------------- |
| `project`      | `ProjectMeta`   | Operator metadata row; optional `interchange` portable destination memory |
| `library`      | `Library`       | Channels, zones, contacts, talk groups, RX lists                          |
| `formatBuilds` | `FormatBuild[]` | Per-target builds with selections, overrides, trait layout                |

The **RadioID directory shadow** (`digitalIdDirectory` IndexedDB partition) is **not** part of native YAML or Google Drive portable sync — use the separate local directory interchange on the Digital ID directory page ([#986](https://github.com/pskillen/codeplug-studio/issues/986)–[#988](https://github.com/pskillen/codeplug-studio/issues/988)).

Studio schema 33 adds P25 channel fields and Digital IDs with `protocol: p25`. Schema 32 and older files load, and P25 mode-only profiles gain unset fields.

Studio schema 32 gives a digital contact `modes` (a list, at least one) in place of `mode`, with `p25Id` and `nxdnId` beside `digitalId` (the DMR ID): see [digital contacts](../../../reference/digital-contacts.md#modes). A file from schema 31 or older still loads: each contact becomes one contact with its one mode and its ID in that mode's field.

The YAML envelope stays at version 1. Studio schema 31 adds the M17 channel fields `can`, `playEveryCan` and `destination`, and radio-wide Digital IDs with `protocol: m17` and a `callsign`. Schema 30 files remain supported. Old M17 mode-only profiles load with CAN and `playEveryCan` unset and an empty broadcast destination. See the [data model](../../data-model/README.md#library-entities) for the M17 text and default rules. An M17 channel that picks a contact also carries `destinationRef` (kind `digitalContact`); it is written only when set, and a file is refused when it names a missing contact or one that is not M17. M17 contacts are ordinary `digitalContacts` rows with `mode: m17`, a `callsign` and `digitalId: 0`.

**Stale build references.** Library foreign keys must resolve or import fails. Radio build layouts and override rows are derived from the library, so an id there that is no longer in the library (for example a zone deleted before [#1528](https://github.com/pskillen/codeplug-studio/issues/1528) cascaded deletes into builds) is dropped on import with one warning per build, instead of failing a Drive refresh or file open.

## Code anchors

| Module                          | Role                                                          |
| ------------------------------- | ------------------------------------------------------------- |
| `projectDocument.ts`            | `StudioProjectDocument`, `ProjectAggregate`, envelope helpers |
| `serialise.ts`                  | `ProjectAggregate` → YAML string                              |
| `parse.ts`                      | YAML string → structural parse                                |
| `validate.ts`                   | Schema version, FK integrity → `ProjectAggregate`             |
| `adapter.ts`                    | Registry-facing import/export adapter                         |
| `importProjectYaml.ts`          | Parse → seed → `seedProject` / `replaceProject`               |
| `exportProjectYaml.ts`          | `loadProjectSeed` → serialise; optional `interchange` meta    |
| `projectImportExportService.ts` | App facade over persistence singleton                         |
| `ProjectYamlFileDropzone.tsx`   | Home + Summary YAML pickers (v2 `FileDropzone`)               |
| `InterchangeOverwriteModal.tsx` | Drive refresh / replace-active diff + confirm                 |

`ProjectAggregate` in core mirrors `ProjectSeed` in `integrations/persistence/types.ts`. Application services bridge the two via `ProjectInterchangePort`.

## Import modes (#59)

`project.id` in native YAML is the **portable project identity** — it should stay stable across Drive open/save and multi-device sync ([#361](https://github.com/pskillen/codeplug-studio/issues/361)).

| Mode               | Behaviour                                                                                                                                                |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seedPreservingId` | YAML `project.id` unused locally → `seedProject` with that id (Home / Drive first open) ([#361](https://github.com/pskillen/codeplug-studio/issues/361)) |
| `createNew`        | Fresh `projectId` on meta and every row; `seedProject` — **explicit** “Import as new project” only                                                       |
| `replaceExisting`  | YAML `project.id` must match active project; `replaceProject` (full wipe)                                                                                |
| `adoptRemote`      | Replace active project content while keeping local `project.id` ([#334](https://github.com/pskillen/codeplug-studio/issues/334))                         |

**Intentional id-change paths:** `createNew` (operator chooses duplicate); `adoptRemote` (local id wins — next Save may rewrite Drive `project.id` to local).

| Entry                                         | Mode               | UUID outcome      |
| --------------------------------------------- | ------------------ | ----------------- |
| Home → Open from Drive (unknown UUID)         | `seedPreservingId` | Preserved         |
| Home → local file (unknown UUID)              | `seedPreservingId` | Preserved         |
| Home → Open from Drive (UUID exists)          | `replaceExisting`  | Preserved         |
| Replace active (match)                        | `replaceExisting`  | Preserved         |
| Replace active / Refresh (mismatch) → Replace | `adoptRemote`      | Local kept        |
| Refresh / modal → Import as new               | `createNew`        | New (intentional) |
| Save to Drive                                 | export only        | Preserved         |

No merge heuristics or CPS `importMerge` — native YAML is model-first replace only.

Rejected imports throw with a clear message:

- Malformed YAML syntax
- Unsupported `schemaVersion` or `studioSchemaVersion`
- Duplicate entity `id` within a collection
- Invalid M17 CAN, receive filter or address text, duplicate M17 callsigns after canonicalization, or several defaults for one protocol
- Inconsistent `projectId` across rows
- Broken UUID FK (zone member, contact ref, build selection, trait layout channel id, …)
- Invalid composite channel override key shape (plain UUID, mode suffix, talk-group member, or `:scratch` companion — see [tier 3 `BuildEntityOverride`](../../../reference/export-formats/native-yaml/README.md#buildentityoverride))
- `replaceExisting` when YAML project id ≠ active project id (UI may offer `adoptRemote` instead — Summary **Replace active** panel and Drive refresh)

When import or Drive **Check** / **Open** / **Refresh** fails on parse, the app shows the parser message in chrome or on the import panel — not console-only ([#1242](https://github.com/pskillen/codeplug-studio/issues/1242)).

Nullable model fields may be omitted from YAML or set to `null` — import treats both as `null` (see [tier 3 validation rules](../../../reference/export-formats/native-yaml/README.md#validation-rules-58)).

## Export path

```text
loadProjectSeed → ProjectAggregate
  → optional recordExportDestination on meta (localFile / googleDrive)
  → serialise → YAML download
  → putProjectMeta when recording destination
```

`ProjectMeta.interchange.localFile` and `interchange.googleDrive` remember the last portable destination. `exportedAt` is updated on **import and export** — it is the last successful sync timestamp used for dirty detection ([#285](https://github.com/pskillen/codeplug-studio/issues/285)).

## Implementation status

| Slice                             | Status                                                                                                                                                                                                                                                                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts + envelope (#56)        | Shipped                                                                                                                                                                                                                                                                                                                               |
| Export serialiser (#57)           | Shipped                                                                                                                                                                                                                                                                                                                               |
| Import parser + validation (#58)  | Shipped — `studioSchemaVersion` 9; legacy SSB modes migrate on load ([#204](https://github.com/pskillen/codeplug-studio/issues/204)); composite channel override keys ([#336](https://github.com/pskillen/codeplug-studio/issues/336)); m×n scratch companion keys ([#1242](https://github.com/pskillen/codeplug-studio/issues/1242)) |
| Services (#59)                    | Shipped                                                                                                                                                                                                                                                                                                                               |
| Local file UI (#60)               | Shipped                                                                                                                                                                                                                                                                                                                               |
| App chrome Save + import sync     | Shipped ([#285](https://github.com/pskillen/codeplug-studio/issues/285))                                                                                                                                                                                                                                                              |
| Portable project id on first open | Shipped ([#361](https://github.com/pskillen/codeplug-studio/issues/361)) — `seedPreservingId` for unknown UUID on Home / Drive open                                                                                                                                                                                                   |
| mk2 import chrome (r2 #944)       | Shipped — `ProjectYamlFileDropzone` (v2 `FileDropzone`); `InterchangeOverwriteModal` on `ConfirmModal` / `ModalShell` ([#944](https://github.com/pskillen/codeplug-studio/issues/944))                                                                                                                                                |

## Testing

Directional golden fixtures — not round-trip as the primary gate ([DESIGN.md — Testing](../../../DESIGN.md#testing)):

- `__fixtures__/export/` — constructed aggregate → expected YAML
- `__fixtures__/import/` — hand-authored YAML → expected aggregate
- `src/test/system/nativeYamlInterchange.test.ts` — export → replace → reload (`npm run test:system`)

## Related

- [import-export hub](../README.md)
- [data-model](../../data-model/README.md)
- Cloud / merge follow-ups: epic [#499](https://github.com/pskillen/codeplug-studio/issues/499) · schema migration [#532](https://github.com/pskillen/codeplug-studio/issues/532)
