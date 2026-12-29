# BuildReport

## Purpose

Show the current build’s settings and inclusion choices from Overview, Export settings and Wire preview. The report needs no radio connection.

## Props

| Prop    | Type                 | Description                                      |
| ------- | -------------------- | ------------------------------------------------ |
| `check` | `BuildSettingsCheck` | Optional check already loaded by Export settings |

## Usage

```tsx
<BuildReport />
```

## Behaviour

**View build report** uses the active export pathway. Opening it loads the library unless the caller supplies the check. Closing it leaves the page intact. If the library or pathway changes, the hook discards stale results. The report identifies itself as a build preview. The delivery dialog adds the adapter’s final findings, including constraints found after connecting.

## Related

- [Builds](../../../../docs/features/builds/README.md)
- [WarningsList](../egress/WarningsList/WarningsList.md)
