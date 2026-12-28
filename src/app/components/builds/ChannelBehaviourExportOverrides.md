# ChannelBehaviourExportOverrides

## Purpose

Optional build defaults for channel behaviour on the Export panel. Each field has an override switch: when on, the segment value is stored on `RadioBuild.exportSettings` and replaces the library default. It applies to channels (and mode profiles) set to **Default**; one with its own setting keeps it, because the more specific setting wins.

## Props

| Prop             | Type                               | Description                             |
| ---------------- | ---------------------------------- | --------------------------------------- |
| `exportSettings` | `BuildExportSettings \| undefined` | Current build settings                  |
| `disabled`       | `boolean`                          | Disable controls                        |
| `notes`          | `BuildSettingsCheck` (optional)    | What each default changes in this build |
| `onPatch`        | `(patch) => void`                  | Merge into export settings              |

Each field shows its note ([BuildDefaultNote](BuildDefaultNote.md)): how many channels follow the build default instead of the library's, and which channels keep their own setting. `ExportBuildCpsPanel` gets the notes from `useBuildDefaultNotes`, for the channels the build assembles on the active pathway. A field the pathway cannot carry is labelled. The summary counts matching overrides as well. The panel shows loading and retry states and links to channels from the affected lists.

## Related

- [channel-behavioural-defaults reference](../../../../docs/reference/channel-behavioural-defaults.md)
- [builds feature hub](../../../../docs/features/builds/README.md)
