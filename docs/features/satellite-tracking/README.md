# Satellite Tracking

**Status:** Done · **Tracking:** [Satellite tracking](https://github.com/pskillen/codeplug-studio/issues/860)

**Tools → Satellite Tracking** (`/tracking`) predicts passes over your observer location. Choose a device list, project library or named radio build. No radio is required. **Library → Satellites** holds saved orbits, the Track preference and transmitter choices.

## Using the dashboard

1. Choose **Set location** to use geolocation, a 4- or 6-character Maidenhead locator, address search or a map pin. The toolbar shows the location and active filters.
2. Read **Overhead now** and **Coming up**. The summary includes rise and set bearings in degrees. The countdown runs to rise (AOS) or set (LOS). The summary shows local rise and set, peak elevation, duration and frequencies. Above the horizon it adds live pointing and Doppler corrections.
3. Select a different pass from the chronological list, or use **Full table** to compare and sort. Selecting a table row returns to the list. The satellite name in the table links to details.
4. Switch between **Map** and **Globe**. On phones choose **View** to open the viewport and **Passes** to return. The summary stays in place. If the globe cannot render, the map takes its place.
5. **Settings & filters** changes the time window, minimum elevation, spacecraft selection, frequency filter and trail lengths. Tap a globe dot to focus temporarily on that spacecraft. **Back to selection** restores a previous subset. **Show all spacecraft** clears the spacecraft restriction while keeping the time, elevation and frequency filters.
6. **Update Keps** checks saved orbits in place. The library check date and each orbit's epoch are independent. The default threshold is 14 days. Change it in **Settings & filters → Orbit age**. Passes with stale or unknown epochs sit below the current passes, collapsed with a timing warning. The full table includes them with individual warnings. **Details** groups the latest check by outcome. After dismissal, **Last Keps report** reopens it for this session.

**Details & history** opens `/tracking/satellites/:satelliteId` for one spacecraft's orbital elements, transmitters, live position, footprint, recent and future passes. **Manage spacecraft** opens the list even when no passes are visible. For a library pass, **Manage in library** opens that spacecraft by UUID. The summary also links to tracking, radio selection and deletion controls. Device actions apply to your local list. Viewing or filtering passes never changes radio membership.

## Documentation map

- [Tracking sources](sources.md)
- [Keps report](../../../src/app/components/library/KepsRefreshNotice.md)
- [Prediction, selection and storage](feature-design.md)
- [Satellite library and radio writes](../satellite-keps/)
- [Pass map](../../../src/app/components/SatelliteTrackMap/SatelliteTrackMap.md), [live map](../../../src/app/components/SatelliteLiveMap/SatelliteLiveMap.md) and [globe](../../../src/app/components/SatelliteGlobe/SatelliteGlobe.md)
- [Detail pass card](../../../src/app/components/NextPassCard/NextPassCard.md)
