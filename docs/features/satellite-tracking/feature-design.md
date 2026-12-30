# Prediction, selection and storage

[Satellite Tracking](README.md) uses saved orbital elements and transmitter data. The browser calculates passes and live positions. Fetching fresh orbits is an explicit action.

## Prediction

`useTrackingPasses` uses the [selected source](sources.md). Library mode filters the project library with `isSatelliteTracked`. Older projects fall back to their previous enabled setting. The observer comes from the active source's `TrackingSettings` row. The input options in `ObserverLocationSettings` include an address search through the [Nominatim client](../../../src/integrations/geocoding/nominatimClient.ts).

After a 300 ms debounce, `requestSatellitePasses` sends each pair of TLE lines, observer coordinates and time window to the prediction worker. The SGP4 sweep samples once a minute. Rise, set and peak are estimates at that resolution. The dashboard looks 12 hours ahead by default, adjustable from 1 to 168 hours. The worker samples an extra 30 minutes on each side to capture low-orbit passes crossing the window boundaries. Only passes overlapping the requested window appear. The dashboard removes elapsed rows at LOS and repeats the sweep every 15 minutes. Changes to the observer, window or satellite data trigger another calculation.

`interestedSatellites.ts` intersects tracked IDs with the selected spacecraft and the optional frequency filter. By default a satellite needs an uplink or downlink on a visible transmitter. Minimum peak elevation applies to passes. Globe dots, trails and footprints use the spacecraft filters. NORAD ID determines display colour. The full table retains the sortable v2 DataTable, UTC clocks and per-spacecraft countdowns.

## Focus and live information

`TrackingDashboardPage` starts at the earliest pass still in progress or upcoming with a current epoch. If only uncertain passes remain, the user can expand their group and select one. Explicit selection stores the local satellite UUID and ISO rise time in the `satellite` and `rise` URL parameters. After a refresh, `selectUpcomingPass` finds the closest rise less than 15 minutes away for that UUID. Otherwise the first current pass takes focus. The summary and map read the new row, including the new TLE.

`PassSummary` ticks once a second. TX means operator uplink and RX means downlink. Additional transmitter pairs expand in place. During an active pass `useDopplerShiftedFrequencies` applies the existing correction and `Pointing` calculates observer-relative azimuth and elevation with satellite.js. The detail page includes a 72-hour history and a 72-hour look-ahead.

## Storage and navigation

- The browser remembers Map or Globe under `codeplug-studio:tracking:viewport`. Map is the default. The dashboard and detail page share this preference.
- `useTrackingDashboardFilters` saves per-project settings through `listPrefs`. Map extensions are minutes before rise and after set. Globe trails use minutes before and after the viewport's time anchor.
- `useSatelliteKepsRefresh` shares the library orbit update. The warning uses the saved spacecraft epoch and a positive whole-day threshold (`orbitAgeDays` in local per-project dashboard preferences). Unknown dates carry a separate warning. The header uses the last successful feed check. The report retains names and UUIDs in memory for each project until the next check or page reload. Missing entries keep their saved data.
- The management link targets `/library/satellite-keps?scope=track&focus=<UUID>` and supplies a Tracking destination in router state as `returnTo`. Browser Back restores the selected pass URL.

## Manual checks

Select the second pass with Enter, change viewport and reload. Confirm the same pass remains selected, then filter it out and check the new focus. Test a phone-sized window with WebGL disabled. Clear the frequency filter for a tracked spacecraft without frequencies. Check an old orbit after a library update where its feed entry was missing.
