# Display conventions

Shared rules for **how values and chrome affordances are shown** in the UI. Part of the [UI interaction styleguide](README.md).

For list shells and Sort… / reorder, see [lists-and-ordering.md](lists-and-ordering.md). For operator-facing wording, see [help writing styleguide](../writing-styleguide/help-writing-styleguide.md).

## Frequencies (MHz)

Library channels store RX/TX frequencies as Hz internally (`rxFrequency` / related fields on `Channel`).

When displayed:

- **kHz-aligned** values are shown with **three decimal places**, e.g. `145.775 MHz`.
- **Sub-kHz** values keep enough decimal places to preserve the stored value (at least three), e.g. `10.150250 MHz`.

> **Studio note:** Prefer shared helpers under `src/app/lib/` (e.g. frequency formatters) over ad hoc per-route formatting when touching display code.

## Bands

Band labels use definitions in [bands.md](../bands.md). Lookup covers UK amateur allocations and common non-amateur receive services (broadcast, airband, marine, PMR446) as rows are added to `src/core/domain/bandPlan.ts`.

| Category                                              | Pill style                         | When shown                               |
| ----------------------------------------------------- | ---------------------------------- | ---------------------------------------- |
| Amateur (`amateur`)                                   | Solid fill, white label text       | Frequency in an Ofcom amateur allocation |
| Non-amateur (`broadcast`, `airband`, `marine`, `pmr`) | Outline, coloured border and label | Frequency in a documented service range  |

When RX and TX fall on different bands, show one pill per band (split operation). Unknown frequency: no pill or "—".

**Disambiguation:** broadcast LW (148.5–285 kHz) and amateur 136 kHz (135.7–137.8 kHz) use different IDs and colours — see the disambiguation table in [bands.md](../bands.md).

## Channel modes

Mode pills and map marker colours use definitions in [channel-modes.md](../channel-modes.md) via `src/app/lib/channelModes.ts`.

### Mode summaries

A channel's modes show as one chip each: the mode label on its colour, then a one-line summary in monospace (`ModeSummaryChip`, `ChannelModeSummaries`). Summaries follow the channel's identity (callsign, then name) and never replace it. With two or more modes the main mode comes first with a coloured border; there is no `*` or "(primary)".

| Mode   | Summary                                                                                         | Example                |
| ------ | ----------------------------------------------------------------------------------------------- | ---------------------- |
| FM, AM | TX tone `T x`, RX tone `R x`, both equal `T/R x`; DCS as stored (`D023N`); `12.5k` for 12.5 kHz | `T/R 103.5 12.5k`      |
| SSB    | Sideband                                                                                        | `USB`                  |
| DMR    | Colour code, timeslot, talk group (`TG`) or private contact (`PC`)                              | `CC1 TS2 TG2351`       |
| NXDN   | RAN (`RAN1/2` when RX and TX differ), `NXDN96`, talk group or contact                           | `RAN1 TG65000`         |
| D-STAR | UR call, then RPT1                                                                              | `→ CQCQCQ via GB7XX B` |
| YSF    | TX DG-ID, `RX DG` when a filter is set, `VW` when PTT sends it                                  | `DG12 RX DG34 VW`      |
| M17    | CAN and destination, with `ALL` for broadcast                                                   | `CAN 3 → ECHO`         |
| Tetra  | MCC-MNC, then talk group (or GSSI)                                                              | `234-1 TG9`            |

Values are library values (talk-group numbers, codes, tones), never export wire strings. Phone list lines show the plain joined pills (no summary), with the main mode bordered. Zone member rows and pickers keep plain pills.

## Channel naming

Wire-name composition for CPS export lives at the import/export boundary. In library UI:

| Field / control | Rule                                                                   |
| --------------- | ---------------------------------------------------------------------- |
| **Callsign**    | Repeater search key; map marker label when set                         |
| **Name**        | Human qualifier in lists and detail — not the composed CPS wire string |
| **Comment**     | Internal notes; not exported to CPS                                    |

