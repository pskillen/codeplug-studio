# SatelliteKepsWriteTargetModal

## Purpose

The standalone picker and the Library target list use [loadKepsTargets](loadKepsTargets.ts) to filter project builds by connection and write availability. Library opens the exported `KepsWriteDialogLauncher` directly for the selected target. The standalone picker uses the same launcher after **Continue**. Both tick only Satellite keps in [the radio dialog](../builds/RadioWriteDialog/useRadioWriteDialog.tsx).

## Props

| Prop        | Type             | Description                                                                              |
| ----------- | ---------------- | ---------------------------------------------------------------------------------------- |
| `opened`    | `boolean`        | Show the picker. Keep this component mounted when the picker closes so Write stays open. |
| `onClose`   | `() => void`     | Dismiss the picker on cancellation or Continue                                           |
| `projectId` | `string \| null` | Active project — needed to list builds/egress paths and enabled satellites               |

## Usage

```tsx
<SatelliteKepsWriteTargetModal
  opened={writeModalOpen}
  onClose={() => setWriteModalOpen(false)}
  projectId={projectId}
/>
```

## Behaviour

- **Target list:** builds with a `web-serial` egress whose `profileId` is registered in `hasSatelliteKepsWriteAdapter`. Every RadioFoundry cable profile qualifies through the family check in that registry (not one row per board). Empty state when none qualify.
- **Continue:** closes the picker and mounts the chosen build's Write dialog with keps-only ticks; the write uses that build's `satelliteOverrides` like any other write from that build.
- **Serial lock:** the launcher blocks navigation while the dialog is busy. Closing Write releases the target. Reopening the picker starts a new selection.

## Related

- [radio-read-write hub](../../../../docs/features/radio-read-write/README.md)
- [satellite-keps feature hub](../../../../docs/features/satellite-keps/README.md)
- [BuildRadioIoPanel.md](../builds/BuildRadioIoPanel.md) — Workflow B, the contextual sibling
- [RadioIoProgressModal.md](../builds/RadioIoProgressModal.md)
- Keps limits and preview: `RadioDescriptor.satelliteKeps` (integrations); write fn: `src/app/services/satelliteKepsWriteAdapters.ts`
