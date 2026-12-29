# BuildDefaultNote

## Purpose

Say what one build default does to the build's channels: how many follow it instead of the library default, and which keep their own setting.

## Props

| Prop      | Type                        | Description                                                |
| --------- | --------------------------- | ---------------------------------------------------------- |
| `warning` | `BuildDefaultExportWarning` | One field from the channel behaviour report.               |
| `links`   | boolean                     | Link to library channels from settings.                    |
| `review`  | boolean                     | Show the decision and cancellation advice while connected. |

## Usage

```tsx
<BuildDefaultNote warning={note} />
```

## Behaviour

The result comes first. RX-only exceptions always show their count and up to five identities, callsign first. For longer lists show two examples and a disclosure. `ChannelBreakdown` takes `rows`, `description`, optional `links` and optional `exceptions`. It mounts 25 rows at a time with search by callsign and name. Settings also uses it for matching overrides. Review keeps inspection in the dialog.

## Related

- [ChannelBehaviourExportOverrides](ChannelBehaviourExportOverrides.md) and [WarningsList](../egress/WarningsList/WarningsList.md), which show it
- [channel-behavioural-defaults reference](../../../../docs/reference/channel-behavioural-defaults.md)
- [builds feature hub](../../../../docs/features/builds/README.md)
