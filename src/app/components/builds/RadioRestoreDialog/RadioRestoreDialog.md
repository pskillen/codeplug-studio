# RadioRestoreDialog

## Purpose

Modal dialog for **Restore** on the Backup / Restore tab: the same `EgressShell` frame as Write (Connect → Review → Restoring → optional Restart → Done).

> **Bluetooth.** `open(backup, regionIds, link)` opens the session on the chosen link. Over Bluetooth, Review shows the radio's `restoreReviewNote` and Done its `doneNote` (`view.linkReviewNote`, `view.linkDoneNote`). A drop or Cancel after the first `W` shows the partial-restore copy ("press Restore again", retry button **Restore again**); before it, "Nothing was written", unless an earlier restore stopped part way (see [ErrorPanel](../../egress/ErrorPanel/ErrorPanel.md)): then a retry that sends nothing, a cancelled one too, says the radio may still hold part of that restore and offers **Reconnect and try again**, and Review says the same. **Restore again** after a part restore connects again (over Bluetooth to the radio already chosen, with no chooser) and goes back to Review.

## Props

| Prop      | Type                 | Description                                      |
| --------- | -------------------- | ------------------------------------------------ |
| `options` | `WriteShellOptions`  | Radio label, restart seconds, success note, etc. |
| `view`    | `RestoreFlowView`    | Step, pre-flight, review facts, progress, errors |
| `actions` | `RestoreFlowActions` | Close, cancel, restore, retry, Back to Export    |

## Usage

```tsx
const flow = useRadioRestoreFlow({ egress, descriptor, profileId });
<RadioRestoreDialog
  options={resolveWriteShellOptions(egress, descriptor)}
  view={flow.view}
  actions={flow.actions}
/>;
```

## Behaviour

- **Connect:** port picker, then `PreflightCard` (model, full serial, serial match). Identity mismatch refuses with `retry: 'none'`.
- **Review:** always shown; names the radio and backup serial in full; range-change note when the AT-D890 range differs; destructive **Restore to this radio**.
- **Restoring:** `StageProgress` with the adapter’s `restore` plan.
- **Restart:** countdown when `restartAfterEndSeconds > 0`; no check step.
- **Done:** green summary, radio `successNote` when set, **Back to Export**.

Errors use [`ErrorPanel`](../../egress/ErrorPanel/ErrorPanel.md).

## Related

- [backup-restore.md](../../../../docs/features/radio-read-write/backup-restore.md)
