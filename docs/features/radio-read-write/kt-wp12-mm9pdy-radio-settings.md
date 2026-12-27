# KT-WP12 (MM9PDY firmware) radio settings

A build for the QYT KT-WP12 with the MM9PDY firmware can bring its own settings, start-up text and transmit ranges to
the radio. What each setting offers, and whose settings a write sends, is in the
[settings reference](../../reference/radios/qyt/kt-wp12-mm9pdy/settings.md).

> **Nothing here has been tried on a radio.** The page, its tab and its Export card are hidden wherever the radio type is
> hidden, as on production without [developer mode](../developer-mode/README.md).

## All or none

A build has a full set or none. Without one, a write keeps what the radio has, or gives it the defaults if it has no good
settings. With one, a write sends all of it. There is no **Keep / Set** per setting as on the
[RT95](rt95-radio-settings.md), because the radio takes its settings as one block, and no write of settings alone.

The set lives in memory for this browser session, as the RT95's and the AT-D890UV's changes do. A reload loses it, and
exporting, importing or copying a build doesn't carry it. It never touches the library.

## The page

`/builds/:id/export/radio-settings`, from the build's **Radio settings** tab or the Export card's **Edit settings**.

- **Start from the defaults** gives the build a set. **Remove from this build** takes it away again, after asking.
- **Read a radio** shows what the connected radio holds and changes nothing. It also says how the radio's calibration check stands. **Use these settings in this build** takes
  them, and asks first if the build already has a set. A radio with no good settings, a load that never finished or a
  memory that isn't ours brings nothing in, and the page says why.
- **Transmit ranges** take effect a moment after typing, or on leaving the field or the page, and only when they are good. Until then
  the last good range stays, and the page says so. No range at all is allowed: the page says the radio never transmits.
  A range wider than Studio's defaults is named.
- **Start-up text** works the same way: a line with too many characters, or ones the radio lacks, isn't taken.
- **What Studio doesn't know:** a value in bounds that Studio doesn't offer stays, marked in its list. A value out of
  bounds, or anything in the spare bytes, is named under the read and isn't brought into the build.

Write's Review says whose settings go and lists every change to the radio's.

## Related

- [Radio read/write hub](README.md)
- [Radio home](../../reference/radios/qyt/kt-wp12-mm9pdy/README.md)
- [KtWp12Mm9pdyRadioSettingsEditor](../../../src/app/components/builds/KtWp12Mm9pdyRadioSettingsEditor.md)
