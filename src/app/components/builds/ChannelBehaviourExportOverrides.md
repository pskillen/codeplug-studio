# ChannelBehaviourExportOverrides

## Purpose

Optional build defaults for channel behaviour on the Export panel. Each field has an override switch: when on, the segment value is stored on `RadioBuild.exportSettings` and replaces the library default. It applies to channels (and mode profiles) set to **Default**; one with its own setting keeps it, because the more specific setting wins.

## Props

| Prop             | Type                               | Description                                                   |
| ---------------- | ---------------------------------- | ------------------------------------------------------------- |
| `exportSettings` | `BuildExportSettings \| undefined` | Current build settings                                        |
| `disabled`       | `boolean`                          | Disable controls                                              |
| `ownAllowCount`  | `number` (optional)                | Channels in the build set to Allow TX themselves. Default `0` |
| `onPatch`        | `(patch) => void`                  | Merge into export settings                                    |

When the build's transmit default is **RX only** and `ownAllowCount` is above zero, an orange line says how many channels will still transmit and how to change that. `ExportBuildCpsPanel` counts them with `useBuildOwnAllowCount`, from the channels the build assembles for the active pathway.

## Related

- [channel-behavioural-defaults reference](../../../../docs/reference/channel-behavioural-defaults.md)
- [builds feature hub](../../../../docs/features/builds/README.md)
