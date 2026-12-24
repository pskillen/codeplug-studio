# UntriedWriteWarning

## Purpose

Warning and unticked box shown before a Bluetooth Write or Restore to a radio target a link spec lists in
`untriedWrite`. Used on step 1 of the Write dialog and in the Restore section of the Backup tab. Nothing connects
until the box is ticked.

## Props

| Prop       | Type                         | Description             |
| ---------- | ---------------------------- | ----------------------- |
| `warning`  | `string`                     | What has not been tried |
| `label`    | `string`                     | The statement to tick   |
| `checked`  | `boolean`                    | Starts unticked         |
| `onChange` | `(checked: boolean) => void` | Tick or untick          |
| `disabled` | `boolean`                    | Optional. Locks the box |

## Usage

```tsx
<UntriedWriteWarning
  warning={untried.warning}
  label={untried.label}
  checked={ticked}
  onChange={setTicked}
/>
```

## Behaviour

- The tick is never saved. It lasts for the Write dialog, or the Backup page visit.
- A Check write after such a Write needs no second tick.

## Related

- `services/radioWriteEnvGate.ts` (`resolveBleUntriedWrite`, the prod gate), [RadioLinkChoice](./RadioLinkChoice.md)
