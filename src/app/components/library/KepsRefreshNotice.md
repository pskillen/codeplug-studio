# KepsRefreshNotice

## Purpose

Show a compact report of the last orbit check in Tracking and Library.

## Props

| Prop | Value                                             |
| ---- | ------------------------------------------------- |
| keps | Result of the page’s useSatelliteKepsRefresh hook |

## Usage

Render `<KepsRefreshNotice keps={keps} />` below the toolbar that calls `keps.refresh()`.

## Behaviour

Details groups saved names and NORAD numbers by outcome. Errors and invalid feed entries offer Retry. Dismissing the notice leaves the report accessible for this project until a new check or page reload. The check date stays unchanged if saving a row failed or no current match was found.

## Related

[Satellite Tracking](../../../../docs/features/satellite-tracking/)
