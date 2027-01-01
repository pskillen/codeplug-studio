# reviewSections

## Purpose

What the Write stepper's Review step shows (#1393). `reviewSectionsFor(descriptor, ctx)` returns the generic sections every radio gets, then sections from per-radio providers, then the time estimate. Radios without settings or range support get identity, channels and time only.

## Props

`reviewSectionsFor(descriptor, ctx: ReviewContext)`; `ReviewContext` is `{ identity, parts, channelCount, contacts?, contactsChanged?, kepsCount, estimateSeconds, identityOnly, restartsAfterWrite, buildWarnings?, radioWarnings?, channelLabel?, atD890?, rt95?, gate? }`. A provider can also add rows to the identity block (`identityRows`) and content under the Channels line (`channelNotes`).

## Usage

```tsx
registerReviewSectionProvider({
  matches: (d) => d.modelIds.includes('AT-D890UV'),
  sections: (ctx) => [<RangeSection key="range" … />],
});
```

## Behaviour

- Generic sections: **This radio** (model, name and firmware where known, full serial; firmware caveats may sit under the Firmware line and never pause Review), **Channels** ("N channels will be written." when the codeplug is ticked), keps count when ticked, **Time**. **Contacts** shows `ctx.contacts` ([contactsText](./contactsText.ts)) notes as plain lines. Contacts removed, left out or changed since the last read (`reviewContactWarnings`) are in the notice at the top of the step instead, so they show without scrolling. It shows for the codeplug alone too, when the Write touches or keeps the radio's own contacts.
- `identityOnly`: radios whose read happens inside `upload()` show the ident only and say "Studio reads the rest of the radio while writing."
- The estimate is the write plan's total weight over the throughput measured during the read (`writeEstimate.ts`), never slower than the radio's `nominalBytesPerSecond` (descriptor; default 16 kB/s, AT-D890UV 100 kB/s). The measured rate runs low because read-plan weights are nominal.
- Providers register once at module load. The AT-D890's (`d890/registerAtD890Review.tsx`, see [AtD890ReviewSections](./d890/AtD890ReviewSections.md)) adds the frequency range row, the receive-only channel warning, the Radio settings section, the backup section and the step-key nudge.
- **Whether Review appears** ([#1638](https://github.com/pskillen/codeplug-studio/issues/1638)). `reviewPauseReasons(descriptor, ctx)` collects `pauseReasons(ctx)` from the matching providers, once each. Empty means the stepper writes straight after the read without showing Review. Build and radio problems independently pause Review. A provider that shows a warning, a refusal or a choice must give a reason for it: a provider without `pauseReasons` whose `sections()` renders anything pauses (reason `unclassified-sections`), so a new provider fails closed. The reasons:

  | Reason                        | Radio                             | When                                                                                                               |
  | ----------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
  | `nothing-to-write`            | Any with a contact list           | Library contacts alone, all on the radio already or none that fits, and nothing else to send: Write stays disabled |
  | `contacts-only`               | Any with library contacts         | Library contacts are written without the codeplug, whatever the counts                                             |
  | `contacts-removed`            | OpenGD77, RadioFoundry            | The contact list is full: some of the radio's own contacts would be removed                                        |
  | `contacts-left-out`           | OpenGD77, RadioFoundry, AT-D890UV | The contact list is full: some library contacts would not be sent                                                  |
  | `contacts-other-names`        | OpenGD77, RadioFoundry            | The radio keeps contacts that the library has under another name                                                   |
  | `talk-groups-reordered`       | OpenGD77, RadioFoundry            | Talk groups would be in another order than in the library                                                          |
  | `contacts-changed`            | OpenGD77, RadioFoundry, AT-D890UV | After a reconnect the radio's contacts are not as the user agreed to them                                          |
  | `nothing-to-write`            | AT-D890UV, RT95                   | The controller's `canWrite()` is false (settings alone with Keep, or no override left)                             |
  | `receive-only-channels`       | AT-D890UV                         | Channels outside this radio's transmit range                                                                       |
  | `master-id-on`                | AT-D890UV                         | Master Id is on and channels are written                                                                           |
  | `step-keys-nudge`             | AT-D890UV MM9PDY                  | The nudge would show (P1/P2 not the step keys, no override for them)                                               |
  | `settings-blocked`            | AT-D890UV                         | A Language override this radio's region forbids                                                                    |
  | `repeater-mode-caution`       | AT-D890UV                         | The repeater-mode advice has a caution                                                                             |
  | `settings-choice`             | AT-D890UV, RT95                   | Settings ticked, another radio (or nothing read), and on the D890 **Don't ask again** off                          |
  | `advanced-settings-no-backup` | RT95                              | Apply changes an advanced field (power-on password, remote stun/kill) and no backup exists                         |
  | `zone-key-nudge`              | RT95 MM9PDY                       | Zones are written and no key opens the zone selector                                                               |
  | `whole-load`                  | KT-WP12 MM9PDY                    | Always: a load replaces the whole codeplug                                                                         |
  | `build-problems`              | All                               | A build problem, including Allow TX over an explicit or inherited RX-only default                                  |
  | `radio-findings`              | All                               | The radio reported a problem at the pause (e.g. NXDN not written)                                                  |

- After identity, Review may show **Build problems** (`WarningsList` problems mode) and **From the radio** (full mode for radio-derived warnings), then **Nothing has been written yet.** (after a write that stopped part way: this try has sent nothing yet, but the radio may still hold part of the earlier one). Radios with a finite `programHoldSafeMs` show when Studio re-reads before writing (AT-D890UV and RadioFoundry cable boards use `Infinity`, so a long Review does not trigger a re-read).
- `rt95` is `{ settings?, modData? }`. `settings` (both RT95 targets, when radio settings overrides exist) drives the "Radio settings" section. `modData` (RT95 MM9PDY only) carries the zone and description counts once the chip-size check passed; `rt95/registerRt95Review.tsx` shows "Radio memory: 32 KiB, zones and descriptions can be written." and the counts. A failed check never reaches Review.
- `gate` is a radio's own condition on Write, from `RadioWriteExtras.createReviewGate` (`services/egress/radioSettingsParts.ts`). While `gate.canWrite()` is false the Write button is off; `gate.identity` adds to **This radio**; the radio's own provider shows the rest. A reconnect never skips Review when there is a gate. Only the KT-WP12 MM9PDY has one: see [KtWp12Mm9pdyReviewSections](./ktWp12Mm9pdy/KtWp12Mm9pdyReviewSections.md).

## Related

- [`RadioWriteStepper`](./RadioWriteStepper.md)
- [radio-read-write hub](../../../../../docs/features/radio-read-write/README.md)
