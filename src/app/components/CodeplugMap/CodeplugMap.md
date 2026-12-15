# CodeplugMap

## Purpose

Embeddable Leaflet map for plotting library channels and zone hull overlays inside Library page sections. Mode-coloured markers, optional full-name labels, and convex zone hulls.

## Props

| Prop                  | Type                                                 | Default                                          | Notes                                                                                                                                                                |
| --------------------- | ---------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channels`            | `Channel[]`                                          | —                                                | Channels to plot as markers (after internal filters)                                                                                                                 |
| `zones`               | `Zone[]`                                             | `[]`                                             | Zones to draw hulls for when “Draw zones” is on                                                                                                                      |
| `allChannels`         | `Channel[]`                                          | `channels`                                       | Full channel list for resolving zone member coords                                                                                                                   |
| `height`              | `number \| string`                                   | viewport-relative (`clamp(300px, 60dvh, 640px)`) | Map container height (px or CSS value); pass `"100%"` to fill a sized parent                                                                                         |
| `showControls`        | `boolean`                                            | `true`                                           | Show [`MapControls`](MapControls.tsx) above the map                                                                                                                  |
| `defaultShowLabels`   | `boolean`                                            | `false`                                          | Initial state for full-name marker labels                                                                                                                            |
| `defaultShowZones`    | `boolean`                                            | `true`                                           | Initial state for zone hull visibility (standard mode)                                                                                                               |
| `mapControlMode`      | `'standard' \| 'zoneEmphasis' \| 'zoneFromLocation'` | `'standard'`                                     | Toolbar checkboxes — see below                                                                                                                                       |
| `emphasisZoneId`      | `string \| null`                                     | `null`                                           | Zone hull drawn in full colour (zone editor)                                                                                                                         |
| `provisionalZone`     | `{ channelIds, label? } \| null`                     | `null`                                           | Dashed hull preview for zone-from-location workflow                                                                                                                  |
| `highlightChannelId`  | `string`                                             | —                                                | Emphasise one channel marker                                                                                                                                         |
| `operatorPosition`    | `{ lat, lon } \| null`                               | `null`                                           | Session operator position — blue **You** marker; included in auto bounds                                                                                             |
| `referencePosition`   | `{ lat, lon } \| null`                               | `null`                                           | Proximity centre pin (red **Centre**) and radius circle anchor                                                                                                       |
| `referenceRadiusM`    | `number \| null`                                     | `null`                                           | Draw great-circle radius circle around `referencePosition` (metres)                                                                                                  |
| `distanceLine`        | `{ from, to, label } \| null`                        | `null`                                           | Dashed great-circle line between two points with a permanent `label` pill at its midpoint; `from` joins auto bounds when `operatorPosition` is unset                 |
| `dimmedChannelIds`    | `string[]`                                           | `[]`                                             | Per-channel lower opacity; co-located stacks dim only when **every** channel in the group is listed ([#469](https://github.com/pskillen/codeplug-studio/issues/469)) |
| `fitBoundsChannelIds` | `string[]`                                           | —                                                | Limit auto-fit bounds to these channel markers (+ emphasis hull)                                                                                                     |
| `onMapClick`          | `(lat, lon) => void`                                 | —                                                | Set reference position by clicking the map                                                                                                                           |
| `onChannelClick`      | `(id: string) => void`                               | —                                                | Marker popup “Edit channel” action                                                                                                                                   |
| `onZoneClick`         | `(id: string) => void`                               | —                                                | Zone popup “Edit zone” action                                                                                                                                        |

## Usage

```tsx
import CodeplugMap from '../components/CodeplugMap/CodeplugMap.tsx';

<CodeplugMap
  channels={library.channels}
  zones={library.zones}
  allChannels={library.channels}
  height={420}
  onChannelClick={(id) => navigate(`/library/channels/${id}`)}
  onZoneClick={(id) => navigate(`/library/zones/${id}`)}
/>;
```

## Behaviour

When map controls are available, more than 12 marker groups trigger a quieter overview below zoom 10. Hover or focus to see an individual label, or choose full labels to show them all.

- **Fixed filters** (not exposed in UI): `useLocation` required, skip `0,0`, merge co-located markers.
- **Toolbar:** optional [`MapControls`](MapControls.tsx) checkboxes plus **Map settings** link to `/settings` (scrolls to Map section). **Standard mode:** label + Draw zones. **Zone emphasis modes:** Draw this zone / Draw new zone + Draw other zones (muted hulls).
- **Co-located stacks:** dot diameter scales with stack count; hover tooltip lists `callsign — name` per channel; click popup shows the same plus mode/freq. **Dim styling** (`dimmedChannelIds`) applies to a stack only when every channel in the group is dimmed — mixed membership stacks stay full opacity.
- **Tiles:** OpenStreetMap via react-leaflet.
- **Maidenhead grid:** optional overlay from Settings — maximum resolution Off / 4 / 6; finer detail unlocks by zoom (6-char at 10+). See [maidenhead-grid doc](../../../../docs/features/map/maidenhead-grid.md).
- **Operator marker:** when `operatorPosition` is set, plots a blue **You** marker and includes it in auto bounds.
- **Distance line:** `distanceLine` draws a dashed blue path sampled along the great circle (`greatCirclePath` in `@core/domain/geoDistance.ts`), so its length matches the label. The channel view passes operator → channel with the distance as the label.
- **Zone hulls:** circle (1 site), line (2), convex polygon (3+); emphasis, muted, or dashed provisional variants; see [zones.md](../../../../docs/features/map/zones.md).
- **Layout:** defers mount until document layout is ready (`useDocumentLayoutReady`); `ResizeObserver` keeps Leaflet sized in inset layouts.
- **Tabs / collapsibles:** if embedded inside Mantine tabs or similar, the parent must unmount the map when hidden — Leaflet cannot re-init on a reused container. See `MapLocationPicker` `active` prop and [#208](https://github.com/pskillen/codeplug-studio/issues/208).

## Related

- [`MapControls.tsx`](MapControls.tsx) — checkboxes above the map
- [`MaidenheadGridLayer.tsx`](MaidenheadGridLayer.tsx) — optional grid overlay
- [map feature docs](../../../../docs/features/map/README.md)
- Core projection: `src/core/domain/mapProjection.ts`, `geo.ts`, `mapView.ts`
