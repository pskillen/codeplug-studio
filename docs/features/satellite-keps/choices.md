# Satellite choices and orbit updates

[Satellite Keps](README.md) stores each project's spacecraft, orbits and transmitters together for offline use. Native YAML carries the same choices and last successful check time.

## Tracking and radio defaults

| Choice                        | Stored on                             | Effect                                                                |
| ----------------------------- | ------------------------------------- | --------------------------------------------------------------------- |
| Track                         | `Satellite.tracked`                   | Include the spacecraft in pass prediction.                            |
| Default radio inclusion       | `Satellite.enabled`                   | Include the spacecraft on builds that inherit the library choice.     |
| Default transmitter inclusion | `SatelliteTransmitter.includeInWrite` | Offer this pair to the radio when the spacecraft is included.         |
| This build                    | `RadioBuild.satelliteOverrides`       | Use `excluded` or `forceInclude` on a spacecraft or transmitter UUID. |

Older projects use `enabled` for both Track and radio inclusion until the first edit. [withSatelliteDefaults](../../../src/core/domain/satellite/satelliteSelection.ts) records the previous tracking value before applying a radio edit. Older transmitters without a write choice retain their original default of inclusion.

A build can opt in to a spacecraft or pair that is off by default. Both levels must permit the write. Resetting membership removes both flags and retains radio names and slot choices. A dismissed pair stays unavailable. At least one frequency is required and every supplied frequency must be positive and finite. The radio adapter determines which modes, bands and combinations of uplink and downlink it supports. Some radios can store an orbit without a pair.

## Update Keps

[Refresh](../../../src/app/services/satelliteKepsRefresh.ts) reads the saved revisions, checks CelesTrak and falls back to AMSAT on an unavailable or unusable feed. It matches by NORAD ID and takes the latest parsed entry per spacecraft. Only newer orbits replace saved elements. A valid orbit can also repair an unreadable saved epoch. The operation preserves local names, IDs, tracking, radio defaults and all transmitter data.

The summary counts updates, matches at the same epoch, older entries, missing spacecraft and failed saves. A simultaneous edit wins over the incoming orbit. Other successful updates remain saved. Check time advances when at least one saved orbit was updated or matched the same epoch and all saves succeeded. The check time measures the project refresh. Each orbit's own epoch determines its age, including after a successful check.

## Catalogue review

[Catalogue browsing and transmitter review](../../../src/app/services/satelliteCatalogue.ts) return proposed rows in memory. The caller saves confirmed choices. Newly discovered spacecraft start with tracking and radio inclusion off. Looking up one spacecraft fetches its SatNOGS transmitters. Existing rows match by SatNOGS UUID and keep local UUIDs, labels, tones, dismissal, write choices and order. Manual rows and missing pairs remain intact. New pairs append unchecked. Review a proposed change to mode or frequencies before saving it against the original revision.

## Review a build

The count above the filters covers the whole build. **Multiple slots** finds spacecraft consuming extra records. **Left out** includes partial omissions such as an alternate pair. **On this radio** shows planned records, and **Old orbits** includes unreadable epochs and epochs at least 14 days old.

- AT-D890UV uses one slot per eligible transmitter. **Suggest a fit** protects the first eligible pair and pinned pairs, then checks the proposed selection with the radio adapter. It appears only if dropping secondary pairs reaches the limit and keeps every spacecraft. Review each change before **Apply**. **Undo** restores the previous build choices until another build revision or leaving the selection.
- OpenGD77 counts one record per spacecraft even when its FM, APRS and beacon positions are empty. Exclude the spacecraft to free a record. Pick the slot winner where candidates compete.
- RadioFoundry keeps one eligible FM pair per spacecraft. Choose which spacecraft to exclude when over capacity.

Set an individual choice to **Inherit** to keep custom names and slot pins. **Reset to defaults** on an expanded spacecraft clears that spacecraft’s build choices, names and slot pins together. Neither changes the saved library defaults.