### Channel identity: callsign and name together

**Callsign is at least as important as name for a fixed station** — it is the licensed identifier (what Ofcom or a foreign administration actually cares about), while `name` is an operator-chosen convenience label. Not every channel has one (simplex, PMR446, marine, satellites), but **where a channel has a callsign, it outranks the name**.

The rule: **wherever a channel is identified, show its callsign and its name together**, callsign first, name alone when there is no callsign. Leaving either out needs a clear, written reason (for example a CPS wire-name preview, which shows the exported string).

- **Channel editor heading:** `<Callsign> <Name>` when a callsign is set, falling back to name alone.
- **List / table rows:** lead with callsign (+ band) on its own line, name below — not the other way round. A table that splits them into columns puts **Callsign** before **Name** and shows `—` when it is empty.
- **Phone identity lines:** bold callsign, then `· name`.
- **Selection checkboxes:** a checkbox that selects a channel is named "Select <callsign — name>" ("Select <name>" without a callsign, "Select channel" with neither), never by its id. Tables pass `DataTable`'s `rowLabel`.
- **Pickers, comboboxes, member rows, map tooltips and popups, confirm dialogs:** callsign and name, not name alone.
- **Search** on any channel table or picker matches callsign as well as name.
- **Sort:** where a table sorts by name, offer callsign too.

New channel tables, pickers and summaries must follow this from the start; agents get it as a rule ([`.claude/rules/channel-identity.md`](../../../.claude/rules/channel-identity.md), mirrored in `.cursor/rules/`).

CPS wire naming rules: [callsigns.md](../callsigns.md) and per-format channel docs under `docs/reference/export-formats/<format>/`.

## Icons

