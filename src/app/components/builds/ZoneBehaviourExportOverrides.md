# ZoneBehaviourExportOverrides

Build Export panel control for `BuildExportSettings.defaultIncludeInZoneDerivedScanList`.

## Purpose

Optional build default for zone-derived scan list membership, in place of library `zoneDefaults.includeInZoneDerivedScanList`. It applies to zone members set to **Default**: a member's own include or skip, and a choice on this build's Zones page, both beat it. Orthogonal to channel `defaultScanInclusion`.

## Props

| Prop             | Type                               | Description                |
| ---------------- | ---------------------------------- | -------------------------- |
| `exportSettings` | `BuildExportSettings \| undefined` | Current build settings     |
| `disabled`       | `boolean`                          | Disable controls           |
| `onPatch`        | `(patch) => void`                  | Merge into export settings |

## Related

- [`ChannelBehaviourExportOverrides`](./ChannelBehaviourExportOverrides.md)
- [`ZoneScanExportControls`](./ZoneScanExportControls.md)
