# ReadTransmitNotice

## Purpose

Explain why a Read or RadioFoundry import saved Default and what that means in this build.

## Props

| Prop        | Type               | Description                                            |
| ----------- | ------------------ | ------------------------------------------------------ |
| `note`      | `ReadTransmitNote` | New and existing counts, default source and permission |
| `buildName` | string             | Build whose defaults are applied                       |
| `fromFile`  | boolean            | Use file wording and link to the library               |

## Usage

```tsx
<ReadTransmitNotice note={transmitNote} buildName={build.name} />
```

## Behaviour

Render when the service returns a note. A repeat Read counts unchanged Default channels only when the result is RX only. File import describes the effect if included in the build.

## Related

[Read into library](../../../../docs/features/radio-read-write/read-into-library.md) · [Export panel](ExportBuildCpsPanel.md)
