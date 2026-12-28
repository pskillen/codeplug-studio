# BuildDefaultNote

## Purpose

Say what one build default does to the build's channels: how many follow it instead of the library default, and which keep their own setting.

## Props

| Prop      | Type                        | Description                                |
| --------- | --------------------------- | ------------------------------------------ |
| `warning` | `BuildDefaultExportWarning` | One note from `buildDefaultNotes` in core. |

## Usage

```tsx
<BuildDefaultNote warning={note} />
```

## Behaviour

- Channels are named callsign first, then name. Up to five are named in line; more are folded under "Channels (n)".
- The "keep their own setting" line is orange only when the note is a problem: a receive-only build with channels that still transmit.

## Related

- [ChannelBehaviourExportOverrides](ChannelBehaviourExportOverrides.md) and [WarningsList](../egress/WarningsList/WarningsList.md), which show it
- [channel-behavioural-defaults reference](../../../../docs/reference/channel-behavioural-defaults.md)
- [builds feature hub](../../../../docs/features/builds/README.md)
