# Radio backup + restore

How operators snapshot a connected radio to a local zip, inspect that zip offline, and replay captured memory onto the same physical radio — without storing the image on the project and without running Write-codeplug (`assemble`).

Per-radio restorable vs inspect-only region tables, coverage honesty, and protocol skip lists belong under [`docs/reference/radios/<manufacturer>/<model>/`](../../reference/radios/), not in this file.

**Tracking:** epic [#1136](https://github.com/pskillen/codeplug-studio/issues/1136) (parent [#594](https://github.com/pskillen/codeplug-studio/issues/594)). Hub status stays in the [radio-read-write README](README.md).

## Implementation status

| Area                                          | Status                                          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AT-D890UV vital-data backup                   | Shipped (hardware verify pending)               | [#1288](https://github.com/pskillen/codeplug-studio/issues/1288) D1 — **Back up vital data** on the D890 page: calibration tune bank + LocalInfo, read twice and compared, own zip (`kind: d890-vital`), stun/kill guard, no restore. Decoded tune-table viewer is a later PR. [at-d890uv/backup-restore.md](../../reference/radios/anytone/at-d890uv/backup-restore.md#vital-data-backup).                                                                                                                                                                                                                                                                       |
| Strip tab `/builds/:id/backup`                | Shipped                                         | After Satellite keps (when present), before About; shown when the build has a Web Serial egress.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Live backup → auto-download zip + RAM inspect | Shipped                                         | [#1138](https://github.com/pskillen/codeplug-studio/issues/1138) — zip first, then page fill; leaving the tab discards RAM.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Rich inspect lists                            | Shipped                                         | [#1139](https://github.com/pskillen/codeplug-studio/issues/1139) — expandable on-image channel / zone / list names; not write coverage. Inspect-only regions stay listed and are not restore targets.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Radio name, label, description                | Shipped                                         | [#1744](https://github.com/pskillen/codeplug-studio/issues/1744) — three optional operator fields in the manifest, typed before a backup and editable on the populated page; see [Radio name, label and description](#radio-name-label-and-description).                                                                                                                                                                                                                                                                                                                                                                                                          |
| Open backup file                              | Shipped                                         | Offline parse of v1 archives. Radio Info `hydration.json` zips are not imported.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Restore to radio                              | Shipped (D890, OpenGD77, UV-17Pro, DM-32, RT95) | [#1141](https://github.com/pskillen/codeplug-studio/issues/1141) AT-D890UV; [#1142](https://github.com/pskillen/codeplug-studio/issues/1142) OpenGD77 DM-1701 / MD-9600; [#1143](https://github.com/pskillen/codeplug-studio/issues/1143) UV-5R Mini / UV-21 Pro V2; [#1144](https://github.com/pskillen/codeplug-studio/issues/1144) DM-32UV; [#1145](https://github.com/pskillen/codeplug-studio/issues/1145) RT95 VOX `restoreFromBackup` (**hardware verify pending**). Other radios stay inspect-only until their restore PR. Serial mismatch is a hard refuse.                                                                                              |
| Per-radio restorable vs inspect-only maps     | Partial                                         | AT-D890UV: [at-d890uv/backup-restore.md](../../reference/radios/anytone/at-d890uv/backup-restore.md). OpenGD77: [opengd77/backup-restore.md](../../reference/radios/opengd77/backup-restore.md). UV-17Pro: [uv-5r-mini/backup-restore.md](../../reference/radios/baofeng/uv-5r-mini/backup-restore.md), [uv-21-pro-v2/backup-restore.md](../../reference/radios/baofeng/uv-21-pro-v2/backup-restore.md). DM-32UV: [dm-32uv/backup-restore.md](../../reference/radios/baofeng/dm-32uv/backup-restore.md). RT95: [rt95/backup-restore.md](../../reference/radios/retevis/rt95/backup-restore.md). Other families still follow this contract until their restore PR. |

---

## Problem

Studio stopped persisting **radio-clone hydration** on the project for new captures (`EgressPath.hydration` / `RadioCloneHydrationBag`). That stash was unsafe as a Write base (wrong radio, stale session) and is being deleted on purpose.

It was also the only **1-click recovery** after a bad Web Serial write: a prior Read sat on the egress, and Write merged the current build onto those bytes. Dropping stash without a replacement leaves operators with vendor CPS only.

**Radio Info** (`/builds/:id/radio-info`) used to inspect a live read in RAM and could dump a debug zip of the hydration bag. That zip is not a restore format, and inspect lived under About — easy to miss before a risky write. The Backup / Restore tab replaced it; old URLs redirect here.

Backup / Restore is the spare tyre: a **file the operator owns**, plus a restore path that is **not** “Write this build.”

---

## Vocabulary

| Term                    | Meaning                                                                                                                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Write codeplug**      | Export-tab Web Serial write: modelled build overlay + in-session co-resident bytes. Uses `assemble` / `prepareRadioWriteImage` / `upload`.                                                               |
| **Backup**              | Connect → `download()` (full-as-possible read) → versioned zip on disk **and** in-RAM session.                                                                                                           |
| **Restore**             | Replay **restorable** archive bytes onto a matching radio. Not assemble.                                                                                                                                 |
| **Radio Info**          | Former About-child inspect page. Replaced by this tab; old URLs redirect here.                                                                                                                           |
| **Hydration bag**       | `RadioCloneHydrationBag` — project/egress stash type. May be built **ephemerally in RAM** so existing clone-summary / decode helpers can render. Must not be the zip contract and must not be persisted. |
| **Restorable region**   | Named memory span Restore may send.                                                                                                                                                                      |
| **Inspect-only region** | Named span kept in the zip for diagnostics (LocalInfo, calibration, extra FLASH). Restore never writes it.                                                                                               |

---

## Three compositions (isolation)

Share protocol `CloneImageRadio.download` and low-level read helpers. **Do not** share Write upload-staging (`seedProtocolForUpload` from a bag, `prepareRadioWriteImage`, D890 encode-from-build onto cache).

```mermaid
flowchart LR
  subgraph backup [Backup / inspect]
    D[download]
    Z[zip on disk]
    R[RAM session]
    D --> Z
    D --> R
  end
  subgraph write [Write codeplug]
    A[assemble]
    P[in-session overlay]
    U[upload]
    A --> P --> U
  end
  subgraph restore [Restore]
    F[zip]
    RF[restorable filter]
    RU[restoreFromBackup]
    F --> RF --> RU
  end
```

| Composition                                                                                 | Persist                          | `assemble`? | Feeds Write-codeplug?                                                                                       |
| ------------------------------------------------------------------------------------------- | -------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------- |
| Backup / inspect                                                                            | Optional zip only                | No          | No                                                                                                          |
| Pre-write read                                                                              | RAM, same connection as Write    | Overlay yes | Yes                                                                                                         |
| Restore                                                                                     | Zip → radio                      | No          | No                                                                                                          |
| Settings-only (AT-D890UV, [#1393](https://github.com/pskillen/codeplug-studio/issues/1393)) | RAM overrides, this session only | No          | No. Field patches on the fresh settings-unit read; reuses the Write RMW core, never Restore's region replay |

Leaving the Backup / Restore page discards the RAM session. The zip on disk is the durable copy. Restore opens a **new** serial connection (backup already closed after read).

---

## Placement in the UI

Still **per-build** because that is the only radio I/O door today (egress + descriptor). The **file is not owned by the build**. A radio-level UI can come later.

**Strip tab:** **Backup / Restore**, after Satellite keps (when present), before About. Shown when the build has a Web Serial egress (`findRadioIoEgress`). Opened at its own address (a reload or a bookmark), the page shows **Loading…** until the build's egress paths have been read; a build without that egress gets a plain message and a link back to Export.

**Route:** `/builds/:id/backup`. `/radio-info` and `/radio-image` redirect here.

**Not on the Export tab.** Optional one-line link from the write panel (“Back up this radio first”) is fine; Restore must not live next to Write-codeplug.

`gtag` page_view on `/builds/:id/backup` is allowed (analytics templates). **No telemetry of zip contents.**

---

## Operator workflows

### Cable or Bluetooth

For a radio with a Bluetooth link (the UV-5R Mini), the Backup tab shows **Connect with: Cable | Bluetooth** above
**Backup radio** and **Read into library**. A choice that cannot work on this device is disabled with its reason. Restore follows the same choice (it
keeps the radio's Wireless Cps on, so you can reach it over Bluetooth again; see the
[UV-5R Mini protocol](../../reference/radios/baofeng/uv-5r-mini/protocol.md#bluetooth-le)). On the UV-5R Mini (MM9PDY) target, Restore
over Bluetooth has never been tried on a radio: a warning and an unticked box come first. If a Restore stops part way,
**Restore again** reconnects (over Bluetooth to the same radio) and goes back to Review; a new Restore rewrites every
selected block. On the stock target, a radio that holds an
MM9PDY zone table is refused before anything is written; if it runs stock firmware now, tick the box in the Restore
dialog and press **Restore again**. Vital and Safety backups stay on the cable. Start from my radio offers the
same choice before **Connect and read**.

### Empty page

Two actions:

| Action               | When                    | What                                                                          |
| -------------------- | ----------------------- | ----------------------------------------------------------------------------- |
| **Backup radio**     | Web Serial + descriptor | Connect → read → **auto-download zip** → populate RAM session → close session |
| **Open backup file** | Always                  | File picker → parse zip → same inspect UI; no serial until Restore            |

On the AT-D890UV a third section, **Vital data**, offers **Back up vital data** (calibration and identity, read twice, own zip, sensitivity warning) and **Open vital data file** (read-only summary: serial, frequency range, per-unit hash, local info decode). It is separate from the codeplug zip and has no restore.

An AT-D890UV backup that holds a Brandmeister AirSecurity seed shows a warning on this page ([Brandmeister AirSecurity seed](../modded-firmware/airsecurity-seed.md)).

On the Retevis RT95 a **Safety backup** section offers **Back up calibration** (EEPROM `0x3B00`–`0x3FFF`, the part a codeplug write cannot rebuild), **Back up full EEPROM** and **Use a backup file I already have**. It asks first for the serial number typed from the radio's label, which is how a backup is matched to a radio. The file downloads, and a saved record is made only when the operator confirms they saved it (or verifies a file they already have). Read-only; Studio has no restore for it. Details: [rt95/backup-restore.md](../../reference/radios/retevis/rt95/backup-restore.md#safety-backup-calibration-region).

Copy: this is not Write; the zip stays on the operator’s disk; the file may contain contact banks / callsigns.

For radios whose restore depends on a live address map (DM-32): **warn at backup** that restore will not work after a factory reset. A factory-reset radio is already in a working state; remapping is out of scope.

On the KT-WP12 with the MM9PDY firmware a **Use a saved backup** section has its own **Restore this backup** and **Allow transmitting**, and the generic Restore stays off. Both take only a full backup of the connected radio. Details: [radio home](../../reference/radios/qyt/kt-wp12-mm9pdy/README.md#restoring-a-backup).

### Backup radio (live)

1. Request a serial port (`openRadioSessionForEgress`, purpose `read`, force port selection).
2. `session.radio.download()` — existing clone download.
3. Pack `manifest.json` + one bin per named region.
4. **`downloadZip` immediately.** Having a file is the primary success; filling the page is secondary.
5. Keep an in-memory session; progress uses the existing radio-io modal as a **read**.
6. Close the session. Restore will connect again.

Filename: `radio-backup-<modelId>-<stamp>.zip`. The operator's radio name, label and description are never part of the filename.

### Open backup file

Unzip → validate `format` + `version` → reconstruct image / sparse regions → same RAM session. Offline. Invalid or unsupported version → error, empty page.

Do **not** import old Radio Info debug zips (`hydration.json`). None are expected in the wild.

### Populated page

1. **Restore to radio** at the top (dangerous primary). Disabled until that adapter implements restore, with copy that backup/inspect is available.
2. Identity + **coverage honesty** (see archive).
3. Region table: restorable vs inspect-only. Restore defaults to **all restorable** regions; the operator may uncheck restorable rows. Inspect-only rows cannot be enabled. The service drops inspect-only even if the UI is tampered.
4. Inspect body: **what is on this image**, not “written from your build.” Occupancy plus **expandable** channel / zone / scan / talk-group / contact lists where codecs already exist. D890 Local info (including the read-only AT-D890 frequency range row, [band-code.md](../../reference/radios/anytone/at-d890uv/band-code.md)) / optional settings / APRS / alarm stay collapsed read-only forensics. Inspect-only regions remain in the region table and are not restore targets.
5. Secondary: save zip again / clear / read again.
6. **Backups saved this session** (last section, on the empty and populated page): each backup taken on this page or saved from the Write's Review, newest first, with the radio's own name when known and the model beneath it (the model alone when no name: the Backup page cannot read a name, Review can on the D890), its serial in full and the time; "No backups this session" when there are none. Per build (a radio backed up under another build is not listed here), per tab, in memory only, cleared by a reload. A blank serial is listed but never matches another backup, so Review does not claim "Backup saved" for a radio whose serial it cannot read ([#1393](https://github.com/pskillen/codeplug-studio/issues/1393) PR 4d; store `radioSessionBackups.ts`). The Export panel's Backup card shows the latest entry.

Write-coverage tables stay on the **Export** write panel. They must not become the lead copy here.

### Restore after a range change

On the AT-D890UV, when the connected radio's range (the sanitised code from its ident) differs from the one in the zip's LocalInfo (above 18 reads as 0, and 14 without `890#` reads as 0), Restore **forces every restorable region** and the Review step says "This radio's range has changed since the backup, so Studio restores everything together. Restoring settings alone would stop the radio starting." A same-range Restore is unchanged. The Danger zone's wizard does the same restore itself ([danger-zone.md](danger-zone.md)).

### Unfinished range change banner

When this browser holds an unfinished range-change record (stage `sending`, `changed` or `restored`) the page shows the red banner with **Resume** (or **Check**) above its content, for D890 builds ([RangeChangeBanner](../../../src/app/components/dangerZone/RangeChangeBanner.md)).

### Restore

[`RadioRestoreDialog`](../../../src/app/components/builds/RadioRestoreDialog/RadioRestoreDialog.md) on the same egress shell as Write:

1. **Connect** — port picker, then pre-flight (model, full serial, serial match or model match when the backup has no serial). **Serial mismatch refuses here** with no retry; nothing is sent.
2. **Review** — always shown: this radio, the backup (model, serial, when taken), regions to restore, the range-mismatch note when it applies, "Nothing has been written yet." (after a Restore that stopped part way: the radio may still hold part of it), destructive **Restore to this radio**.
3. **Restoring** — `StageProgress` with the adapter's `restore` plan; copy must not say "Writing codeplug."
4. **Restart** — countdown when the radio declares a restart after the session ends (no check step).
5. **Done** — green summary, the radio's optional success note (e.g. DM-32UV power-cycle), **Back to Export**.

Backup **reads** still use [`RadioIoProgressModal`](../../../src/app/components/builds/RadioIoProgressModal.md); failed reads show [`ErrorPanel`](../../../src/app/components/egress/ErrorPanel/ErrorPanel.md).

Optional post-restore verify where the descriptor already has `writeVerify` (same idea as Write). Not a blocker for families without hooks.

---

## Archive format (Studio contract)

This is **our** zip, not a CPS format. Pack/parse live in `src/integrations/radio-io/backup/` (no React, no IndexedDB, no `RadioBuild`). UI must not parse zip entries ad hoc.

Prefer **one bin per named memory region** (zip compresses well). A single contiguous `memory.bin` is only a fallback when the adapter truly has one clone with no region map.

```text
radio-backup-<modelId>-<stamp>.zip
  manifest.json
  regions/
    channels.bin
    zones.bin
    local-info.bin       # diagnostics; restoreRole: inspect-only
    calibration.bin      # when the radio has an isolated cal table; inspect-only
    …
```

```ts
type RadioBackupRegionRole = 'restorable' | 'inspect-only';

interface RadioBackupRegionV1 {
  id: string; // stable, e.g. 'channels' | 'local-info' | 'calibration'
  label: string;
  address: number;
  byteLength: number;
  path: string; // zip path under regions/
  restoreRole: RadioBackupRegionRole;
}

interface RadioBackupManifestV1 {
  format: 'codeplug-studio-radio-backup';
  version: 1;
  capturedAt: string; // ISO
  capturedVia: 'web-serial' | 'android-usb-serial' | 'web-bluetooth' | 'android-ble' | 'file';
  app: { buildEnv: string; buildVersion: string }; // __BUILD_ENV__ / __BUILD_VERSION__
  radioModelId: string; // descriptor.modelIds[0]
  descriptorLabel: string;
  firmware?: string;
  serial?: string; // when the adapter can read one
  coverage: 'full-clone' | 'known-map-regions' | 'partial';
  imageByteLength: number;
  regions: RadioBackupRegionV1[];
  restoreFragileAfterFactoryReset?: boolean;
  addressBase?: number;
  dm32ContactsBase?: number;
  dm32ContactsEnd?: number;
  radioName?: string; // operator's own, descriptive only
  label?: string; // operator's own, descriptive only
  description?: string; // operator's own, descriptive only
}
```

Reject unknown `format` / `version`, missing manifest, missing or truncated region bins.

`capturedVia` says how the image reached Studio: `web-serial` (a cable in a desktop browser), `android-usb-serial` (the
Android app's USB-OTG cable), `web-bluetooth` (Web Bluetooth in a browser), `android-ble` (the Android app's Bluetooth)
or `file` (a debug-page import). A live read sets it from the link it used, so a backup from the Android app's cable
now says `android-usb-serial` (the value existed but was never set). Bluetooth values appear only for radios with a
Bluetooth link, behind the [developer-mode](../developer-mode/README.md) gate on prod.

### Radio name, label and description

Three optional fields so several radios' backups can be told apart: **radio name** (for example "Radio 1"), **label** and **description**. They are descriptive only: never matched, never a foreign key, never part of the serial or restore identity check, never in a filename, never exported to a CPS.

- **At backup time:** the Backup section shows the three inputs above **Backup radio**; what is typed goes into the manifest of the zip that is downloaded. Debug-page captures (Radio debug) have the same inputs above **Read radio**.
- **Edit later:** an opened or just-taken backup shows **Your notes on this backup**; committing an input (on blur) rewrites `manifest.json` only, in place of the held zip. Region bins and sidecars are carried over byte for byte, and the archive carries no hash over the manifest, so integrity checks are unaffected. **Save zip again** saves the edited zip.
- **Shown:** under the archive line when a backup is reopened, in Backups saved this session, and in the debug history's read picker.
- **Limits:** trimmed, blank fields dropped, capped at 64 characters (radio name), 80 (label) and 500 (description). Longer text in a file is shortened on open, not refused. A backup without the fields opens unchanged, and no schema version changed.
- Stored only in the zip; nothing is kept in browser storage or leaves the browser.

**Backup ⊇ restore.** Capturing LocalInfo, calibration, or extra FLASH is useful after a brick even when Restore will not send those bytes. Huge contact banks (D890-scale, tens of mebibytes) stay **out** of backup unless we already download them for inspect — do not start dumping contact FLASH.

**Coverage honesty:** adapters must not claim a chip dump when they only read a known map or a CHIRP-sized programming image. Small clones may be labelled `full-clone` **of the programming image**, not of the whole flash. Exact maps: radio reference docs.

v1 only at ship. No project schema bump. Archives are never stored in IndexedDB or YAML.

---

## In-memory session

React page state only (same lifetime as the former Radio Info bag):

```ts
type RadioBackupSession = {
  source: 'live-read' | 'file';
  manifest: RadioBackupManifestV1;
  image: MemoryMap; // or sparse cache reconstructed to MemoryMap
  inspectBag?: RadioCloneHydrationBag; // RAM-only, for existing summarise/decode UI
};
```

Build `inspectBag` with `descriptor.hydration.extractHydration(image, { protocol })` after a live read, or an equivalent reconstruct-from-blocks helper after file open. **Never** `persistBuild`.

---

## Restore guards (locked)

1. Connected `descriptor.modelIds` must include `manifest.radioModelId`.
2. If `manifest.serial` is non-empty, live serial must match or restore is **refused**. Operator confirm is only “this is the same radio we already matched,” not a bypass.
3. If the family has no serial in the archive: model match + confirm showing firmware / label.
4. Write **only** `restoreRole: 'restorable'` regions. Never LocalInfo. Never calibration. Still honour each radio’s existing unsafe skip-write addresses (see that radio’s protocol docs).
5. If `restoreFragileAfterFactoryReset` and live discovery bases ≠ manifest: **refuse**. Remap is out of scope.
6. If the protocol has no `restoreFromBackup`: inspect only; Restore stays disabled.
7. Restore follows the build profile's Write gate (`resolveRadioWriteGate`): a profile whose Write is hidden on prod (`prodWriteDisabled` on the compatible profile; no profile carries it today; [developer mode](../developer-mode/README.md) shows it on that device) has Restore disabled on prod too, in the page and in `restoreRadioBackup` (`prod-disabled`). Other profiles are unchanged.
8. **RT95:** the backup's band code (image `0x326D`) must equal the connected radio's ident band, or Restore is **refused** before any block is written with a message naming both codes. A radio of another band would otherwise get this backup's frequency limits.

**Must not** call: `assemble()`, `buildRadioWriteProjection`, `prepareRadioWriteImage`, `mergeChannelsIntoHydration`, or D890 encode/assemble-from-build helpers.

**Backup from the Write's read (AT-D890UV, [#1393](https://github.com/pskillen/codeplug-studio/issues/1393)).** A Backup is `download()` + `extractHydration` + `packLiveRadioBackup`, and a codeplug Write runs the same `download()` before it transmits. The Write stepper's Review step therefore offers **Save backup now**: it packs the read the Write already holds (`packAtD890BackupFromSession`, from a copy of the cache taken at the pause) into the same zip, with no further radio traffic. A settings-only Write reads only the settings spans, so Review's button first reads the rest in the held session. Review appears only when it has something the user must act on ([#1638](https://github.com/pskillen/codeplug-studio/issues/1638)), and the backup offer alone is not that, so a clean Write runs without offering it: back up from this page before **Write radio** to be sure of one. Restore is unchanged.

The reverse holds too: the AT-D890UV settings-only Write (`uploadSettingsPatches`) reuses the Write RMW core and must never call `restoreFromBackup` or replay a settings region. Restore is the only whole-region settings replay.

App entry: `src/app/services/radioBackupRestore.ts` — a sibling of write session code, not a branch inside `prepareRadioWriteImage`.

Protocol hook (placement: `CloneImageRadio` preferred so restore can use the live pipe):

```ts
restoreFromBackup?(
  archive: { manifest: RadioBackupManifestV1; image: MemoryMap },
  opts: {
    regionIds: readonly string[];
    onProgress?: ProgressFn;
    signal?: AbortSignal;
  },
): Promise<void>;
```

---

## Per-family behaviour (conceptual)

Write-codeplug overlay semantics stay as they are. Restore is a **sibling** of `upload`, not a flag on Write.

Exact region-role tables ship in each radio’s reference docs when that adapter’s restore lands. Rules that must hold:

| Family                      | Backup                                                                                                                                                                                                                                                                                                                      | Restore                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AT-D890UV                   | Sparse known-map regions, including LocalInfo for diagnostics. Not the huge digital-contact FLASH. Coverage `known-map-regions`.                                                                                                                                                                                            | Erase-unit RMW of restorable codeplug-shaped regions (channels, zones, scan, talk groups, RX lists, optional settings, APRS, and the settings-unit extents and VFO A/B a range change wipes, …) onto a **fresh live read** of those units — never a virgin blank map. The talk-group order and position tables are rebuilt from the restored list, so a backup without them works too. Omit LocalInfo and calibration. Keep the existing unsafe skip-write address. |
| OpenGD77 (DM-1701, MD-9600) | Named FLASH spans.                                                                                                                                                                                                                                                                                                          | Replay archive FLASH; force dirty vs empty/blank prior (not vs live, and not vs an armed write projection). Then **SAVE_REBOOT**, same as today’s upload.                                                                                                                                                                                                                                                                                                           |
| UV-5R Mini / UV-21 Pro V2   | CHIRP-sized programming clone (named MEM regions). No isolated cal table in Studio’s layout.                                                                                                                                                                                                                                | `upload` of that programming clone. Residual: if the vendor hid cal inside those spans, we do not isolate it — document that; do not invent offsets. Write-codeplug overlays in-session (not this zip).                                                                                                                                                                                                                                                             |
| DM-32UV                     | Sparse blocks including isolated calibration (inspect-only) plus V-frame bases in the manifest. Backup shows and exports the calibration page and, when both reads match, the factory sector; Write and Restore do not send the calibration page ([calibration](../../reference/radios/baofeng/dm-32uv/backup-restore.md)). | Restorable blocks only. Live address/contact bases ≠ manifest → refuse. Duplicate occupied tags are refused before any write, and a successful Restore tells the operator to power-cycle ([protocol](../../reference/radios/baofeng/dm-32uv/protocol.md#write-codeplug-4kb-block)). Warn at backup about factory reset. Write-codeplug overlays in-session (not this zip).                                                                                          |
| RT95                        | Small programming clone. No serial in layout.                                                                                                                                                                                                                                                                               | Clone `upload` of zip bytes (no live pre-write read inside `upload()`). Write-codeplug overlays in-session (not this zip).                                                                                                                                                                                                                                                                                                                                          |
| KT-WP12 (MM9PDY firmware)   | All 16 KB, read twice and compared, whatever the memory holds. Calibration, identity and factory data are inspect-only. A Write over a memory that isn't ours saves one from Review first.                                                                                                                                  | Its own section and dialog, not the generic one. 0000 to 30FF of a full backup, whole, and only to the radio it came from, which everything from 3100 up must prove in the same session. Needs a fresh backup and a yes at the radio ([radio home](../../reference/radios/qyt/kt-wp12-mm9pdy/README.md#restoring-a-backup)). Not tested on a radio.                                                                                                                 |

**i002 lesson (D890 Write):** encoding modelled bytes onto a blank map bricks the radio. Restore must overlay archive bytes on **this session’s live units**, not fill blank flash. That lesson is about the radio’s erase-unit behaviour, not about bringing stash back. Write-codeplug for all shipped adapters overlays this PROGRAM session; Restore stays zip replay via `restoreFromBackup`.

---

## Identity

Reuse the same live serial helpers Write already uses on D890 (LocalInfo). Persist serial **in the zip** at backup time. Restore compares **file vs live**.

This is the opposite of removing stash-vs-live checks on **Write**. Restore needs a file-vs-live check because the file is the other session.

Do not revive stash-vs-live asserts against project hydration.

---

## Privacy

In-app warning that the zip can contain contact banks and callsigns. Filename is operator-visible. No analytics of zip contents. The RT95 safety-backup record in browser storage holds the serial, file name, fingerprint and date, never the backup bytes.

---

## Layers and vendor boundary

This feature is **radio-io memory**, not library or build modelling.

| May                                                                                         | Must not                                                         |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `src/integrations/radio-io/backup/`, radio protocol `restoreFromBackup`, app route/services | `RadioBuild` / library entities / IndexedDB as the store         |
| Ephemeral RAM bag for inspect decode                                                        | Persist `radio-clone` hydration for backup                       |
| Named region ids in the Studio zip                                                          | CPS column names, OpenGD77-shaped library zones, name-string FKs |

Internal relationships stay UUID-based in the library. Backup files key radios by descriptor `radioModelId` + optional serial — that is an **external identity**, not a library FK.

---

## Planned code anchors

| Layer       | Path                                          | Role                                           |
| ----------- | --------------------------------------------- | ---------------------------------------------- |
| Archive     | `src/integrations/radio-io/backup/`           | Manifest types, pack, parse, validate          |
| Protocol    | `CloneImageRadio.restoreFromBackup`           | Per-radio replay beside `upload`               |
| App service | `src/app/services/radioBackupRestore.ts`      | Identity, region filter, progress; no assemble |
| UI          | `BuildRadioBackupPage` (`/builds/:id/backup`) | Empty / inspect / restore                      |
| Inspect     | `RadioCloneSummaryView` (inspect variant)     | On-image lists                                 |
| Progress    | `RadioIoProgressModal` `operation: 'restore'` | Distinct from Write                            |
| Download    | `downloadZip` / `isoTimestampForFilename`     | Auto-download backup                           |
| Retired     | `BuildRadioInfoPage`, `radioInfoExport.ts`    | Redirect / replace                             |

---

## What this is not

- Not a substitute for modelled Write (operators still curate the library and write a build).
- Not importing backup channels into the library.
- Not NeonPlug donor retain or CPS file donors.
- Not cloud / Drive auto-upload (the operator may copy the zip themselves).
- Not dumping D890-scale contact FLASH.
- Not remapping DM-32 after factory reset.
- Not deleting the `prodWriteDisabled` flag, unused today but kept for the next bring-up.

---

## Manual verify (once shipped)

1. On a healthy radio: Backup / Restore → **Backup radio** → zip in Downloads; page fills; project YAML unchanged.
2. Leave the page and return — session gone; **Open backup file** restores inspect offline.
3. Restore to the **same** radio → boots; inspect-only identity/cal regions unchanged vs the zip.
4. Attempt restore with a mismatched serial (or a zip from another unit) → refused before protocol write.
5. Confirm Export **Write** still uses assemble + in-session overlay (or stash, on unmigrated families) and does not read the backup zip.

Hardware verify is part of shipping each family's restore. Remaining radios: **hardware verify pending** — operator waived live radio; tester feedback later. Do not claim HW-verified.

---

## Related

- Hub: [radio-read-write README](README.md).
- Adapter checklist: [adding-a-radio-adapter.md](adding-a-radio-adapter.md) (backup region roles + `restoreFromBackup`).
- Write verify (optional after restore): [write-verify.md](write-verify.md).
- Radio protocol / coverage: `docs/reference/radios/<manufacturer>/<model>/`.
- Stash removal: [#874](https://github.com/pskillen/codeplug-studio/issues/874). Radio Info absorbed: [#876](https://github.com/pskillen/codeplug-studio/issues/876).
