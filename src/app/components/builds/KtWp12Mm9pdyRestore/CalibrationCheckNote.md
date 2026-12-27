# CalibrationCheckNote

## Purpose

Says how a KT-WP12 MM9PDY's calibration check stands, and so whether the radio may transmit.

## Props

| Prop    | Type               | Description                                                      |
| ------- | ------------------ | ---------------------------------------------------------------- |
| `check` | `CalibrationCheck` | From `calibrationCheck(identity)`: the state, a label and a text |

## Usage

```tsx
<CalibrationCheckNote check={calibrationCheck(radio.identity)} />
```

## Behaviour

Green when the check is good, orange otherwise. The words live in the adapter's `calibrationCheck.ts`, so every screen says
the same.

## Related

- [Radio home](../../../../../docs/reference/radios/qyt/kt-wp12-mm9pdy/README.md#allowing-the-radio-to-transmit)
