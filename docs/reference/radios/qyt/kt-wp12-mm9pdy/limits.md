# QYT KT-WP12 (MM9PDY firmware) limits

Code mirror: `src/core/radios/qyt/kt-wp12-mm9pdy/limits.ts` (`KT_WP12_MM9PDY_LIMITS`, `KT_WP12_MM9PDY_BANDS_MHZ`,
`KT_WP12_MM9PDY_DEFAULT_TX_RANGES_MHZ`, `KT_WP12_MM9PDY_FREQUENCY_STEP_HZ`, `KT_WP12_MM9PDY_SETTING_LIMITS`). Change both
together. The numbers are those of memory format 1.0
([memory-layout.md](memory-layout.md)); none of the [stock limits](../kt-wp12/limits.md) apply.

| Limit              | Value                                    |
| ------------------ | ---------------------------------------- |
| Channels           | 256                                      |
| Channel name       | 1 to 16 characters                       |
| Zones              | 16                                       |
| Channels in a zone | 256 (a channel carries one bit per zone) |
| Zone name          | 12                                       |
| FM presets         | 16, name 12, 64 to 108 MHz in 0.1 MHz    |
| DTMF memories      | 8, name 12, 1 to 32 digits               |
| Transmit ranges    | 4                                        |
| Start-up lines     | 2 of 16 characters                       |
| Codeplug title     | 16                                       |
| Receive bands      | 134 to 174 MHz and 400 to 500 MHz        |
| Frequency step     | 62.5 Hz, as stored                       |
| Power steps        | High 100 %, Mid 50 %, Low 20 %           |
| Characters         | ASCII 20 to 7E hex                       |

**Power** is a step, not a figure in watts: nobody has measured what the steps give, so Studio claims nothing.

**Transmit ranges** are a setting in the radio. A channel outside them can be received and not transmitted on. With no
range at all the radio never transmits. A radio with no good settings of its own gets 144 to 146 and 430 to 440 MHz
from Studio.

## Settings

As stored. What the numbers mean and which ones Studio offers is in [settings.md](settings.md).

| Setting             | Lowest | Highest | Default | Unit  |
| ------------------- | ------ | ------- | ------- | ----- |
| Light level         | 1      | 10      | 8       |       |
| Light time          | 0      | 60      | 6       | 5 s   |
| Beeps               | 0      | 1       | 1       |       |
| Time-out            | 1      | 60      | 18      | 10 s  |
| Scan mode           | 0      | 2       | 1       |       |
| Scan time, in Wait  | 5      | 100     | 30      | 0.1 s |
| Monitor hold        | 5      | 100     | 20      | 0.1 s |
| Tail squelch        | 0      | 1       | 1       |       |
| Auto lock           | 0      | 60      | 0       | 5 s   |
| Power-on            | 0      | 2       | 0       |       |
| Tone burst          | 0      | 3       | 0       |       |
| Scan time, in Timed | 2      | 60      | 5       | 1 s   |
