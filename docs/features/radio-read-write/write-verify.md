# Cross-session write verify

**Tracking:** [#838](https://github.com/pskillen/codeplug-studio/issues/838) · epic [#632](https://github.com/pskillen/codeplug-studio/issues/632)

Operators can confirm that bytes **actually transmitted** during a Web Serial Write landed on flash after the radio commits. The workflow is shared; compare semantics are **per-radio** on optional `writeVerify` hooks on `RadioDescriptor`.

---

## Purpose

Some radios stage writes to RAM and commit on `END` (AT-D890UV, OpenGD77 `SAVE_REBOOT`). In-session read-back shows **pre-commit flash**, so verify must run in a **new** session after restart. Other families (RT95, UV-17Pro, DM-32UV) keep the port usable without reboot — verify still reconnects in a fresh session but the progress modal skips restart-wait copy.

The app orchestration (post-write prompt, debounced **Verify write** button, progress modal, report modal, debug export) is generic; adapters supply staging capture, read-back scope, compare, and markdown formatting.

---

## Code anchors

| Layer       | Path                                                                         | Role                                                       |
| ----------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Contracts   | `src/integrations/radio-io/writeVerify.ts`                                   | `WriteVerifyResult`, hooks, JSON staging helpers           |
| Compare     | `src/integrations/radio-io/writeVerifyCompare.ts`                            | Shared staging compare + region summarize                  |
| Descriptor  | `RadioDescriptor.writeVerify` in `types.ts`                                  | Optional `WriteVerifyHooks`                                |
| Session     | `src/app/services/radioIoSession.ts`                                         | `uploadPreparedRadioWrite`, `verifyRadioWrite`             |
| Persistence | `src/app/services/writeVerifyStorage.ts`                                     | `sessionStorage` key `radioIo.writeVerify.pending`         |
| UI          | `BuildRadioIoPanel.tsx`, `WriteVerifyReport.tsx`, `RadioIoProgressModal.tsx` | Gate on `descriptor.writeVerify`; soft/hard reconnect copy |
| Adapters    | `radios/*/writeVerifyHooks.ts`                                               | Per-radio staging + compare                                |

---

## Extension pattern (new radio)

1. **Implement `WriteVerifyHooks`** on the radio descriptor:
   - `captureAfterUpload(session)` — snapshot **transmitted** staging chunks (and optional pre-upload kept regions). Never include addresses skipped at transmit.
   - `runVerify(session, pending, opts)` — cross-session read-back + compare; populate `WriteVerifyResult.regionGroups` for the report table.
   - `formatDebugMarkdown(result, context)` — agent-oriented export (full mismatch list + hints).
   - `requiresCrossSessionReconnect` — `true` when Check write needs a new session after the radio restarts; `false` for soft reconnect (RT95, UV, DM-32). Whether the radio reboots after END is `RadioDescriptor.restartAfterEnd`, not this flag.
   - `reportLabels` — optional kept-section title and pass summary for the verify report modal (D890: "Preserved settings", "6 sentinel regions").
2. **Kept snapshot opacity** — serialize adapter-specific retained bytes into `WriteVerifyKeptSnapshot` (`Record<string, unknown>`). D890 and OpenGD77 use `{ entries: [{ id, data: number[] }] }`.
   - A Write may deliberately change a kept span. D890: the kept JSON carries the Write's settings patches (`patches`: field id, address, bytes, mask; absent in payloads stored before they existed). The sentinel compare expects each span to read `before ⊕ patches`: a patched byte must equal its new value, every other byte must equal `before` ([#1394](https://github.com/pskillen/codeplug-studio/issues/1394), [at-d890uv-radio-settings.md](at-d890uv-radio-settings.md)).
3. **Compare exclusions** — document adapter-owned rules (D890: erase-unit bookkeeping; `not_read` never fabricates bytes). Prefer `writeVerifyCompare.ts` for full-image / dirty-sector adapters.
4. **No app `instanceof`** — `instanceof` for concrete protocols stays inside the adapter module only (same rule as `RadioHydrationHooks`).
5. **Storage** — generic `writeVerifyStorage` matches `buildId`, `egressId`, and **`profileId`**.

`ChannelData` writable vs verify prefix note (D890): staging may cover `0x40000` spans while verify read uses `0x4000` region chunks plus spill paths — document per-radio in tier-3 protocol docs.

---

## Operator flow

1. **Write to radio** completes; if `descriptor.writeVerify` is defined, staging (+ optional kept) snapshots persist to `sessionStorage`.
2. The Write stepper's step 5 (**Restart & check**) offers **Check write** after `restartAfterEnd.seconds` when the descriptor declares it (D890 and OpenGD77: 20 s), or immediately when the radio does not restart. It is optional: **Skip and finish** clears the pending storage.
3. Operator clicks **Check write** → new session (a new port prompt on the cable) → read-back compare. Over Bluetooth, Check write reuses the radio chosen for the Write (no second chooser) and waits up to 20 seconds for it to restart before it gives up. A UV-5R Mini (MM9PDY) target is never written or checked over Bluetooth. If Check write cannot reconnect (or is cancelled) the error says the write had finished and offers **Check write** again; it never says the codeplug is partial. The Done step says whether the check passed, failed or was skipped, and **View check report** opens the **Write verify report** modal.
4. Closing the stepper from step 5 clears pending storage.

Radios without `writeVerify` skip the prompt entirely.

---

## Shipped adapters (Phase 0 + Phase 1)

| Family                 | Hooks module                         | Staging source                | Read-back                                               | Reconnect |
| ---------------------- | ------------------------------------ | ----------------------------- | ------------------------------------------------------- | --------- |
| AT-D890UV              | `at-d890uv/writeVerifyHooks.ts`      | upload staging + sentinel     | modelled regions + spill                                | hard      |
| RT95                   | `rt95/writeVerifyHooks.ts`           | 16 B blocks `0x0000`–`0x3290` | full `download()`                                       | soft      |
| UV-5R Mini / UV-21     | `uv17pro-family/writeVerifyHooks.ts` | 64 B plaintext @ radio addr   | full `download()` (decrypt)                             | soft      |
| OpenGD77 1701 / MD9600 | `opengd77/writeVerifyHooks.ts`       | `collectDirtySectors`         | full `download()` + kept compare + User Database digest | hard      |
| DM-32UV                | `dm32uv/writeVerifyHooks.ts`         | post-remap 4 KB upload blocks | bulk read staged addresses only                         | soft      |
| QYT KT-WP12            | `btech-family/writeVerifyHooks.ts`   | 16 B blocks `0x0000`–`0x30F0` | full `download()`, plus a **Never written** group       | soft      |

The Mini's Zone table span also covers its scan-set frames.

The KT-WP12 adds a third group, **Never written**: the span above the write fence is read before Write and compared after, so a bench run can prove the fence on hardware.

Tier-3 protocol notes: each radio's `protocol.md` under `docs/reference/radios/`.

---

## Manual verify

1. `npm run dev` — open a build with a shipped `radio-io-*` egress.
2. Read → Write → **Check write** → confirm report pass/fail.
3. **Hard reconnect:** D890, OpenGD77 — wait for radio UI before verify.
4. **Soft reconnect:** RT95, UV, DM-32 — verify prompt appears without restart-wait copy.
5. Grep: no `profileId === 'radio-io-*'` gate in `BuildRadioIoPanel` verify path; no adapter `instanceof` in `radioIoSession.ts`.

---

## Related

- [WriteVerifyReport.md](../../../src/app/components/builds/WriteVerifyReport.md)
