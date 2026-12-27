# RepeaterBook Export API reference

**Status: suspended.** Studio does not contact RepeaterBook. This page records why, and keeps the API notes and field mapping in case access is agreed again.

This is a **remote directory API**, not a CPS wire format. The HTTP client, parser and mapping were removed with the suspension; git history has them (last in release 2.26.0). Feature behaviour: [repeater directories](../../../features/repeater-directories/README.md).

## Suspension (20 December 2026)

RepeaterBook suspended App #103. The approval (request #181) covered a client-only app: each user's browser or device calling RepeaterBook with that user's own token. Studio's web build instead relayed the token through a Cloudflare Pages Function, because browsers can't set the `User-Agent` RepeaterBook requires and the export endpoints don't allow browser cross-origin calls. That relay was outside the approval. The suspension applies to Studio, not to users' RepeaterBook accounts.

What Studio does now:

- No search, channel check, token prompt or retry for RepeaterBook anywhere in the app. The HTTP client and parser are removed.
- `/library/channels/add-from-repeaterbook` explains the pause and links to other directories.
- **Settings → API keys and tokens → RepeaterBook** has no token field. It offers **Remove saved token** when an earlier version saved one.
- `GET /api/repeaterbook/export` always answers **410** with `code: "integration_suspended"` and a plain message. It never reads the token header and never calls RepeaterBook. It exists for open tabs and installed Android apps that still call it. It avoids 403 and 429 because those versions replace the message for 403 and start a cooldown for 429.

**Don't restore lookups without RepeaterBook's written approval of the exact data route**, including anything that passes through a Studio server.

## Registration

| Property                  | Value                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| App name                  | Codeplug Studio                                                                                                  |
| App ID                    | `103` (suspended)                                                                                                |
| User-Agent (prefix match) | `CodeplugStudio/1.0 (+https://codeplug.mm9pdy.net; mm9pdy@gmail.com)`                                            |
| Token model               | **Distributed** — each user generates `rbuapp_…` from [API Apps](https://www.repeaterbook.com/user/api_apps.php) |
| Policy                    | [RepeaterBook API wiki](https://www.repeaterbook.com/wiki/doku.php?id=api)                                       |

No shared `app_` token in source, build artefacts, or documentation.

## Authentication

| Header           | Value                                                       |
| ---------------- | ----------------------------------------------------------- |
| `X-RB-App-Token` | User's `rbuapp_…` token (preferred)                         |
| `User-Agent`     | Approved string above — **required**; prefix match enforced |

Earlier versions of Studio stored the token in browser `localStorage` (`codeplug-studio:repeaterbookToken`). The current version only reads that key to offer removal.

## Endpoints

| Endpoint        | Scope                            | Base                                             |
| --------------- | -------------------------------- | ------------------------------------------------ |
| `export.php`    | `api.export` — North America     | `https://www.repeaterbook.com/api/export.php`    |
| `exportROW.php` | `api.export_row` — rest of world | `https://www.repeaterbook.com/api/exportROW.php` |

### Query parameters

**North America (`export.php`):** `callsign`, `city`, `landmark`, `state_id`, `country`, `county`, `frequency`, `mode`, `emcomm`, `stype` (GMRS). Callsign supports `%` wildcards.

**Rest of world (`exportROW.php`):** `callsign`, `city`, `landmark`, `country`, `region`, `frequency`, `mode`.

## Response shape

Success JSON:

```json
{
  "count": 1,
  "status": "success",
  "results": [ { "State ID": "06", "Rptr ID": 1, "Callsign": "W6TEST", … } ]
}
```

Error JSON (HTTP 4xx or `status: "error"`):

| Code                | Meaning                                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `auth_missing`      | Token required                                                                                                          |
| `auth_invalid`      | Bad token format                                                                                                        |
| `auth_inactive`     | Token or app inactive                                                                                                   |
| `auth_revoked`      | Token revoked                                                                                                           |
| `auth_scope_denied` | Token lacks endpoint scope                                                                                              |
| `ua_mismatch`       | User-Agent does not match approved policy                                                                               |
| `rate_limited`      | Too many requests — back off immediately ([RepeaterBook API policy](https://www.repeaterbook.com/wiki/doku.php?id=api)) |

HTTP **429** also indicates rate limiting.

## Listing record → `RepeaterListing`

Parse by **field name** — NA and ROW payloads differ slightly (NA may include `County`/`ARES`; ROW may omit `Region`).

| RepeaterBook field            | `RepeaterListing` / notes                                                                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `State ID` + `Rptr ID`        | `remoteId` as `{stateId}:{rptrId}`                                                                                                                                                                                       |
| `Callsign`                    | `callsign`                                                                                                                                                                                                               |
| `Nearest City` (+ `Landmark`) | `name`                                                                                                                                                                                                                   |
| `Frequency` (MHz string)      | `rxFrequencyHz` — repeater **output** (radio RX)                                                                                                                                                                         |
| `Input Freq`                  | `txFrequencyHz` — repeater **input** (radio TX)                                                                                                                                                                          |
| `TSQ` / `PL`                  | `rxToneHz` **and** `txToneHz` — prefer downlink (`TSQ`) CTCSS, applied to both sides (unlike ukrepeater's TX-only ETCC mapping — see [ukrepeater reference](../ukrepeater/README.md#ctcss-is-accessencode-tx-only-1254)) |
| `Lat`, `Long`                 | `location` when parseable                                                                                                                                                                                                |
| `Operational Status`          | `status` (`On-air`, `Off-air`, …)                                                                                                                                                                                        |
| `Country`, `State`            | used for display; band derived from RX MHz                                                                                                                                                                               |
| Mode capability flags         | `modes[]`, `primaryMode`, `colourCode` — see below                                                                                                                                                                       |

Boolean-ish fields use `"Yes"`/`"No"`, `"1"`/`"0"`, or empty string.

### Mode capability flags

| Field                 | Library mode             |
| --------------------- | ------------------------ |
| `FM Analog` = Yes     | `fm`                     |
| `DMR` = Yes           | `dmr` + `DMR Color Code` |
| `D-Star` = Yes        | `dstar`                  |
| `System Fusion` = Yes | `ysf`                    |
| `NXDN` = Yes          | `nxdn`                   |
| `APCO P-25` = Yes     | `p25`                    |
| `Tetra` = Yes         | `tetra`                  |
| `M17` = Yes           | `m17`                    |

If no digital flag matches, default to `fm` when `FM Analog` is Yes; otherwise first advertised mode.

## CORS (upstream)

RepeaterBook does not expose browser CORS for the export endpoints, and browsers cannot set the approved `User-Agent` on `fetch()`. A browser-only client is therefore not possible today.

## Attribution

Any UI showing RepeaterBook data must credit: **Data courtesy of [RepeaterBook.com](https://www.repeaterbook.com/)**.

## Related

- [repeater directories feature hub](../../../features/repeater-directories/README.md)
- [IRTS reference](../irts/README.md)
