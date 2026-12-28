# ForbidTransmitSegment

## Purpose

Channel transmit permission: **Allow TX** or **RX only**. Thin wrapper around [`GradientSegmentedControl`](../ui/GradientSegmentedControl.md) using the `allowForbid` colour scheme.

## Props

| Prop             | Type                                                        | Description                                                             |
| ---------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------- |
| `value`          | `ForbidTransmitOverride` (`default` \| `allow` \| `forbid`) | Channel-level override; **Default** uses the transmit setting on export |
| `onChange`       | `(value: ForbidTransmitOverride) => void`                   | Called when the operator changes the control                            |
| `includeDefault` | `boolean`                                                   | When true (channel editor), includes **Default**. Default `true`        |
| `disabled`       | `boolean`                                                   | Optional                                                                |
| `layout`         | `'stack' \| 'row' \| 'column'`                              | Forwarded to `GradientSegmentedControl`. Default `'stack'`              |

## Usage

```tsx
import ForbidTransmitSegment from '@app/components/channels/ForbidTransmitSegment.tsx';

<ForbidTransmitSegment value={forbidTransmit} onChange={setForbidTransmit} />;
```

## Behaviour

- **Allow TX** → channel may transmit on export.
- **RX only** → receive-only; the radio will not transmit on this channel.
- **Default** (when `includeDefault`) → the build's default when it has one, otherwise the library default. Any other choice beats both.
- Indicator colour follows the shared `allowForbid` preset (teal when Allow TX, orange when RX only).

On the channel editor this control lives in the **Transmit** panel, at `layout="row"` so the control no longer forces the panel to full-width single-column. Vendor-neutral field name (`forbidTransmit`); wire mapping is format-specific.

## Related

- [GradientSegmentedControl](../ui/GradientSegmentedControl.md)
- [TxPermitSegment](./TxPermitSegment.md) — whether you may transmit while the frequency is in use
- [Library feature hub](../../../../docs/features/library/README.md)
