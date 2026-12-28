# KtWp12Mm9pdyReviewSections

## Purpose

The KT-WP12 MM9PDY's part of the Write stepper's Review step: what is in the radio's memory, the backup, whose
settings go, and what a load means for the radio. `registerKtWp12Mm9pdyReview.tsx` registers it, and the radio's Review gate, for that descriptor.

## Props

`KtWp12Mm9pdyMemorySection` takes `gate`, a `KtWp12Mm9pdyLoadGate` made once per Review from the open session.
`KtWp12Mm9pdySettingsSection` takes `plan`, the gate's `settingsPlan`. `KtWp12Mm9pdyLoadSection` takes `check`, how the calibration check stood before the load.

| Gate                                       | Meaning                                                                                        |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `memory`                                   | What the radio said about its memory                                                           |
| `needsBackup`                              | The memory isn't an MM9PDY codeplug, so a load needs a saved backup first                      |
| `saveBackup()`                             | Packs the memory as read, saves the file, and once that ended well records what the file holds |
| `settingsPlan`                             | The settings the load sends, whose they are and what they change                               |
| `check`, `doneNote()`                      | How the calibration check stood before the load, and the sentence Done shows after it          |
| `setSaved()`, `setReplace()`, `canWrite()` | The user's two answers, and whether Write may be pressed                                       |

## Usage

```tsx
const gate = KtWp12Mm9pdyLoadGate.for(session); // null for any other radio
reviewSectionsFor(descriptor, { ...ctx, gate });
```

## Behaviour

- **A memory of ours, finished or not:** says which, offers **Save backup now**, asks for nothing.
- **Anything else:** a red note that the backup may be the only copy, the backup, and two boxes: "I've saved
  _file_" (off until a file was saved, and cleared by saving again) and "Replace what is in this radio."
- **Saving:** a save that failed says why, and one that hasn't ended says so. Neither counts as saved, and a file saved
  before stays valid. A browser can't tell whether a file was saved, so there the user's tick is what says it.
- The answers live in the session's `SafetyBackup`. The function that sends the load checks it again, so a gate that lets
  go too early sends nothing.
- **Radio settings:** says whether the build's, the radio's own or the defaults are sent, names the transmit ranges,
  adds that the radio also keeps to its own band limits, and lists every change to what the radio holds, ranges first.
  A radio that keeps its own settings can have some too: what
  Studio can't send back as it is, such as a value out of bounds. The defaults, no range at all, and ranges wider than
  the defaults each get an orange note, which for the defaults names the ranges. None of it holds up Write. The build's settings reach the load through
  `RadioWriteExtras.organisation`.
- **Before you write**, always: nobody has tried this on a radio, how the calibration check stands and that a write doesn't change it, and what a
  write that stops part-way or is cancelled leaves behind.

## Related

- [SafetyBackupSteps](../../KtWp12Mm9pdyRestore/SafetyBackupSteps.md), shared with Restore
- [CalibrationCheckNote](../../KtWp12Mm9pdyRestore/CalibrationCheckNote.md)
- [reviewSections](../reviewSections.md)
- [Radio home](../../../../../../docs/reference/radios/qyt/kt-wp12-mm9pdy/README.md)
