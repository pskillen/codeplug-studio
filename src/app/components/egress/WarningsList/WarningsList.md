# WarningsList

## Purpose

Render export/write warning lists the same way everywhere: problems and notices open, details folded behind a count, channel wire-name rows showing callsign then name when an `entityId` is present.

## Props

| Prop              | Type                                        | Description                                                                        |
| ----------------- | ------------------------------------------- | ---------------------------------------------------------------------------------- |
| `warnings`        | `readonly ExportWarning[]`                  | Structured warnings from core export/write projection.                             |
| `mode`            | `'full' \| 'problems' \| 'chip' \| 'recap'` | Layout for step 1, Review, tight space, or Done recap.                             |
| `channelSettings` | `ChannelBehaviourSummary`                   | Counts from the checked output                                                     |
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

- **Full** shows the applicable override summary, problems, open behaviour notices and folded details. The settings link is available before connecting or downloading.
- **Problems** shows only build problems, including Allow TX over an inherited or explicit RX-only default. Inspection stays in the dialog.
- **Chip** counts problems, notices and details separately via `formatExportWarnings`.
- **Recap** keeps transmit exceptions above the folded details.
- Name shortening rows use `channelLabel` for the original when available. The exported side keeps the wire name.

## Related

- [BuildDefaultNote](../../builds/BuildDefaultNote.md)
- [Import / export feature hub](../../../../docs/features/import-export/README.md)
- `formatExportWarnings.ts` — grouping logic
- [display.md](../../../../docs/reference/styleguide/display.md) — where each mode is used
