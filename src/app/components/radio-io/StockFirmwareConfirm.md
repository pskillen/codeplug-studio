# StockFirmwareConfirm

## Purpose

The unticked box offered with the one Bluetooth write refusal the operator may confirm past (a link spec's
`writeConfirm`). Shown in the error panel of the Write dialog and of the Restore dialog on the Backup tab.

## Props

| Prop         | Type                         | Description                          |
| ------------ | ---------------------------- | ------------------------------------ |
| `label`      | `string`                     | The statement the operator ticks     |
| `note`       | `string`                     | One line under the box               |
| `checked`    | `boolean`                    | Starts unticked                      |
| `onChange`   | `(checked: boolean) => void` | Tick or untick                       |
| `retryLabel` | `string`                     | Button shown once ticked             |
| `onRetry`    | `() => void`                 | Runs the job again on the same radio |

## Usage

```tsx
<StockFirmwareConfirm
  {...view.writeConfirm}
  onChange={actions.onWriteConfirmChange}
  retryLabel="Write again"
  onRetry={actions.onRetry}
/>
```

## Behaviour

- The tick is held by the dialog's flow hook, never saved. It applies to the radio that was refused only (the same
  Bluetooth grant) and is dropped when the dialog is opened again or a new radio is chosen.

## Related

- `radios/uv5r-mini/bleLinks.ts` (`writeConfirm`), [RadioLinkChoice](./RadioLinkChoice.md)
