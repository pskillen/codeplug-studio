# WarningsList

## Purpose

Render export/write warning lists the same way everywhere: one row per outcome, including matching and unused choices. Channel labels show callsign before name when available.

## Props

| Prop              | Type                                        | Description                                                                        |
| ----------------- | ------------------------------------------- | ---------------------------------------------------------------------------------- |
| `warnings`        | `readonly ExportWarning[]`                  | Structured warnings from core export/write projection.                             |
| `mode`            | `'full' \| 'problems' \| 'chip' \| 'recap'` | Layout for step 1, Review, tight space, or Done recap.                             |
| `channelSettings` | `ChannelBehaviourSummary`                   | Counts, labels and choices from the checked output                                 |
| `settingsLink`    | `{ buildId, onClose }`                      | Close the dialog and return to Channel behaviour                                   |
| `operation`       | `'write' or 'export'`                       | Name the upcoming action                                                           |
| `channelLabel`    | `(entityId: string) => string \| undefined` | Optional map from channel library id to display label (callsign then name).        |
| `emptyText`       | `string`                                    | Shown in `full` and `recap` when there are no warnings (default `"No warnings."`). |
| `testId`          | `string`                                    | Root `data-testid` (default `warnings-list`).                                      |

## Usage

```tsx
import { WarningsList } from '@app/components/egress';

<WarningsList
  warnings={projectionWarnings}
  mode="full"
  channelLabel={(id) => channelById.get(id) && channelDisplayLabel(channelById.get(id)!)}
/>;
```

## Behaviour

- **Full** orders problems, losses, choices and routine information. Open a group to compare values. Search, page and return to the same group. The picker wraps above results on narrow screens. A dot at the end of a name marks a trailing space.
- **Problems** keeps the original severity and the transmit exception. Editing links are available only before a connection or delivery.
- **Chip** lists meaningful counts and outcomes. Never add channel counts to message counts.
- **Recap** keeps problems and structured omissions in sight. **Full report** reopens the comparisons. Check write and delivery have separate results.
- `reportGroups.ts` uses typed outcomes and producer topics. Keep the full text of an unstructured message. Every general problem has its own row and is readable without a click, even when several share a topic. Grouping never changes a warning’s severity. `outputReport.ts` collects explanatory choices without adding warnings to the write gate.
- RadioFoundry can report a name in both the projection and the encoded image. Reconcile matching records one for one using identity, result and severity. Preserve distinct output keys and unknown IDs.

## Related

- [BuildDefaultNote](../../builds/BuildDefaultNote.md)
- [Import / export feature hub](../../../../../docs/features/import-export/README.md)
- `reportGroups.ts` groups outcomes and uses `formatExportWarnings.ts` for limits and default notes.
- [display.md](../../../../../docs/reference/styleguide/display.md) — where each mode is used
