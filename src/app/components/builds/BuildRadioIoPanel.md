# BuildRadioIoPanel

## Purpose

Build Export chrome for **direct serial** write (desktop **Web Serial**, Android Capacitor **USB-OTG**) on **Direct radio** (`radio-io`) egress pathways when a registered adapter matches the profile. Write runs `assemble` → in-session overlay → upload. Inspect/snapshot lives on **Backup / Restore**. No CPS ZIP/CSV for this format.

## Props

| Prop     | Type         | Description                                                                     |
| -------- | ------------ | ------------------------------------------------------------------------------- |
| `build`  | `RadioBuild` | Active radio build                                                              |
| `egress` | `EgressPath` | Active direct-serial pathway (`formatId`/`profileId`/hydration live here, #654) |

## Usage

```tsx
<BuildRadioIoPanel build={build} egress={activeEgress} />
```

Renders nothing when `descriptorsForEgress(egress)` is empty. Must render under `BuildLayoutProvider` (uses `reloadEgressPaths`).

## Behaviour

- **Unfinished range change (#1369):** on the AT-D890UV the red [`RangeChangeBanner`](../dangerZone/RangeChangeBanner.md) sits above the header card whenever this browser holds an unfinished range-change record.
- **Layout (#1393 PR 4d):** [`WriteHeaderCard`](./RadioIoPanelCards/RadioIoPanelCards.md) (radio label, **Write radio…** as the one primary action, a one-line build summary from `radioIoPanelFacts`), **Before you write** (only the rows that apply), optional radio-specific cards resolved from [`radioIoPanelExtras`](../../services/egress/radioIoPanelExtras.ts) (AT-D890UV **Radio settings**, RT95 and KT-WP12 MM9PDY **Radio settings**, range-change banner, **What Write updates** coverage, **Danger zone**, MM9PDY label suffix, experimental-note variant, DM-32 contacts note), the **Backup** card (radios whose descriptor supports backup), and a one-line experimental note whose **Details** link opens the full warning and the how-Write-works paragraph. The panel imports no `is*RadioIoProfileId`. The orange [`WebSerialExperimentalAlert`](./WebSerialExperimentalAlert.md) stays on the Backup page.
- The build summary and the receive-range row come from one `loadLibrarySlice` + `assemble` pass when the panel mounts; they are informational and stay out if the load fails. Channels outside the radio's receive bands are counted from the library minus the build's exclusions, the same set the export warning uses.
- When an adapter sets `prodWriteDisabled`, `resolveRadioWriteGate` hides Write on `prod` only. RT84, MD-9600 and RT90 RadioFoundry cable profiles carry the flag until each board is bench-written.
- When an adapter sets `writeUnavailable` (no Write built), the header card says "Studio can't write to this radio's firmware yet." in every environment, and the Before you write rows and the experimental note are left out. No adapter sets it today.
- Feature-detects Web Serial **or** Capacitor USB-serial (`isRadioSerialSupported`); shows unsupported banner when neither is available. Write stays cable-only: when the cable is missing but the radio's Bluetooth choice is visible and Bluetooth works here, the banner adds "Back up and Read into library work over Bluetooth on this device." (see [`RadioLinkChoice`](../radio-io/RadioLinkChoice.md)).
- **Write radio** opens the Write dialog via [`useRadioWriteDialog`](./RadioWriteDialog/useRadioWriteDialog.tsx) (mounts [`RadioWriteStepper`](./RadioWriteStepper/RadioWriteStepper.md)): What to write → Read → Review → Writing → Restart & check → Done (#1393). The stepper config carries `options: resolveWriteShellOptions(egress, descriptor)` so restart wait, contact-store hint, check labels and Done note come from the radio descriptor, not profile checks in the panel. Review is shown only when it holds a warning, a refusal or a choice; otherwise the Write runs straight on from the read in the same session. The Write overlays modelled channels onto an **in-session** radio image — never a blank `0xff` map; never a persisted clone bag. **Grant → assemble → open → read → (Review) → upload:** the port picker runs on the **Read & write** click (`grantRadioSerialPortForEgress`) before CPU-heavy assemble; the granted port is opened only after assemble finishes so the radio is not left in program mode during directory collection ([#1247](https://github.com/pskillen/codeplug-studio/issues/1247)). The session is held open only while Review is shown (`beforeTransmit` in `uploadPreparedRadioWrite`); Cancel there writes nothing. Inspect/snapshot is **Backup / Restore** (`/builds/:id/backup`). DM-32 Write bulk-reads live 4KB block contents in the same session (progress **Pre-write read**) then overlays the projection. UV-17Pro Write pre-write-reads the packed programming clone in the same session before overlay + full-image upload. OpenGD77 `upload` always pre-write-reads FLASH, then encodes onto that prior. Only **dirty 4KB FLASH sectors** are programmed on OpenGD77; if none differ, Write still finishes (SAVE_REBOOT) but the DM-1701 **stays in the current zone** — the Done step shows a warning. Digital contact wire names follow **Contact export name style** (`digitalContactExportNameMode`), same as Contacts wire preview.
- Dual-bank (`SeparateDigitalIdList`) radios show a **Digital contacts** part (library / RadioID directory / both; unticked leaves the contact banks unchanged). On the AT-D890UV the part writes the **ID database** (DMR contact DB); contacts go to the radio's Contacts (talk-group) list with the codeplug ([#1433](https://github.com/pskillen/codeplug-studio/issues/1433)). Without **Codeplug**, library contacts on the AT-D890UV, OpenGD77 and RadioFoundry are added and updated in the radio's contact list, none is removed, and channels, zones and talk groups stay; the DM-32UV's address book is replaced. Codeplug without library contacts keeps the OpenGD77 or RadioFoundry radio's own contacts. The dialog says which applies on step 1, and Review gives the counts ([contactsText](./RadioWriteStepper/contactsText.ts)). Selecting **ID directory** or **Both** checks the project ID directory immediately. An empty directory or a failed check shows an inline warning inside the Write dialog and disables **Read & write**; the button is also disabled while the check runs. Select **Contacts** or untick **Digital contacts** to continue without directory rows. The directory count is checked again before connecting. OpenGD77 RadioID writes firmware User Database; library contacts still share the DMR contact bank with talk groups (size from the radio's limits via `contactBankSlots` on the descriptor). DM-32 RadioID writes the address book (same bank as library privates; library wins on Both); operator radio IDs come from your Digital IDs (the default DMR ID first).
- **Satellite keps** part (when `hasSatelliteKepsWriteAdapter`): ticked with the codeplug it writes after the radio restarts, in a new session, on the AT-D890UV and OpenGD77 (#1406). On RadioFoundry radios keps follow in the **same** session as the codeplug write (no restart; `satelliteKepsSameSessionAfterUpload`). Keps alone is a tick, not a button. Preview/curation stays on **Satellite keps** (`/builds/:id/satellite-keps`, `BuildSatelliteKepsPage` — see [feature hub](../../../../docs/features/satellite-keps/README.md)).
- Progress during Read and Writing is the stepper's planned list (shown in full before the first byte, with an overall bar and time remaining). `BuildSatelliteKepsPage` and Backup / Restore still use [`RadioIoProgressModal`](./RadioIoProgressModal.md). Abort via `AbortSignal`.
- **AT-D890UV Write:** same grant → assemble → in-session overlay → upload path as other radios — **no** LocalInfo serial acknowledgement modal ([#1276](https://github.com/pskillen/codeplug-studio/issues/1276)). After upload, step 5 waits for the radio's automatic restart (about 20 s) and offers the optional **Check write** — Studio reconnects and checks settings Studio does not set against the pre-Write snapshot. **Skip and finish** skips the check without implying a problem. Restore still refuses zip vs live serial mismatch.
- Blocks in-app navigation and tab close while a read or transfer runs (`useUnsavedNavigationGuard`); releases the port on failure.
- The Backup card links to build **Backup / Restore** (`/builds/:id/backup`) for inspect and zip snapshot. Legacy `/radio-image` URLs redirect there.
- In-flow attribution from `descriptor.attributionIds`.

Does **not** import radio channels into the library.

## Related

- [`RadioWriteStepper.md`](RadioWriteStepper/RadioWriteStepper.md) — the Write dialog
- [`WebSerialExperimentalAlert.md`](WebSerialExperimentalAlert.md) — experimental pathway warning
- [radio-read-write hub](../../../docs/features/radio-read-write/README.md)
- [adding-a-radio-adapter.md](../../../docs/features/radio-read-write/adding-a-radio-adapter.md)
- Services: `src/app/services/radioIoSession.ts`
