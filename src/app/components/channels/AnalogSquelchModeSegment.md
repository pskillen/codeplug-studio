# AnalogSquelchModeSegment

## Purpose

Analog **squelch mode** control — **Default**, **Carrier**, **Tone**. Thin wrapper around [`GradientSegmentedControl`](../ui/GradientSegmentedControl.md) using the `three` colour scheme.

## Props

| Prop             | Type                                                           | Description                                                                   |
| ---------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `value`          | `AnalogSquelchModeOverride` (`default` \| `carrier` \| `tone`) | Channel-level override; **Default** uses the analog squelch setting on export |
| `onChange`       | `(value: AnalogSquelchModeOverride) => void`                   | Called when the operator changes the control                                  |
| `includeDefault` | `boolean`                                                      | When true (channel editor), includes **Default**. Default `true`              |
| `disabled`       | `boolean`                                                      | Optional                                                                      |
| `layout`         | `'stack' \| 'row' \| 'column'`                                 | Forwarded to `GradientSegmentedControl`. Default `'stack'`                    |

## Usage

```tsx
import AnalogSquelchModeSegment from '@app/components/channels/AnalogSquelchModeSegment.tsx';

<AnalogSquelchModeSegment value={analogSquelchMode} onChange={setAnalogSquelchMode} layout="row" />;
```

## Behaviour

- **Carrier** — squelch opens on carrier detect only.
- **Tone** — squelch requires a matching CTCSS/DCS tone (uses the channel's configured RX tone).
- **Default** (when `includeDefault`) — uses the analog squelch setting on export. Without it, sets analog squelch in this build for channels set to Default; a channel with its own setting keeps it.
- Indicator colour follows the shared `three` preset; the neutral `default` option renders with no colour override.

On the channel editor this control lives in the mode's settings via [`modePanels/ModePanels`](./modePanels/ModePanels.md): under **Mode and frequency** for a single-mode channel, or in that mode's panel under **Modes** when two or more modes are set, at `layout="row"`.

## Related

- [GradientSegmentedControl](../ui/GradientSegmentedControl.md)
- [modePanels/ModePanels](./modePanels/ModePanels.md)
- [Library feature hub](../../../../docs/features/library/README.md)
