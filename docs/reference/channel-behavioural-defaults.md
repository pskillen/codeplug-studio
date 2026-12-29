# Channel behavioural defaults (internal model)

Tier-2 reference for how Codeplug Studio models **library-wide channel behavioural defaults**, per-channel overrides, and per-build export overrides — and how they resolve before CPS export.

Format wire mapping for each field is tracked per format ([#422](https://github.com/pskillen/codeplug-studio/issues/422)–[#425](https://github.com/pskillen/codeplug-studio/issues/425)). Feature hub: [library](../features/library/README.md).

## Cascade layers

A more specific setting beats a more general one. Precedence (later wins when set):

1. **Library** — `Library.channelDefaults` / `ProjectMeta.channelDefaults` (IndexedDB)
2. **Build** — `RadioBuild.exportSettings` optional defaults
3. **Channel** — the channel's or mode profile's own setting (`default` defers to the build, then the library)

This works both ways round: a channel's own **forbid** holds in a build that allows transmitting, and a channel's own **allow** holds in a build that forbids it. The layer reported beside a value is the one that decided it, also when a more general layer says the same.

```text
Library.channelDefaults
  → Build.exportSettings default (when set)
  → Channel / mode-profile own setting (unless `default`)
  → resolveEffective*()
  → export serialiser / cable Write / resolution summary UI
```

- TX deny and TX permit resolve against **channel** fields.
- Talker alias resolves against the **DMR mode profile**.
- Analog squelch mode resolves against each **analog mode profile**.

## Library defaults

`ChannelBehaviourDefaults` on `Library.channelDefaults` (required; factory-filled):

| Field               | Type                         | Factory default    |
| ------------------- | ---------------------------- | ------------------ |
| `forbidTransmit`    | `boolean`                    | `false` (allow TX) |
| `txPermit`          | `permitAlways` \| `busyLock` | `permitAlways`     |
| `sendTalkerAlias`   | `on` \| `off`                | `on`               |
| `analogSquelchMode` | `carrier` \| `tone`          | `carrier`          |

Native YAML: `library.channelDefaults` and mirrored `project.channelDefaults`. Schema **v18**.

## Channel / mode-profile overrides

| Field               | Where                      | Override type                             | `default` meaning |
| ------------------- | -------------------------- | ----------------------------------------- | ----------------- |
| `forbidTransmit`    | `Channel`                  | `default` \| `allow` \| `forbid`          | Use cascade       |
| `txPermit`          | `Channel`                  | `default` \| `permitAlways` \| `busyLock` | Use cascade       |
| `sendTalkerAlias`   | `ChannelModeProfileDMR`    | `default` \| `on` \| `off`                | Use cascade       |
| `analogSquelchMode` | `ChannelModeProfileAnalog` | `default` \| `carrier` \| `tone`          | Use cascade       |

Legacy `forbidTransmit: boolean` on import migrates: `true` → `forbid`, `false` → `default`.

Legacy channel-level `sendTalkerAlias` / `analogSquelchMode` migrate onto DMR / analog mode profiles at read time.

## Build defaults

Optional effective values on `BuildExportSettings`. When set, each replaces the library default for channels left on `default`; a channel's own setting still beats it:

- `defaultForbidTransmit` — `allow` \| `forbid`
- `defaultTxPermit` — `permitAlways` \| `busyLock`
- `defaultSendTalkerAlias` — `on` \| `off`
- `defaultAnalogSquelchMode` — `carrier` \| `tone`

Passed to exporters via `CpsExportOptions.channelBehaviourContext` (`mergeExportOptions` + `assemble` library slice). File export, the wire preview and a cable Write all resolve the same three layers: `mergeExportOptions` requires its library argument, so a caller cannot leave the library tier out by accident.

## Export status (shipped vs deferred)

| Field                 | Resolve helpers | CPS wire (format adapters)                                           |
| --------------------- | --------------- | -------------------------------------------------------------------- |
| TX deny               | Shipped         | Shipped (DM32, OpenGD77, Anytone, CHIRP forbid paths)                |
| Busy Lock / TX Permit | Shipped         | Shipped Anytone + DM32 `TX Admit`; export loss OpenGD77/CHIRP        |
| Send Talker Alias     | Shipped         | Shipped Anytone; export loss DM32/OpenGD77/CHIRP                     |
| Analog Squelch Mode   | Shipped         | Shipped Anytone + DM32 `RX Squelch Mode`; export loss OpenGD77/CHIRP |

### Cable Write

| Field                 | Written over the cable                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| TX deny               | Studio sends the RX-only setting to every supported radio. On the AT-D890UV it also moves channels between banks (see below) |
| Busy Lock / TX Permit | KT-WP12 (MM9PDY firmware) only                                                                                               |
| Send Talker Alias     | RadioFoundry radios only                                                                                                     |
| Analog Squelch Mode   | Not written on any radio, whichever layer sets it                                                                            |

**AT-D890UV receive-only channels:** the radio keeps receive-only broadcast FM and airband channels in banks of their own, so making such a channel receive only moves it, whichever layer sets it.

- **Broadcast FM (87.5–108 MHz):** left out of a cable Write, and so is a zone that holds nothing else. Review warns. Use the Anytone CSV files, which carry them in `FM.CSV`.
- **Airband:** written to the AM airband bank when at least one airband channel is in a zone. With none in a zone, a cable Write leaves the radio's AM airband bank alone and Review warns; file export still writes `AMAir.CSV`.

**Scan carriers:** the `… Scan` channel Studio adds for a zone-derived scan list (DM-32UV, AT-D890UV) has no setting of its own, so on a cable Write it follows the build default, then the library: receive only when the result is **forbid**, able to transmit otherwise. Its scan list is written the same either way. On the DM-32UV, PTT during a scan transmits on the channel last heard, in the cable Write and the CSV alike, so replying to a station follows that station's channel: a receive-only one refuses PTT. The `… Scan` channel's own setting governs PTT on that channel when no scan is running, and probably before a scan has heard anything (not confirmed on a radio). File export applies the same defaults: the row the DM-32UV CSV and NeonPlug exports copy to make the carrier leaves that channel's own behaviour settings behind.

## Telling the operator

The [build settings, file checks and Write flow](../features/builds/README.md#channel-settings-in-a-build) use `channelBehaviourReport`. The summary counts applicable build defaults and distinct channels with settings of their own. Matching overrides still count. A field the output cannot carry is labelled in settings and preview and excluded from its checks.

- A **problem** pauses Write when a channel explicitly allows TX and the effective default is **RX only**, whether inherited from the library or chosen on the build.
- A **notice** shows changed Default channels and other differing choices, including a build explicitly allowing TX over a receive-only library. Notices use info severity and never pause Write.
- An explicit setting that agrees with the default is visible in settings without creating an event. A later change to the default leaves it in place.

The Scan membership group uses the separate zone-member resolver. A parent skip also excludes projected children. Saved choices on inactive zone lists appear under Saved but unused. These explanations describe the projected settings. Hardware limitations can still apply, including [stock KT-WP12 TX inhibit](radios/qyt/kt-wp12/capabilities.md#rx-only-channels).

## Channels read from a radio

A radio stores whether a channel may transmit, not why. A cable Read and a codeplug import therefore store **default** for a channel that may transmit, never an own **allow** that would beat a later RX only build. A channel the operator already set to **allow** keeps it. The result screen says so, and warns when the build or library default makes those channels receive only.

## Orthogonal: scan inclusion

[`scanInclusion`](scan-inclusion.md) uses channel → build → format only (**no library tier**). Do not merge scan inclusion into `channelDefaults`.

## UI

- **Channel defaults** — `/library/channels/defaults` (nested under Channels)
- **Channel editor** — Frequencies tab (transmit, TX permit); Modes → DMR subtab (talker alias); Modes → analog subtab (squelch mode)
- **Build export** — optional build default segments. Under each, the panel says how many channels follow it instead of the library default and names the channels that keep their own setting
- **Export and Write** — checks show changes and exceptions. Review repeats build problems only. See [Telling the operator](#telling-the-operator)
- **Wire preview Resolution** — per-channel-row effective value + winning layer for each
  field, plus optional list columns — see
  [wire-preview.md — Resolution view](../features/builds/wire-preview.md#resolution-view)
  (absorbed the former `/builds/:id/export-resolution` About page)

## Related

- Epic [#388](https://github.com/pskillen/codeplug-studio/issues/388)
- [Adding a new format — behavioural defaults checklist](../features/import-export/adding-a-new-format.md)
- [Data model — schema v18](../features/data-model/README.md)
