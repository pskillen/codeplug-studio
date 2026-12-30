# Choosing a tracking source

Open **Tools → Satellite Tracking** on the device you will take into the field. The **Tracking source** menu chooses the spacecraft, orbits and observer used for the pass list, table, map, globe and details. Changing the source leaves saved spacecraft and radio selections intact.

## My tracking list

Start here with no project or radio. Choose **Manage spacecraft → Browse catalogue**, find a name or NORAD number, review its frequencies and choose **Add to my tracking list**. Track is on initially. Switch it off to keep an orbit for later or choose **Remove** and confirm to delete the local record. Return to tracking and choose **Set location**. If a spacecraft has no known frequencies, turn off **With frequencies** to see its passes.

The list, saved orbits, last check and observer live in a separate IndexedDB database in this browser or app. Opening or deleting a project leaves them alone. Project exports and Drive saves omit them. Clearing site data removes the list. With the app available offline, saved orbits and a saved location suffice for pass prediction. Catalogue lookups, new map tiles, address searches and orbit updates need a connection.

To hide stale spacecraft from predictions on this device, choose **Manage spacecraft → Stale only → Select all matches → Stop tracking**. Review the names and counts, then choose **Apply changes**. This keeps the saved orbits and frequencies and leaves project and radio choices unchanged. **Remove selected** deletes the local records after confirmation. **Undo** restores the last edit while the list is unchanged.

**Review stale orbits** opens the same filtered list. The age threshold comes from **Settings & filters**. **Show all** clears the selection and restores current and undated spacecraft to the list. You can return to the full list even when no orbits are stale.

## Follow active library

This follows the open project's **Track** choices, including spacecraft excluded from every radio. Changing projects changes the observer and list. Manage spacecraft opens that project's tracking choices. **Update Keps** updates saved orbits in the open project. The observer and spacecraft travel with a saved project snapshot. Copies opened elsewhere do not sync automatically.

## Follow a radio build

Select a named build under **Follow a radio build**. The same preview used for radio writes determines which spacecraft and frequency pairs appear, including build overrides, supported modes, bands and selected slots. An eligible orbit with empty slots can still appear with the frequency filter off. Track switches have no effect in this view. The preview represents the saved build, even if it is over capacity. It does not read a connected radio or confirm what was last written.

**Manage spacecraft** opens the named build's choices. The observer and orbit updates are shared with the active project. If the saved build or its connection is unavailable, select another source or reopen the original project.

## Remembering the choice

The browser remembers an explicit selection locally. With no previous choice, a project with satellites or a compatible build starts in library mode. An empty start opens My tracking list. A saved build is identified by project, build and connection IDs, so a similarly named build cannot silently replace it.
