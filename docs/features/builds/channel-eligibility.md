# RF channel eligibility

**Tracking:** [#612](https://github.com/pskillen/codeplug-studio/issues/612) · [#744](https://github.com/pskillen/codeplug-studio/issues/744)

Operators should not have to guess which library channels their radio can use. Studio filters **build** channel lists and **export candidates** from shared per-radio RF tables — the library itself stays unlimited.

## Purpose

| Layer                                      | RF caps applied?                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Library CRUD                               | No — all modes and frequencies allowed                                                            |
| Radio Build lists / pickers                | Yes — via `channelEligibleForRadio` (including wire-preview **Channels** and zone member pickers) |
| `assemble` / CPS export / Web Serial Write | Yes — ineligible channels never reach serialisers; **partial** mode drops on mixed channels       |

Wire translation (NeonPlug no-TX sentinels, Anytone receive banks, CHIRP analogue-only rows, etc.) is unchanged. Eligibility **drops whole channels** when no mode is supported or (by default) RX is out of band. When at least one mode is supported, `assemble` **projects** the channel: unsupported mode profiles are stripped from the export entity only (library rows stay intact), `primaryMode` is reconciled to a surviving profile, and one **info** note names the left-out modes. Targets without an RF capability row pass profiles through unchanged. Format adapters may still filter modes as a backstop; those notes are **info**, not Review stops.

## Gates

1. **Mode (always on):** the channel must have at least one `modeProfile` whose `mode` is in the radio target’s `supportedModes`.
2. **Frequency (default on):** when **Hide channels outside frequency range** is enabled on the build, the channel’s **RX** frequency (Hz → MHz) must fall in at least one configured range whose `modes` intersect the channel’s supported-mode profiles. Missing RX frequency counts as out of range. Overlapping bands: any matching range wins.

`nxdn` is a supported mode only on the AT-D890UV MM9PDY target (136–174 and 400–480 MHz). Whether a Write carries it depends on the radio, not the target: see [nxdn.md](../../reference/radios/anytone/at-d890uv/nxdn.md).

Per-radio tables live in `src/core/radio-targets/rfCapabilities.ts` and are mirrored on **Radio characteristics** (`/builds/:id/characteristics` → **RF bands and modes**). Tier-3 range tables: `docs/reference/radios/<mfr>/<model>/capabilities.md`.

## Export setting

| Field                               | Default     | Effect                                                             |
| ----------------------------------- | ----------- | ------------------------------------------------------------------ |
| `hideChannelsOutsideFrequencyRange` | `true` (on) | Hide out-of-band channels on build pages and omit them from export |

Toggle on **Export** (and flat-memory **Channels** / **Scan list** export settings). Persisted on `RadioBuild.exportSettings`; round-trips in native YAML.

When export skips whole channels, `assemble` adds a single grouped **info** note (count + names) — same path for CPS download and Web Serial Write. When a channel is included but some modes are unsupported (e.g. M17 on a DMR-only target), one **info** note per channel names the modes left out; Export Review and Write Review show these as notes, not problems.

## Toggle reconciliation (v1)

Changing the frequency hide toggle may surface channels that were previously filtered out. Studio does **not** fully reorder flat-memory slots or zone members automatically.

| Order state                                            | Behaviour                                            |
| ------------------------------------------------------ | ---------------------------------------------------- |
| Matches library grouping                               | Zone member hints reset to the new eligible set      |
| Overridden (`orderOrSlot` or custom zone member order) | Existing order kept; newly eligible IDs **appended** |

A confirm dialog warns that slot/member order may need redoing.

## Code anchors

| Module                                                          | Role                                                 |
| --------------------------------------------------------------- | ---------------------------------------------------- |
| `src/core/radio-targets/rfCapabilities.ts`                      | Authoritative Hz/MHz tables per `radioTargetId`      |
| `src/core/domain/channelEligibility.ts`                         | `channelEligibleForRadio`, mode projection, warnings |
| `src/core/domain/channelEligibilityReconcile.ts`                | Toggle reconciliation                                |
| `src/core/services/assemble.ts`                                 | Filters `assembleChannels`                           |
| `src/core/domain/exportOrderOrSlot.ts`                          | Flat-memory candidate sets                           |
| `src/app/components/builds/FrequencyRangeEligibilityFields.tsx` | Export toggle UI                                     |
| `src/app/components/builds/RadioRfCapabilitiesSection.tsx`      | Characteristics display                              |

## Receive-only channels

Eligibility and transmit permission are separate. An eligible channel with **Forbid TX** still exports and receives normally. AT-D890UV stock and MM9PDY direct-radio writes enforce the effective channel/build transmit policy for analog, DMR, and dual-mode channels. A channel's own transmit setting takes precedence over the build's default, which applies to channels left on Default. An allowed replacement channel clears the previous slot's transmit prohibition.

The D890 write codec programs PTT prohibition as well as its separate receive-only flag; the [channel-record reference](../../reference/radios/anytone/at-d890uv/channel-record.md) describes the boundary mapping. The library model stays vendor-neutral.

## Manual verify

1. **RT95 build** — AM/airband library channel hidden on Channels; FM in 136–174 / 400–490 visible.
2. **UV-5R Mini** — in-band AM (108–136 MHz) visible; DMR channel hidden (unsupported mode).
3. **DM-32UV** — AM airband in 87–136 MHz visible on Channels / zone wire preview and included in assemble / Web Serial Write; AM above 136 MHz hidden as out of range.
4. **DM-1701** — AM channel hidden; FM/DMR in 136–174 and 400–470 visible.
5. Turn off **Hide channels outside frequency range** — out-of-band FM appears on build lists; export shows eligibility warning.
6. **Radio characteristics** — bands/modes table matches the build’s `radioTargetId`.

## Related

- [builds hub](README.md)
- [cps-services.md](../import-export/cps-services.md) — `assemble` pipeline
