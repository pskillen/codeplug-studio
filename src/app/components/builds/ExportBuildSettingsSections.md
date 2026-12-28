# ExportBuildSettingsSections

## Purpose

One capability-gated section tree for export/write preference controls on the build
**Export** page — every target (Anytone included) shares the same section headings and
order. Individual controls within a section gate on `build.radioTargetId` catalog traits
/ compatible formats; the tree itself no longer forks.

## Section order

1. **Channel eligibility** — RF range filter (`FrequencyRangeEligibilityFields`)
2. **What gets exported** — per-entity-kind "not linked" inclusion switches; hidden
   entirely for flat-memory targets (no zone/channel linkage concept)
3. **Naming** — name style, contact naming (where shown), shorten + length, library
   abbreviations (`ExportNameSettingsFields`)
4. **Channel expansion** — m×n expansion + scratch channels; shown when the radio target
   has the `mxnChannelExpansion` trait
5. **Organisation** — default scan behaviour, or (dedicated-scan-list radios) guidance
   that scan lists use library membership + per-channel assignment instead of an export
   default, plus zone-derived scan list creation and AT-D890UV scan timing where
   applicable
6. **Channel behaviour** — build defaults that replace the library's for channels set
   to Default, always shown; a channel's own setting beats them
7. **Digital ID directory** — `ExportDirectoryProjectionFields`; self-gates and renders
   nothing when the target has no dual-bank directory trait
   8a. **Put Zone on a P-key** — RT95 MM9PDY target only. Optional (`exportSettings.rt95ZoneKey`, off by default); P1-P6 and FUNC group 1/2. Write sets that one key to DIR.
8. **MM9PDY key assignment** and **MM9PDY channel distance** — MM9PDY AT-D890UV and
   DM-32UV targets only. The distance unit (`exportSettings.channelDistanceUnit`, km
   default) is written into the channel location table header on Write
   ([#1383](https://github.com/pskillen/codeplug-studio/issues/1383))

These section names are the vocabulary phase 8's Resolution view attributes values to
("build export settings → Naming", …) — rename here and there together.

## Props

| Prop                      | Type                                    | Description                                                                       |
| ------------------------- | --------------------------------------- | --------------------------------------------------------------------------------- |
| `build`                   | `FormatBuild` / `RadioBuild`            | Active radio build                                                                |
| `formatId`                | `string`                                | Active egress format — pathway copy only (e.g. naming card “radio write” wording) |
| `profileId`               | `string`                                | Active egress profile — directory projection trait gates                          |
| `saving`                  | `boolean`                               | Disables controls while persisting                                                |
| `settingsError`           | `string \| null`                        | Inclusion save error message                                                      |
| `profileNameLimit`        | `number?`                               | Active pathway wire name cap for naming fields                                    |
| `resolvedSettings`        | `ResolvedBuildExportSettings`           | Merged radio defaults + stored `exportSettings`                                   |
| `formatDefaults`          | `FormatExportDefaults`                  | Catalog **default egress** format defaults for scan inclusion hint                |
| `defaultScanValue`        | `DefaultScanInclusion`                  | Effective default scan behaviour                                                  |
| `buildDefaultNotes`       | `readonly BuildDefaultExportWarning[]?` | What the build's channel defaults change (see `ChannelBehaviourExportOverrides`)  |
| `onExportSettingsPatch`   | `(patch) => void`                       | Persists `build.exportSettings` partial updates                                   |
| `onExportInclusionChange` | `(field, checked) => void`              | Persists unlinked entity inclusion flags                                          |

## Behaviour

- Projection visibility (scan inclusion, m×n, zone-derived scan, contact name mode) is
  gated by **`build.radioTargetId`** catalog traits / compatible formats — not the
  active egress `profileId`. Switching pathways must not show or hide these controls.
- **Channel expansion** appears when the radio target includes `mxnChannelExpansion`.
  Labels use [DESIGN.md — Glossary](../../../DESIGN.md#glossary) terminology
  (`m×n channel expansion`).
- **Scratch channels** toggle is enabled only when m×n expansion is on; turning
  expansion off clears scratch.
- **Create scan lists from zones** (zone-derived scan lists) is shown when the radio
  catalog lists a `dm32` or `anytone` compatible egress. No CPS filename in the label —
  it applies the same on radio-io Web Serial write, which has no CPS file at all.
- **AT-D890UV** scan-list timing fields render inline in the Organisation section
  (`AtD890ScanListTimingFields`) when `radioTargetId === 'anytone-at-d890uv'`.
- Dual-bank CPS (`SeparateDigitalIdList`, Anytone included since
  [#1433](https://github.com/pskillen/codeplug-studio/issues/1433)) uses
  `ExportDirectoryProjectionFields` — **Include contacts** / **Include ID directory**.
  On Anytone they choose the ID database file rows; contacts
  always go to the talk-group file. Radios with the `idDatabaseFieldChoice` trait (AT-D890UV)
  also get an **ID database fields** control (`exportSettings.idDatabaseFields`:
  `essentials`, the default, or `all`) when the build writes over Web Serial; the library
  keeps every field. The component returns `null` (no empty card) when the trait does not
  apply.
- **Naming** delegates to [`ExportNameSettingsFields`](./ExportNameSettingsFields.md) —
  see that sidecar for the abbreviations / shorten-length grouping.

## Related

- [ExportNameSettingsFields.md](./ExportNameSettingsFields.md)
- [LibraryAbbreviationsFields.md](./LibraryAbbreviationsFields.md)
- [BuildEntityExportSettingsCard.md](./BuildEntityExportSettingsCard.md)
- [docs/features/import-export/anytone/export-projections.md](../../../docs/features/import-export/anytone/export-projections.md)
- [wire-preview.md](../../../docs/features/builds/wire-preview.md)
- [#658](https://github.com/pskillen/codeplug-studio/issues/658) — radio-target trait gating
- [#1218](https://github.com/pskillen/codeplug-studio/issues/1218) — one export-settings tree for every target
