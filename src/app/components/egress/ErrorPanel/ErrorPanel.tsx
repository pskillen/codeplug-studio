import { useState, type ReactNode } from 'react';
import { Alert, Text } from '@mantine/core';
import type { WriteErrorOutcome } from '../../../services/egress/writeErrorOutcome.ts';
import { sentStateLabel } from '../../../services/egress/writeErrorOutcome.ts';
import { Button } from '../../v2/index.ts';
import classes from './ErrorPanel.module.css';

export interface ErrorPanelProps {
  outcome: WriteErrorOutcome;
  retryLabel: string | null;
  onRetry?: () => void;
  wayOut?: ReactNode;
  testId?: string;
  /** Overrides the default sent-state title (e.g. file export failures). */
  title?: string;
  /** Overrides the chip under the title, for a job that isn't a write. */
  sentLabel?: string;
}

function titleForSent({ sent, fromEarlierTry }: WriteErrorOutcome): string {
  if (fromEarlierTry) return 'The radio may be only partly written';
  if (sent === 'may-hold-part') return 'The write stopped part way';
  if (sent === 'write-complete') return 'The write finished, but the check did not';
  if (sent === 'nothing-saved') return 'The write stopped; nothing was saved';
  return 'Nothing was written';
}

export default function ErrorPanel({
  outcome,
  retryLabel,
  onRetry,
  wayOut,
  testId = 'error-panel',
  title,
  sentLabel,
}: ErrorPanelProps) {
  const [copied, setCopied] = useState(false);
  if (outcome.kind === 'cancelled') return null;
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(`${outcome.message}\n\n${outcome.debugText}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Alert color="red" mb="sm" data-testid={testId}>
      <Text fw={600} mb={4}>
        {title ?? titleForSent(outcome)}
      </Text>
      <span className={classes.chip}>{sentLabel ?? sentStateLabel(outcome.sent)}</span>
      <Text size="sm">{outcome.message}</Text>
      {retryLabel && onRetry ? (
        <div style={{ marginTop: 8 }}>
          <Button variant="primary" size="sm" onClick={onRetry}>
            {retryLabel}
          </Button>
        </div>
      ) : null}
      {wayOut}
      <details open style={{ marginTop: 8 }} data-testid={`${testId}-debug`}>
        <summary>Debug details</summary>
        <pre
          style={{
            whiteSpace: 'pre-wrap',
            // A long stack URL would otherwise widen the whole panel past a phone's edge.
            overflowWrap: 'anywhere',
            fontSize: 12,
            margin: '8px 0',
          }}
        >
          {outcome.debugText}
        </pre>
        <Button variant="secondary" size="sm" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy debug text'}
        </Button>
      </details>
      <Text size="xs" className={classes.consoleHint} mt="xs">
        Also logged to the browser console as `[radio-write]`.
      </Text>
    </Alert>
  );
}
