# Satellite Tracking

**Status:** Done · **Tracking:** [Satellite tracking](https://github.com/pskillen/codeplug-studio/issues/860)

**Tools → Satellite Tracking** (`/tracking`) predicts passes over the project's observer location. A project can track spacecraft without a radio build. **Library → Satellites** holds saved orbits, the Track preference and transmitter choices.

## Using the dashboard

1. Choose **Set location** to use geolocation, a 4- or 6-character Maidenhead locator, address search or a map pin. The toolbar shows the location and active filters.
2. Read the current or next pass. The countdown runs to rise (AOS) or set (LOS). The summary shows local rise and set, peak elevation, duration and frequencies. Above the horizon it adds live pointing and Doppler corrections.
3. Select a different pass from the chronological list, or use **Full table** to compare and sort. Selecting a table row returns to the list. The satellite name in the table links to details.
4. Switch between **Map** and **Globe**. On phones choose **View** to open the viewport and **Passes** to return. The summary stays in place. If the globe cannot render, the map takes its place.
5. **Settings & filters** changes the time window, minimum elevation, spacecraft selection, frequency filter and trail lengths. Click a globe dot to narrow the selection to one satellite. Click the same dot again to clear the selection.
6. **Update Keps** checks saved orbits in place. The library check date and each orbit's epoch are independent. An orbit at least 14 days old carries a prediction warning even after a successful check.

**Details & history** opens `/tracking/satellites/:satelliteId` for one spacecraft's orbital elements, transmitters, live position, footprint, recent and future passes. **Manage in library** opens the saved spacecraft by UUID. Viewing or filtering passes never changes radio membership.

## Documentation map

- [Prediction, selection and storage](feature-design.md)
- [Satellite library and radio writes](../satellite-keps/)
- [Pass map](../../../src/app/components/SatelliteTrackMap/SatelliteTrackMap.md), [live map](../../../src/app/components/SatelliteLiveMap/SatelliteLiveMap.md) and [globe](../../../src/app/components/SatelliteGlobe/SatelliteGlobe.md)
- [Detail pass card](../../../src/app/components/NextPassCard/NextPassCard.md)
