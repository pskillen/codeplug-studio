# SafetyBackupSteps

## Purpose

Save what a KT-WP12 MM9PDY holds now and, where that is asked, tick that the file is saved and that the memory may be
replaced. Shared by the Write stepper's Review and by Restore.

## Props

| Prop           | Type                     | Description                                           |
| -------------- | ------------------------ | ----------------------------------------------------- |
| `gate`         | `KtWp12Mm9pdyBackupGate` | Holds the answers and saves the file                  |
| `required`     | `boolean`                | Shows the two boxes. Without it, saving is an offer   |
| `replaceLabel` | `string`                 | The second box: what the user agrees to have replaced |

## Usage

```tsx
<SafetyBackupSteps gate={gate} required replaceLabel="Replace what is in this radio." />
```

## Behaviour

- "I've saved _file_" stays off until a file was saved, and saving again clears it.
- A save that failed says why, one that hasn't ended says so, and neither counts.
- It decides nothing: the adapter's `SafetyBackup` is checked where the frame is sent.

## Related

- [KtWp12Mm9pdyReviewSections](../RadioWriteStepper/ktWp12Mm9pdy/KtWp12Mm9pdyReviewSections.md)
- [KtWp12Mm9pdyRestorePanel](KtWp12Mm9pdyRestorePanel.md)
