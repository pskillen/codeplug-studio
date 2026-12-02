# StageProgress

Unified progress list for radio read, write, restart wait, and check.

## Purpose

Shows one pattern for every transfer inside export and write dialogs: an overall bar, elapsed time, an optional time-left estimate, group headings when several phases run in one step, and the planned stage list (or a growing list when the radio declares no plan).

## Props

| Prop              | Type                     | Notes                                        |
| ----------------- | ------------------------ | -------------------------------------------- |
| `groups`          | `StageProgressGroup[]`   | Rows per phase; optional `title`             |
| `progress`        | `ProgressUpdate \| null` | Latest event from the radio session          |
| `startedAt`       | `number \| null`         | Run start (ms) for elapsed                   |
| `estimateSeconds` | `number \| null`         | Fallback until the live estimate is ready    |
| `running`         | `boolean`                | Ticks elapsed; drives estimates              |
| `lead`            | `ReactNode`              | Intro line above the bar                     |
| `testId`          | `string`                 | Root `data-testid`; default `stage-progress` |

## Usage

```tsx
<StageProgress
  lead={<>Connecting to {radioLabel} and reading it…</>}
  groups={[{ id: 'read', rows: view.readRows }]}
  progress={view.progress}
  startedAt={view.readStartedAt}
  running={view.busy}
/>
```

## Behaviour

- Overall progress weights every row that has a `weight` across all groups.
- `RadioIoStageList` renders each group with `hideOverall` (row icons and in-stage bars only).
- Pending planned rows are dimmed until the first row leaves `pending`.
- Headings render only when `groups.length > 1` and the group has a `title`.
- A `waiting` event (`ProgressUpdate.waiting`, no `stage`: the radio restarting between two sessions, KT-WP12) shows its message on the meta line instead of a count, hides the time-left estimate, moves no row, and restarts the rate clock so the wait never counts as transfer or dilutes the upload's rate.
- Elapsed updates every second while `running`; stays visible when the run ends.
- While `running`, the meta line shows the overall percent and, for a stage with more than one step, the count
  (`Codeplug blocks: 1,234 of 2,048`).
- Time left is live: worked out each second from the row weights and the events so far (the same estimate
  `RadioIoStageList` shows), once 2 s of events have arrived. Until then it falls back to `estimateSeconds` (the
  Review step's estimate), so a write that skips Review still shows time left. It is only as good as the plan's
  weights.
- Optional `bytes` / `bytesPerSecond` on a progress update show under the meta line when present.

## Related

- [RadioIoStageList.md](../../builds/RadioIoStageList.md)
- [docs/features/radio-read-write/README.md](../../../../docs/features/radio-read-write/README.md)
