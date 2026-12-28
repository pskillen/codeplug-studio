# ChannelBehaviourExportOverrides

## Purpose

Optional build defaults for channel behaviour on the Export panel. Each field has an override switch: when on, the segment value is stored on `RadioBuild.exportSettings` and replaces the library default. It applies to channels (and mode profiles) set to **Default**; one with its own setting keeps it, because the more specific setting wins.

## Props

| Prop             | Type                                              | Description                             |
| ---------------- | ------------------------------------------------- | --------------------------------------- |
| `exportSettings` | `BuildExportSettings \| undefined`                | Current build settings                  |
| `disabled`       | `boolean`                                         | Disable controls                        |
| `notes`          | `readonly BuildDefaultExportWarning[]` (optional) | What each default changes in this build |
| `onPatch`        | `(patch) => void`                                 | Merge into export settings              |

Each field shows its note ([BuildDefaultNote](BuildDefaultNote.md)): how many channels follow the build default instead of the library's, and which channels keep their own setting. `ExportBuildCpsPanel` gets the notes from `useBuildDefaultNotes`, for the channels the build assembles on the active pathway. A field the pathway doesn't write has no note.

## Related

- [channel-behavioural-defaults reference](../../../../docs/reference/channel-behavioural-defaults.md)
- [builds feature hub](../../../../docs/features/builds/README.md)
