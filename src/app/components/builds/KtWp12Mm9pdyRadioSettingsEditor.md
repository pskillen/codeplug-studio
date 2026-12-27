# KtWp12Mm9pdyRadioSettingsEditor

## Purpose

Body of the Radio settings page for the QYT KT-WP12 with the MM9PDY firmware: start from the defaults, read a radio, and
edit the build's settings, start-up text and transmit ranges. State is in `ktWp12Mm9pdyRadioSettingsSession`
(session-only).

## Props

| Prop      | Type         | Notes                       |
| --------- | ------------ | --------------------------- |
| `buildId` | `string`     | Whose settings              |
| `egress`  | `EgressPath` | The Web Serial path to read |

## Usage

```tsx
<KtWp12Mm9pdyRadioSettingsEditor buildId={build.id} egress={egress} />
```

## Behaviour

- Labels, help, choices, bounds and checks all come from `@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts`.
- `KtWp12Mm9pdyRadioSettingsReadButton` stores a read beside the build's settings, never in them. **Use these settings
  in this build** copies them over, after a question if the build has a set.
- `KtWp12Mm9pdyTransmitRanges` keeps what is typed by itself and passes on good ranges only. It commits 300 ms after the
  last key and on blur, and at once on Remove. A range nobody touched is never checked away, so an odd one from a radio
  stays.
- Start-up lines use `useDebouncedTextField` and are taken only when the radio has every character.
- Fields load their value once. The store's `revision` goes up when the whole set is replaced, and that starts them again.

## Related

- [Feature page](../../../../docs/features/radio-read-write/kt-wp12-mm9pdy-radio-settings.md)
- [Settings reference](../../../../docs/reference/radios/qyt/kt-wp12-mm9pdy/settings.md)
