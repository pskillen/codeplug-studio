# M17 mode panel

## Purpose

Edit a channel's M17 access settings, pick who it calls, and see the radio-wide callsign.

## Props

| Prop      | Type                                          | Description                                                         |
| --------- | --------------------------------------------- | ------------------------------------------------------------------- |
| `profile` | `ProfileFor<'m17'>`                           | Current M17 settings                                                |
| `onPatch` | `(patch: Partial<ProfileFor<'m17'>>) => void` | Applies a field edit to the channel draft                           |
| `context` | `ModePanelContext`                            | Supplies the library: the default M17 callsign and the M17 contacts |

## Usage

Render through the mode registry.

```tsx
<ModePanel profile={profile} onPatch={onPatch} context={context} />
```

## Behaviour

- **Access** holds CAN and **Play every CAN**. CAN accepts whole numbers from 0 to 15. A blank CAN uses 0.
- **Call** holds the **Destination** list, a searchable select with up to three groups:
  - **Fixed**: `ALL`, `ECHO`, `INFO`, `UNLINK`. A blank or `@ALL` destination shows as `ALL`.
  - **Contacts**: the library's M17 contacts, as name with callsign. Left out when there are none.
  - **Typed**: the channel's own typed callsign, and whatever valid callsign is in the search box. Text that is not an address offers nothing ("Not an M17 callsign").
- Picking a contact patches `destinationRef` and sets `destination` to its callsign. Picking a fixed or typed row patches `destination` and clears `destinationRef`. Options and patches come from `app/lib/m17DestinationOptions.ts`.
- When the picked contact is gone, the field shows the callsign stored on the channel and says the contact is gone.
- Stored text that is not an address (older data) shows a field error. An invalid CAN or destination blocks channel saves.
- **Listen** shows whether the channel plays matches to its own CAN or all CANs.
- **You** shows the read-only default M17 callsign and links to **Digital IDs**.

## Related

- [Library and Digital IDs](../../../../../docs/features/library/README.md#digital-ids)
- [M17 contacts](../../../../../docs/features/library/README.md#m17-contacts)
- [Mode panels](ModePanels.md)
