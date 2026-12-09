# RadioLinkChoice

## Purpose

"Connect with: Cable | Bluetooth" for a radio that has Bluetooth links. Shown on the Backup tab and Start from radio.
Renders nothing for a radio without `bleLinks`, and on the prod build until developer mode is on (a link marked
`prodDisabled`).

## Props

| Prop       | Type                   | Description                                                        |
| ---------- | ---------------------- | ------------------------------------------------------------------ |
| `choice`   | `RadioLinkChoiceState` | From `useRadioLinkChoice(descriptor)`                              |
| `disabled` | `boolean`              | Optional. Locks both options (a read is running)                   |
| `children` | `ReactNode`            | Optional. Extra lines under the Bluetooth hint, e.g. the read note |

## `useRadioLinkChoice(descriptor, opts?)` (`useRadioLinkChoice.ts`)

Returns `{ visible, link, setLink, cable, bluetooth, specs, hints, spec, linkSupported }`. Availability is feature detection
(`isRadioSerialSupported`, `isRadioBleSupported`), never the user agent. The default is the saved choice if it works
here, else Cable if it works, else Bluetooth. When `visible` is false, `link` is `serial`. A pick is saved under
`codeplug-studio:radioLink`.

`opts.profileId` is the build's write profile. `specs` are the visible Bluetooth links (a link marked `prodDisabled` is
hidden on prod), narrowed to the profile's links (`bleLinksForProfile`) when a profile is given; `hints` are their
`connectHint`s; `spec` is the first of `specs`, for the notes that follow the target. Read callers (Read into library,
Start from radio) pass no profile and get every link's hint; the Write dialog and the Backup tab pass the build's.

`opts.purpose` is `read` (default) or `write`. For `write`, `visible` also needs the Write gate (`resolveRadioWriteGate`
with the link's spec, so `prodWriteDisabled`) to allow it; on prod without developer mode the Write dialog is
cable-only. Shown on the Backup tab, Start from radio and the Write dialog (above **Read & write**).

## Usage

```tsx
const choice = useRadioLinkChoice(descriptor);
<RadioLinkChoice choice={choice}>{choice.spec?.readNote}</RadioLinkChoice>;
await openRadioSessionForEgress(egress, { link: choice.link });
```

## Behaviour

- A disabled option shows its reason below the control.
- Under Bluetooth: each link's `connectHint` (UI copy carried by the radio; one per link in play) and "Keep this screen on and the radio
  close until it finishes."

## Related

- `services/radioLinkGate.ts` (the prod gate), `services/radioIoSession.ts` (`grantRadioLink`)
- [Developer mode](../../../../docs/features/developer-mode/README.md)
