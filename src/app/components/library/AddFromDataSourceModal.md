# AddFromDataSourceModal

## Purpose

Picker modal for channel import sources — built-in channel sets and external directories — from the **Directory** action on phones or **Add from directory** on desktop. UK repeaters lead the channel sources. Phone rows show an icon, source and subtitle. Wider cards also include descriptions and badges.

## Props

| Prop      | Type                           | Description                                                                                                                                                 |
| --------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `opened`  | `boolean`                      | Modal visibility                                                                                                                                            |
| `onClose` | `() => void`                   | Close handler                                                                                                                                               |
| `sources` | `readonly AddFromDataSource[]` | Optional; defaults to `channelAddSources(…)`, without dPMR446 where [dPMR is hidden](../../../../docs/features/developer-mode/README.md#dpmr-prod-and-next) |

## Behaviour

- Renders a responsive card grid inside v2 `ModalShell` (one card per `sources` entry).
- Card click navigates to the directory route and closes the modal.

## Related

- [`channelDataSources.ts`](../../lib/channelDataSources.ts) — source definitions
- [`ModalShell`](../v2/ModalShell.md) — overlay chrome
