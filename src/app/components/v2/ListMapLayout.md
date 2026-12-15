# ListMapLayout

List + map composition for pages whose rows have a location (Channels, Zones, repeater directory search) ([#1498](https://github.com/pskillen/codeplug-studio/issues/1498)). Replaces `LibraryMapStack`. Used by Channels, Zones and the repeater directory search.

## Purpose

One component for both form factors. Desktop: the controls and list scroll with the page and the map is sticky and as tall as the first screen below the app chrome. Mobile: **list | map swipe panes** with the page controls in a bottom [MapSheet](./MapSheet.md) that overlays both panes.

## Props

| Prop                   | Type                         | Notes                                                                                                                                                           |
| ---------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `head`                 | `ReactNode`                  | Page header. Above the split on desktop; top of the controls sheet on mobile                                                                                    |
| `notices`              | `ReactNode`                  | Feedback about the list (bulk-edit result, sort hint). Top of the list pane on both form factors, above `controls`                                              |
| `controls`             | `ReactNode`                  | Filters, search, view switches. Top of the list pane on desktop; in the controls sheet on mobile                                                                |
| `listHeadControls`     | `ReactNode`                  | Mobile only: controls pinned at the top of the list pane, above the list (search, filters), so active filters are never hidden in the sheet. Ignored on desktop |
| `list`                 | `ReactNode`                  | Table or cards. Left pane on desktop, the list swipe pane on mobile (it starts straight at the table)                                                           |
| `map`                  | `ReactNode`                  | Live map, rendered once, fills its container (pass `height="100%"` to `CodeplugMap`)                                                                            |
| `mapExtras`            | `ReactNode`                  | Controls tied to the map (e.g. Show my location). Above the map on desktop, in the controls sheet on mobile                                                     |
| `mapNote`              | `ReactNode`                  | Legend under the map on desktop; after the extras in the controls sheet on mobile                                                                               |
| `title`                | `ReactNode`                  | Mobile top bar title (next to the List \| Map toggle)                                                                                                           |
| `controlsSummary`      | `ReactNode`                  | One line in the sheet's peek bar, e.g. "128 channels · 3 filters". Tapping it opens the sheet                                                                   |
| `controlsAction`       | `ReactNode`                  | Compact action at the right of the peek bar (a small `Button`, e.g. New or Search)                                                                              |
| `initialControlsSnap`  | `'peek' \| 'half' \| 'full'` | Default `peek`                                                                                                                                                  |
| `controlsSnap`         | `'peek' \| 'half' \| 'full'` | Controlled snap. The directory search uses it to open at `full` and drop to `peek` when results arrive                                                          |
| `onControlsSnapChange` | `(snap) => void`             | Fired on every snap change, controlled or not                                                                                                                   |
| `sheetLabel`           | `string`                     | Accessible name stem: panes are "X list" / "X map", the sheet "X controls"                                                                                      |
| `desktopClassName`     | `string`                     | Class for the desktop root (page padding)                                                                                                                       |

## Usage

```tsx
<DesignSystemV2Provider>
  <ListMapLayout
    desktopClassName={pageClasses.page}
    title="Channels"
    head={<LibraryInventoryHeader title="Channels" actions={actions} />}
    controls={<FiltersAndSearch />}
    list={table}
    map={<CodeplugMap channels={channels} height="100%" />}
    mapExtras={<UseMyLocationButton />}
    controlsSummary="128 channels · 3 filters"
    controlsAction={<Button size="sm">New</Button>}
  />
</DesignSystemV2Provider>
```

## Behaviour

- Desktop map height comes from `stickyMapHeight` (`lib/stickyMapHeight.ts`): the viewport minus the space above the pane, clamped to at least 360 px and at most the viewport minus gutters. It is re-measured on resize and when the page body changes size. The list pane scrolls horizontally if its table is wider than the pane.
- Desktop starts on **Split**. The map starts at 36% and the slider adjusts its width. List and Map switch to a single pane while keeping filters accessible.
- On mobile, add the route to `MOBILE_FULL_BLEED_PATHS` in `src/app/nav/fullBleedRoutes.ts`. The route root is a `DesignSystemV2Provider` so the shell can pass through its height.

## Mobile panes and controls

Each pane occupies the full width. Swipe the list or use **List** and **Map**. The inactive pane is inert. Leaflet owns map gestures except on the left return grip. Switching to Map sends a resize event to Leaflet. The layout respects reduced motion.

The bottom [MapSheet](./MapSheet.md) reserves 64 px above the tab bar. Its summary opens the secondary controls. The action area can contain several buttons. A backdrop closes the expanded sheet. Keep essential search and filter controls in `listHeadControls` and put secondary options in `controls`. Channels exposes **View & GPS**, **Directory** and **New**. UK directory searches show **Import options** with **Channels** or **Review**.

## Related

- [docs/features/map/README.md](../../../../docs/features/map/README.md)
- [docs/features/design-system-v2/README.md](../../../../docs/features/design-system-v2/README.md)
