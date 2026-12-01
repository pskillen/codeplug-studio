# ContactModeChips

## Purpose

Multi-select toggle chips for the digital modes of a contact. A contact is one station that can be called in several modes (DMR, P25, NXDN, M17, …), so the editor needs "any of these, at least one" rather than the one-of-many `SegmentedControl` a talk group uses.

## Props

| Prop        | Type                                          | Notes                                                                                        |
| ----------- | --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `value`     | `readonly DigitalChannelMode[]`               | Modes that are on                                                                            |
| `onChange`  | `(modes: DigitalChannelMode[]) => void`       | New set, always in `DIGITAL_CHANNEL_MODES` order, never empty                                |
| `locked`    | `Partial<Record<DigitalChannelMode, string>>` | Modes that may not be turned off, each with the reason (a channel of that mode uses the row) |
| `onRefused` | `(reason: string \| null) => void`            | The reason when a locked or last chip is clicked; `null` after an accepted change            |

## Usage

```tsx
<ContactModeChips
  value={modes}
  onChange={setModes}
  locked={{ dmr: 'DMR is used by channel GB7XX Example.' }}
  onRefused={setModeNotice}
/>
```

## Behaviour

- Each chip is a button with `aria-pressed`; the group has `role="group"` and the label "Modes".
- Clicking an off chip turns it on. Clicking an on chip turns it off, unless it is the last one on or it is in `locked`; then nothing changes and `onRefused` gets the reason.
- An on chip is filled with the mode's color from `channelModes.ts`, as `ModePill` is.

## Related

- [`DigitalContactEditor`](../../routes/library/DigitalContactEditor.tsx): the only caller.
- [`ModePill`](../pills/ModePill.tsx): the read-only pill the contacts list shows per mode.
- [Library: contacts with several modes](../../../../docs/features/library/README.md)
