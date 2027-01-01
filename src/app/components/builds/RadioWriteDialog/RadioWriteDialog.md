# useRadioWriteDialog

## Purpose

Reusable Write dialog shell for any page that has a `RadioBuild` and a Web Serial `EgressPath`: mounts `RadioWriteStepper` on `EgressShell`, the verify-report modal, and exposes `open` / `busy`.

## Props (hook args)

| Arg                  | Type                  | Description                                         |
| -------------------- | --------------------- | --------------------------------------------------- |
| `build`              | `RadioBuild`          | Build whose overrides and settings feed the stepper |
| `egress`             | `EgressPath`          | Active Web Serial pathway                           |
| `onOpenSettingsPage` | `() => void` optional | AT-D890 / RT95 “Review its settings” navigation     |

## Usage

```tsx
const writeDialog = useRadioWriteDialog({
  build,
  egress,
  onOpenSettingsPage: () => navigate(`/builds/${build.id}/export/radio-settings`),
});

<Button onClick={() => writeDialog.open()}>Write radio…</Button>;
{
  writeDialog.element;
}
```

Keps-only:

```tsx
writeDialog.open({ codeplug: false, contacts: false, settings: false, keps: true });
```

## Behaviour

- Builds `WriteStepperConfig` (keps summary, channel location note, whether the codeplug has contacts, AT-D890/RT95 settings rows, TG step keys) the same way `BuildRadioIoPanel` did before extraction.
- **Satellite keps** shows the number of distinct spacecraft and the adapter’s required and available slots. The summary, omissions and warnings use the same build choices and orbit data. Update Keps inside the dialog to refresh this check without losing other ticks.
- **Read & write** reloads the saved spacecraft and build choices before asking for a port. A changed selection returns to the first step. Empty and over-capacity sets block connection. A checked Keps part always pauses on Review, including combined writes. Review shows the build and encoded names. A restart uses the selection already confirmed.
- Done reports the number written and whether read-back matched when the writer supports it. A match says nothing about the age of the orbits. A later Keps failure leaves any successful codeplug write visible.
- Shows the Cable / Bluetooth choice (`useRadioLinkChoice(descriptor, { purpose: 'write' })`) above **Read & write** for a radio with a Bluetooth link; passes the chosen `link` to `useRadioWriteFlow` and `linkOk` / `linkChoice` to the stepper config.
- Opens the verify-report modal when the flow finishes with a check result.
- `opened` follows the stepper from launch through dismissal. `busy` tracks the stepper session for navigation guards.

## Related

- [BuildRadioIoPanel](../BuildRadioIoPanel.md)
- [RadioWriteStepper](../RadioWriteStepper/RadioWriteStepper.md)
- [Satellite keps](../../../../docs/features/satellite-keps/README.md)
