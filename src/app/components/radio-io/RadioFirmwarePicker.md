# RadioFirmwarePicker

## Purpose

Asks which firmware a radio runs when a read into the library could not tell (`RadioLibraryRead.firmwareChoice`).
The answer picks the build's target. Shown after the radio session has closed, before anything is saved. No radio
wording lives in the component: the prompt and the options come from the read.

## Props

| Prop        | Type                          | Description                                                                                                             |
| ----------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `choice`    | `RadioFirmwareChoice`         | Prompt, options (`profileId`, `firmwareLabel`, optional `description`), and the recommended `profileId` if there is one |
| `onConfirm` | `(profileId: string) => void` | **Use this firmware**: the ticked option                                                                                |
| `onCancel`  | `() => void`                  | **Cancel**: nothing is saved                                                                                            |

## Usage

```tsx
<RadioFirmwarePicker
  choice={read.firmwareChoice}
  onConfirm={(id) => save(withFirmwareChoice(read, id))}
  onCancel={close}
/>
```

Pages do not render it directly: they pass `firmwareChoice` to `RadioIoProgressModal` with the `'choose-firmware'`
phase, which shows it as the modal body.

## Behaviour

- A radio group of the options' labels, each with its description under it when it has one, and the recommended one
  ticked.
- With no recommendation nothing is ticked, the line reads "Choose one to go on. This picks the build's target." and
  **Use this firmware** is disabled until the user ticks one.
- Otherwise the line "This picks the build's target." and the buttons **Cancel** and **Use this firmware**.

## Related

- `RadioIoProgressModal` (hosts it), `services/radioReadIntoLibrary.ts`, `withFirmwareChoice` in `@integrations/radio-io/readIntoLibrary.ts`
