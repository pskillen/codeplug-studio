# QYT KT-WP12 backup and restore

Backup reads the whole 0x4000-byte clone image and stores it in two named regions:

| Region    | Address         | Bytes    | Role           | Holds                                                         |
| --------- | --------------- | -------- | -------------- | ------------------------------------------------------------- |
| `clone`   | `0x0000-0x30FF` | `0x3100` | `restorable`   | Channels, names and settings: what Write sends                |
| `factory` | `0x3100-0x3FFF` | `0x0F00` | `inspect-only` | Band limits, fingerprint and factory data. Never written back |

Coverage is `full-clone`. Dispatch is by **exact** model id (`QYT KT-WP12`, `KT-WP12`, `Anysecu WP-9900`,
`WP-9900`); a near-miss id falls through to the generic single-region clone.

## Restore

Restore uploads the backup's `clone` region (`0x0000-0x30FF`) through the same guarded sender as Write: 784 frames,
none at or above `0x3100`. It does not assemble a build or read the radio first.

Checks, all before any byte is sent (a refusal says nothing was written):

- the backup's model id is one of the four above;
- the backup image carries `WP3094` at `0x3F70`;
- every selected region is `restorable` and ends at or below `0x3100` (the `factory` region is never written);
- at least one region is selected.

The upload's own ident then has to contain `WP3094` too, which is the live-radio half of the match (the live
`0x3F70` cannot be read inside an upload session). After a read in the same connection Restore waits out the radio's
restart like Write does.

Never restored: the `factory` region (band limits, fingerprint, factory data).

Code: `src/integrations/radio-io/radios/btech-family/backupRegions.ts`, dispatch in
`src/integrations/radio-io/backup/regionsFromDownload.ts`.
