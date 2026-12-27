# KtWp12Mm9pdyReviewSections

## Purpose

The KT-WP12 MM9PDY's part of the Write stepper's Review step: what is in the radio's memory, the backup, and what a load
means for the radio. `registerKtWp12Mm9pdyReview.tsx` registers it, and the radio's Review gate, for that descriptor.

## Props

`KtWp12Mm9pdyMemorySection` takes `gate`, a `KtWp12Mm9pdyLoadGate` made once per Review from the open session.
`KtWp12Mm9pdyLoadSection` takes nothing.

| Gate                                       | Meaning                                                                     |
| ------------------------------------------ | --------------------------------------------------------------------------- |
| `memory`                                   | What the radio said about its memory                                        |
| `needsBackup`                              | The memory isn't an MM9PDY codeplug, so a load needs a saved backup first   |
| `saveBackup()`                             | Packs the memory as read, offers the file, and records what that file holds |
| `setSaved()`, `setReplace()`, `canWrite()` | The user's two answers, and whether Write may be pressed                    |

## Usage

```tsx
const gate = KtWp12Mm9pdyLoadGate.for(session); // null for any other radio
reviewSectionsFor(descriptor, { ...ctx, gate });
```

## Behaviour

- **A memory of ours, finished or not:** says which, offers **Save backup now**, asks for nothing.
- **Anything else:** a red note that Studio can't put the old data back yet, the backup, and two boxes: "I've saved
  _file_" (off until a file was offered, and cleared by saving again) and "Replace what is in this radio."
- The answers live in the session's `SafetyBackup`. The function that sends the load checks it again, so a gate that lets
  go too early sends nothing.
- **Before you write**, always: nobody has tried this on a radio, the radio won't transmit after the write, and what a
  write that stops part-way or is cancelled leaves behind.

## Related

- [reviewSections](../reviewSections.md)
- [Radio home](../../../../../../docs/reference/radios/qyt/kt-wp12-mm9pdy/README.md)
