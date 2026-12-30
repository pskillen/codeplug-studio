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

## Manage spacecraft

Open **Library → Satellites** or **Manage spacecraft** in Satellite Tracking. The tracking shortcut opens **Track** and includes a return link. Under **Apply changes to**, choose **Track**, **Radio defaults** or a named build with a supported Keps connection. The project name identifies where changes are saved. The selected scope and orbit age preference stay on this device.

- The switch or three-way control changes one row immediately. **Default on** and **Default off** follow the library. Choose **Include** or **Exclude** to pin an explicit choice, even if the current default already agrees. Changing spacecraft inclusion preserves pair choices, slot pins and radio labels.
- Check rows to review a group. **Select all matches** uses the current search and filters, including collapsed matches. Bulk actions apply only to checked rows still matching the filters. **Select all stale** clears filters and selects the whole stale group once. Missing or invalid epochs have their own group. Update the age threshold in Tracking settings. Display age does not change radio eligibility.
- Choose either direction for mixed selections. **Use library default** clears inclusion overrides in a named build. Review lists the changed and matching spacecraft, tracked and default counts and slot totals for each available connection. The same write checks calculate both totals, including mode, band and pair restrictions. Applying a review sends nothing to a radio.
- **Delete** in the row menu or selection bar always acts on the named project's library. Review covers the orbits, frequencies and any related choices across builds. Other projects keep their copies.

[Review](../../../src/core/domain/satellite/spacecraftEdit.ts) captures the exact set of spacecraft, builds and connections. [Apply and Undo](../../../src/integrations/persistence/commitSpacecraftEdit.ts) check project and row revisions and membership inside one transaction. If the snapshot changed, review again. The last manager edit can be undone before leaving the page or making another edit.

## Update Keps

[Refresh](../../../src/app/services/satelliteKepsRefresh.ts) reads the saved revisions, checks CelesTrak and falls back to AMSAT on an unavailable or unusable feed. It matches by NORAD ID and takes the latest parsed entry per spacecraft. Only newer orbits replace saved elements. A valid orbit can also repair an unreadable saved epoch. The operation preserves local names, IDs, tracking, radio defaults and all transmitter data.

The summary counts updates, matches at the same epoch, older entries, missing spacecraft and failed saves. A simultaneous edit wins over the incoming orbit. Other successful updates remain saved. Check time advances when at least one saved orbit was updated or matched the same epoch and all saves succeeded. The check time measures the project refresh. Each orbit's own epoch determines its age, including after a successful check.

## Catalogue review

[Catalogue browsing and transmitter review](../../../src/app/services/satelliteCatalogue.ts) return proposed rows in memory. The caller saves confirmed choices. Newly discovered spacecraft start with tracking and radio inclusion off. Looking up one spacecraft fetches its SatNOGS transmitters. Existing rows match by SatNOGS UUID and keep local UUIDs, labels, tones, dismissal, write choices and order. Manual rows and missing pairs remain intact. New pairs append unchecked. Review a proposed change to mode or frequencies before saving it against the original revision.

## Review a build

In Library, the dedicated build page and inline write fixes, choose **Stale only** → **Select all matches** → **Exclude**. Review the named scope and slot change, then apply. For the Track scope choose **Stop tracking**. **Show all** clears the filter. Switching between the two views starts a fresh selection.

Each named build shows **Exclude**, **Default on/off** and **Include** for the spacecraft and each frequency pair. Excluding a spacecraft suppresses every pair, even a pair pinned to Include. Pair controls stay visible and disabled until the spacecraft is enabled again. Re-enabling restores the saved choices, subject to radio eligibility.

The count above the filters covers the whole build. **Multiple slots** finds spacecraft consuming extra records. **Left out** includes partial omissions such as an alternate pair. **On this radio** shows planned records, and **Stale only** uses the local threshold (14 days initially). Missing or unreadable epochs appear under **Unknown age**.

- AT-D890UV uses one slot per eligible transmitter. **Suggest a fit** protects the first eligible pair and pinned pairs, then checks the proposed selection with the radio adapter. It appears only if dropping secondary pairs reaches the limit and keeps every spacecraft. Review each change before **Apply**. **Undo** restores the previous build choices until another build revision or leaving the selection.
- OpenGD77 counts one record per spacecraft even when its FM, APRS and beacon positions are empty. Exclude the spacecraft to free a record. Pick the slot winner where candidates compete.
- RadioFoundry keeps one eligible FM pair per spacecraft. Choose which spacecraft to exclude when over capacity.

Set an individual choice to **Default** to keep custom names and slot pins. **Reset to defaults** on an expanded spacecraft clears that spacecraft’s build choices, names and slot pins together. Neither changes the saved library defaults.
