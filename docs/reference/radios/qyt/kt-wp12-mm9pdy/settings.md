# QYT KT-WP12 (MM9PDY firmware) settings

The 12 settings, two start-up lines and up to four transmit ranges, as the radio's own menu names them. Where each one
is stored is in [memory-layout.md](memory-layout.md); bounds and defaults are in [limits.md](limits.md#settings).

> **Nothing here has been tried on a radio.**

Code: `src/core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts` (labels, choices, checks) and
`src/integrations/radio-io/radios/kt-wp12-mm9pdy/settingsPlan.ts` (whose settings a load sends). The page where they are
edited: [KT-WP12 MM9PDY radio settings](../../../../features/radio-read-write/kt-wp12-mm9pdy-radio-settings.md).

## What Studio offers

| Setting             | Choices                                                    |
| ------------------- | ---------------------------------------------------------- |
| Time-out            | 10 to 50 s in 10 s, then 1 to 10 min. It can't be off      |
| Tone burst          | 1750, 1000, 1450 or 2100 Hz                                |
| Monitor hold        | 0.5 to 10 s in 0.5 s                                       |
| Tail squelch        | On or off                                                  |
| Scan mode           | Wait, Timed or Stay                                        |
| Scan time, in Wait  | 0.5 to 10 s in 0.5 s                                       |
| Scan time, in Timed | 2 to 60 s                                                  |
| Beeps               | On or off                                                  |
| Auto lock           | Off, 5, 10, 15, 20 or 30 s, 1, 2, 3 or 5 min               |
| Light level         | 1 to 10                                                    |
| Light time          | 5, 10, 15, 20 or 30 s, 1, 2, 3 or 5 min, or always on      |
| Power-on            | As it was left, always start, or wait for the power button |
| Start-up text       | Two lines of up to 16 characters, ASCII 20 to 7E hex       |
| Transmit ranges     | None to four                                               |

A radio may hold a value inside the bounds that isn't among the choices, such as 7 x 5 s. Studio shows it as it is and
keeps it until another is chosen.

## Transmit ranges

- The radio transmits on a frequency that lies in any of the ranges, both ends included. So **ranges may overlap**, and
  Studio doesn't object.
- **With no range the radio never transmits.** That is allowed, and the page and Review both say so.
- A typed range starts below its end, stays inside one receive band, and has both ends on the radio's 62.5 Hz step.
  Studio names the nearest step and doesn't round by itself.
- A range read from a radio may break those rules, for instance reach outside the bands. That does no harm, as the
  radio also keeps to its own band limits, and answers "Out of range" outside them. Review says so too.
  Studio shows such a range with a note and keeps it until it is edited.
- A range outside 144 to 146 or 430 to 440 MHz is the user's choice. Review names it.

## Whose settings a load sends

A load always sends a whole settings block.

| The build       | The radio        | Sent                                                 |
| --------------- | ---------------- | ---------------------------------------------------- |
| Has settings    | Anything         | The build's, all of them                             |
| Has no settings | Good settings    | The radio's own, spare bytes included                |
| Has no settings | No good settings | The defaults: the ranges above, empty start-up lines |

A build has a full set or none: there is no mixing setting by setting. Channels that will only receive are worked out
from the ranges that are sent.

## What Studio doesn't know

- **A value out of bounds** counts as its default in the radio, and a load writes that default. Studio shows the stored
  number and what it counts as.
- **A range that ends before it starts** isn't a range. A load leaves it out.
- **Spare bytes** are 0 in a block made from a build's settings. When the radio's own settings go back, its spare bytes
  go back too, all but bytes 2 and 3, which belong to the block itself and are written as 0.

Review lists each of these that a load changes.
