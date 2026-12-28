# ErrorPanel

## Purpose

Shows a radio or Write dialog error with a consistent layout: what reached the radio, the message, an optional retry button, optional escape actions, and Debug details on every error.

## Props

| Prop         | Type                | Description                                                                 |
| ------------ | ------------------- | --------------------------------------------------------------------------- |
| `outcome`    | `WriteErrorOutcome` | Classified error (`kind: 'error'` only; cancelled outcomes render nothing). |
| `title`      | `string`            | Heading, when the one from `outcome.sent` doesn't suit the job.             |
| `sentLabel`  | `string`            | Chip text, when `sentStateLabel` doesn't suit the job.                      |
| `retryLabel` | `string \| null`    | From `retryLabelFor`; no button when null.                                  |
| `onRetry`    | `() => void`        | Retry handler; paired with `retryLabel`.                                    |
| `wayOut`     | `ReactNode`         | Extra actions (pending-units clear, Change the ticks, …).                   |
| `testId`     | `string`            | Root test id (default `error-panel`); debug block uses `${testId}-debug`.   |

## Usage

```tsx
<ErrorPanel
  outcome={errorOutcome}
  retryLabel={retryLabel}
  onRetry={onRetry}
  testId="write-stepper-error"
/>
```

## Behaviour

- Title comes from `outcome.sent`; chip text from `sentStateLabel`. `title` and `sentLabel` replace them for a job that isn't a Write; the Restore dialog passes `sentStateLabel(sent, 'restore')`.
- `outcome.fromEarlierTry` (this try sent nothing, an earlier one stopped part way) has its own title, "The radio may be only partly written". The write and restore flows get it from `useEarlierTry` and `classifyWriteError`.
- Copy debug text puts `message` and `debugText` on the clipboard. The Debug details block is open by default, so selecting and copying the panel text includes the trace. Long lines in it wrap anywhere, so a stack URL can't widen the panel on a phone.
- Does not decide retry wording itself.

## Related

- [Radio read & write](../../../../docs/features/radio-read-write/README.md)
- `src/app/services/egress/writeErrorOutcome.ts`
