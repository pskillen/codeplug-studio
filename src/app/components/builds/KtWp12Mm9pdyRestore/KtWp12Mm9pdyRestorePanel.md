# KtWp12Mm9pdyRestorePanel

## Purpose

The **Use a saved backup** section on the Backup / Restore page of a KT-WP12 MM9PDY build: choose this radio's backup, then
**Allow transmitting** or **Restore this backup**. `KtWp12Mm9pdyRestoreDialog` shows the job itself.

## Props

| Prop       | Type                  | Description                                            |
| ---------- | --------------------- | ------------------------------------------------------ |
| `busy`     | `boolean`             | Another job runs: nothing can be chosen or started     |
| `serialOk` | `boolean`             | The browser can use the cable                          |
| `onStart`  | `(job, file) => void` | `'restore'` or `'allow'`, with the checked backup file |

The dialog takes `view` and `actions`, both from `useKtWp12Mm9pdyRestore`.

## Usage

```tsx
const job = useKtWp12Mm9pdyRestore({ egress, descriptor, onCheck: setCheck });

<KtWp12Mm9pdyRestorePanel busy={job.view.open} serialOk={serialOk} onStart={job.actions.start} />
<KtWp12Mm9pdyRestoreDialog view={job.view} actions={job.actions} />
```

## Behaviour

- `SavedBackup` checks the file as it is chosen. A file that isn't a whole, sound backup is refused here with the reason, and
  neither button works.
- **Restore** reads the radio, stops on Review for a fresh backup and two answers, and runs. **Allow transmitting** has no
  Review: the radio itself asks.
- For a backup made with the stock type, Review warns that it was read only once.
- When the file holds no complete MM9PDY codeplug, whichever type made it, Review says why and that the radio will only
  receive until a codeplug is written. Done says the same, from the same function (`onlyReceivesText`).
- While the radio asks its question the dialog names it and says that it asks for about half a minute. Cancel says what it
  left behind: nothing, or part of a restore.
- After a good check, Done says what to do when a VFO says "Set frequency".
- **Try again** starts from connecting, with a new backup and unticked boxes.
- `onCheck` gets what the radio last said about its calibration check, or `null` when a job left that open.
- The page leaves the section out where the radio type's Write is hidden.
- None of the conditions live here. The radio adapter checks them again where it sends.

## Related

- [SafetyBackupSteps](SafetyBackupSteps.md), [CalibrationCheckNote](CalibrationCheckNote.md)
- [Radio home](../../../../../docs/reference/radios/qyt/kt-wp12-mm9pdy/README.md#restoring-a-backup)