The SPA uses [Tabler Icons](https://tabler.io/icons) via `@tabler/icons-react` — the set Mantine documents and examples use.

### Sizes and stroke

Shared constants live in `src/app/lib/iconSizes.ts`:

| Constant           | Value | Use                                          |
| ------------------ | ----- | -------------------------------------------- |
| `ICON_SIZE_NAV`    | 16    | Navbar `NavLink`, back links, inline anchors |
| `ICON_SIZE_ACTION` | 18    | `ActionIcon`, compact buttons                |
| `ICON_STROKE`      | 1.5   | All Tabler icons                             |

Membership **remove from list** and entity **delete** both use trash at `ICON_SIZE_NAV` — see [README — Remove from list vs delete](README.md#remove-from-list-vs-delete-entity).

### When to use icons

- **Do:** navigation, primary actions (New, Edit, Delete, Save, Import, Export), icon-only controls with `aria-label`.
- **Don't:** table cells, `Badge`/band pills, mode labels, checkbox labels, or section headers unless they clearly aid grouping.

Pass icons via Mantine `leftSection` (or `rightSection` for forward arrows) and **keep the text label**.

### Imports

Import icons by name per file — e.g. `import { IconSettings } from '@tabler/icons-react'`. Do not barrel-re-export from a shared icons module (hurts tree-shaking).

## Primary + contextual navigation

Desktop (`sm+`): v2 `AppShell` top tabs. Narrow viewports: `BottomTabBar` instead of the tab row — elevated chrome (accent top border, upward shadow, surface background) so primary nav is discoverable ([#962](https://github.com/pskillen/codeplug-studio/issues/962)). Section sub-views use a horizontally scrollable `ContextualStrip` (Library entity types, Tools, Help, build detail, …).

Wide `DataTable` (v2) layouts scroll horizontally inside the table shell on narrow viewports; flexible columns keep an `8rem` min floor so overflow engages ([#962](https://github.com/pskillen/codeplug-studio/issues/962)). Page horizontal gutters tighten on narrow viewports (`--dsv2-page-padding-x`: 8px at ≤48em, 32px above); list-variant tables bleed their grid to the viewport edge while filters and titles stay inset ([#1024](https://github.com/pskillen/codeplug-studio/issues/1024)). Long list tables keep their header row on screen while the page (or the mobile map sheet) scrolls, and library tables whose first column is the identity (Channels, Talk groups, RX group lists, Scan lists) pin it on the left, with the selection checkbox, while the table scrolls sideways ([#1516](https://github.com/pskillen/codeplug-studio/issues/1516)) — `DataTable` `stickyHeader` (default on for `variant="list"`) / `stickyFirstColumn`; on phones a pinned column would take most of the width, so those tables show a per-row identity line (checkbox, bold callsign, name, then band / mode pills on one non-wrapping row) on top that does not scroll sideways, with the remaining columns scrolling under it (`mobileIdentity`); never put `overflow` on an ancestor of a table. Maps on library list pages keep the page gutter — they do not edge-bleed.

Strip destinations: `src/app/nav/contextualStripItems.ts` and `useBuildContextualStrip` for trait-shaped build nav. Filter state prefers URL search params where implemented.

Strip labels should match list page titles ([README — Page shells](README.md#page-shells)) where they describe the same destinations.

Shared entity icons: `src/app/nav/entityNavIcons.ts`; build-only icons are set on `buildNavItems` in `src/app/routes/builds/nav.ts`.

## In-page section jump-nav

For a **single long editor form** with several distinct panels (not app-level primary/contextual nav above), give each `Panel` an `id` and render a sticky `SectionNav` strip between the header and the scroll body — see the channel editor ([#1265](https://github.com/pskillen/codeplug-studio/issues/1265)) for the reference implementation.

- `SectionNav` items take `{ id, label }` — `active` and the `onChange` payload match `id`, not the label. Plain `string[]` items still work (label-as-id) for callers that don't need scroll-spy.
- Drive the active item with a scroll-spy hook (`useSectionScrollSpy(ids)` — `IntersectionObserver`, top-biased `rootMargin`, returns the topmost intersecting id) rather than hand-rolled scroll-position math.
- A cross-link from one panel to another (e.g. a read-only summary line that jumps to the panel holding the editable field) calls the same section-scroll helper (`scrollToPageSection(id)`) the nav uses — don't duplicate the scroll logic.
- Sticky on **both** desktop and mobile; sits below any higher-priority sticky chrome (e.g. below `StickyFooter`'s z-index).
- Only reach for this when a form has enough panels that scrolling past earlier ones to reach a later one is a real cost — not every multi-panel editor needs it.

## Export and write warnings

Use [WarningsList](../../../src/app/components/egress/WarningsList/WarningsList.md) for file and Write checks. Show problems first, then losses, settings and routine facts. Give each outcome its own row, count and unit. An inspection replaces the summary in the same space. Provide labelled comparisons, search and a keyboard route back. Keep the override summary separate from event counts. A matching choice is still an override. Use a heading, consequence and affected identities, with colour as a secondary cue.

Use full mode before export or Write, problems mode for build findings on Review and recap after completion. Keep transmit exceptions visible beside the receipt and during inspection. Live examples are under Feedback at `/styleguide/feedback`.

## Neutral-default segmented controls

`GradientSegmentedControl`'s colour fitting is value-aware: a neutral option (conventionally `'default'`, or `'auto'` when that reads better for the field) is excluded from palette fitting via `neutralValues` and renders with **no** colour override, rather than absorbing a palette slot a short scheme didn't have spare. Use `layout="row"` (label/description left, control right, collapsing to full-width stacking on mobile) instead of `fullWidth` when a 2–3-option control doesn't need to dominate a panel's width — see [GradientSegmentedControl.md](../../../src/app/components/ui/GradientSegmentedControl.md).

## Related

- [Styleguide hub](README.md)
- [Lists and ordering](lists-and-ordering.md)
- [bands.md](../bands.md) · [channel-modes.md](../channel-modes.md) · [callsigns.md](../callsigns.md)
- [app-shell](../../features/app-shell/README.md)
