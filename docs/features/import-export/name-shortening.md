## Purpose

Export-time channel wire name composition and shortening. Runs at the CPS boundary — library CRUD does not enforce name length caps.

**Tracking:** [#90](https://github.com/pskillen/codeplug-studio/issues/90), talk group abbrev [#110](https://github.com/pskillen/codeplug-studio/issues/110), hyphenated sets [#582](https://github.com/pskillen/codeplug-studio/issues/582) (epic [#581](https://github.com/pskillen/codeplug-studio/issues/581))

**Code:** `src/core/domain/channelNaming.ts`, `src/core/import-export/channelExpansion/shortenName.ts`, `exportWireNames.ts`, `talkGroupWireNames.ts`, `listWireNames.ts`, `multiMode.ts`, `multiTalkGroup.ts`, `multiTalkGroupWireName.ts`

Shortening is **shared** in `channelExpansion/` — format adapters only supply the profile `nameLimit` (e.g. CHIRP UV-5R = 12). There is no per-format rename path. CPS CSV, Web Serial, NeonPlug (where shipped), and wire preview all call the same `applyWireNameLimits` / `assembledChannelExportWireName` helpers — `Channel.abbreviation` is a shorten-time strategy on every pathway, not an unconditional compose substitute.

## Pipeline

1. **Compose** — `composeChannelWireName` from callsign, name, and export name mode (browser fallback setting).
2. **Build override** — `channelOverrides.wireName` on the format build (if set).
3. **Multi-mode expansion** — per-mode suffix rows (`-F`, `-D`, `-Y`, `-DS`, …) when `expandModes` is true and multiple `modeProfiles` exist ([#89](https://github.com/pskillen/codeplug-studio/issues/89)).
4. **Multi-talkgroup expansion** (DM32-style formats) — `composeMultiTalkGroupWireName` + `applyMultiTalkGroupWireNameLimits` when RX group lists fan out to one row per member ([#110](https://github.com/pskillen/codeplug-studio/issues/110)); see [multi-talkgroup-expansion.md](../../reference/multi-talkgroup-expansion.md).
   - **Anytone RX fan-out:** when expansion emits rows, the pre-expansion site label is composed **without** reserving a phantom lean channel name in the shared `reserved` set — only exported expanded (and scratch) rows are finalized and reserved ([#370](https://github.com/pskillen/codeplug-studio/issues/370)).
   - **No-callsign sites:** `suffix_tg_number` / `suffix_tg_abbrev` modes derive the two-character suffix from `Channel.abbreviation` or `name`, not from a `uniqueWireName` disambiguation suffix (` 2`, ` 3`, …) on the site wire label.
5. **Shorten** — `applyWireNameLimits` / `finalizeWireName` for channels; `applyTalkGroupWireNameLimits` for talk groups in `Contacts.csv` and FK columns when `shortenNames` is true and the name exceeds `maxNameLength`; `applyListWireNameLimits` for zone, scan list (Anytone), RX group list, and OpenGD77 private contact wire names at export and wire preview.
   - **Library abbrev:** when **Use abbreviations from library** is on (default), prefer `Channel.abbreviation` and `TalkGroup.abbreviation` before dictionary / vowel strategies; multi-mode suffixes (`-F`, `-D`, …) are preserved on channels. Multi-talkgroup **channel** suffixes use `talkGroupMemberSuffix` (legacy `append` mode) and `fixedSuffix` (TG-first compose modes) in `shortenWireName`. Regenerate `dictionary.generated.ts` via `npm run generate:abbreviations` (runs automatically before `test` and `build`).
   - **Hyphen-aware dictionary:** after peeling mode suffixes, each whitespace token is abbreviated as a whole first (so keys like `PMR-446` still match), then split on `-` so parts can hit the dictionary (`PMR446-1` → `PMR-1`).
   - **Designator protection:** pure digits and short alnum designators with digits (≤5 chars, e.g. `S20`, `SU24`, `U280`) skip vowel-squeeze and are preferred when truncating.
   - **Hyphenated callsigns:** a callsign with a 1–2 character hyphenated suffix (`GB3IM-S`, `GB3IM-C`) is one protected unit — never split, abbreviated or segment-dropped — so sibling repeaters on one base callsign stay distinct ([#2072](https://github.com/pskillen/codeplug-studio/issues/2072)).
   - **Leading hyphen-segment drop:** when still over budget and the stem contains `-`, drop leftmost unprotected segments before hard truncate (`UHF-SU24` → `SU24` under a 7-char limit). Space-separated place names are not dropped this way.
   - **Hard truncate:** prefers a trailing protected segment when present, instead of always left-slicing the stem.

## Operator settings

[`ExportNameSettingsFields`](../../../src/app/components/builds/ExportNameSettingsFields.md) — the Naming section of [`ExportBuildSettingsSections`](../../../src/app/components/builds/ExportBuildSettingsSections.md) on `/builds/:id/export` — persists preferences on the **build row** (`build.exportSettings`), one capability-gated tree shared by every target:

| Field                        | Effect                                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `shortenNames`               | Enable abbreviation shortening (default on)                                                                             |
| `maxNameLength`              | Override profile `nameLimit`                                                                                            |
| `nameModeOverride`           | Default name style when no build wire override is set                                                                   |
| `useChannelAbbreviation`     | Prefer `Channel.abbreviation` before dictionary shortening (default on)                                                 |
| `useTalkGroupAbbreviation`   | Prefer `TalkGroup.abbreviation` when shortening talk-group wire names and multi-talkgroup channel suffixes (default on) |
| `exportZoneDerivedScanLists` | Master toggle for zone-derived scan list export (default on); per-zone flags on the Zones page still apply              |

[`LibraryAbbreviationsFields`](../../../src/app/components/builds/LibraryAbbreviationsFields.md) shows `useChannelAbbreviation` / `useTalkGroupAbbreviation` as one **Use abbreviations from library** group — per-kind switches when both are relevant (Naming section), a single switch scoped to one kind on entity-scoped cards (e.g. the Channels wire-preview page). The two stored fields stay independent; the UI no longer collapses them into one write-both boolean.

A one-time browser-`localStorage` legacy migration (`legacyExportSettingsFromLocalStorage` in `src/app/lib/migrateLegacyExportSettings.ts`) copies any values a returning operator still has from the pre-build-row era onto their first build, then clears the keys. There is no live `localStorage` store anymore.

Wire preview and export share DM32 expansion: no multi-mode rows; RX-list fan-out when a channel references a multi-member RX group list.

## Warnings are structured, not parsed text

`ExportResult.warnings` is a discriminated `ExportWarning[]` (`src/core/import-export/exportWarning.ts`) — `wire_name` (with a `remediation`: `shortened` | `disambiguated` | `truncated` | `over_limit`), `member_cap`, `unlinked`, or `general`. `pushWireNameLengthWarning` / `pushWireNameCollisionWarning` push these objects directly; the UI (`formatExportWarnings.ts`) groups by kind/severity with no text parsing. Yellow-alert framing = `severity: 'problem'` (disambiguated, truncated, over-limit, member-cap, unlinked, general); the neutral "names shortened" info accordion = `severity: 'info'` (clean `shortened` remediation) — this was already true from the operator's point of view before the struct existed ([#1099](https://github.com/pskillen/codeplug-studio/issues/1099)); the struct just makes it the mechanism instead of a regex bank.

**Problems vs notes for wire names:** a clean shortening that fits within the profile limit (`remediation: 'shortened'`, `severity: 'info'`) is a **note**. Truncation that still exceeds the limit (`truncated`), export while still over the limit (`over_limit`), or disambiguation after a collision (`disambiguated`) are **problems**.

## Related

- [wire-preview.md](wire-preview.md) — UI workflow
- [wire-name-composition.md](../builds/wire-name-composition.md) — traits → fields matrix for generated names
- DM32 epic [#503](https://github.com/pskillen/codeplug-studio/issues/503) / export [#37](https://github.com/pskillen/codeplug-studio/issues/37)
- [OpenGD77 profiles](opengd77/README.md) — per-radio `nameLimit`
- [multi-talkgroup-expansion.md](../../reference/multi-talkgroup-expansion.md) — RX-list fan-out rules
- [DM32 talkgroups wire reference](../../reference/export-formats/dm32/talkgroups.md) — CPS column detail (tier 3)
