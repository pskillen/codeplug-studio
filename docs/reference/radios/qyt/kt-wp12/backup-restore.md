# QYT KT-WP12 backup and restore

Backup reads the whole 0x4000-byte clone image and stores it in two named regions:

| Region    | Address         | Bytes    | Role           | Holds                                                         |
| --------- | --------------- | -------- | -------------- | ------------------------------------------------------------- |
| `clone`   | `0x0000-0x30FF` | `0x3100` | `restorable`   | Channels, names and settings: what Write sends                |
| `factory` | `0x3100-0x3FFF` | `0x0F00` | `inspect-only` | Band limits, fingerprint and factory data. Never written back |

Coverage is `full-clone`. Dispatch is by **exact** model id (`QYT KT-WP12`, `KT-WP12`, `Anysecu WP-9900`,
`WP-9900`); a near-miss id falls through to the generic single-region clone.

**Restore: not yet.** It arrives with the bench-write step, after the owner has written a real radio.

Code: `src/integrations/radio-io/radios/btech-family/backupRegions.ts`, dispatch in
`src/integrations/radio-io/backup/regionsFromDownload.ts`.
