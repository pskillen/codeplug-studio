/**
 * Step 3: review (#1393). Shown only when a provider gives a reason to stop (#1638). Sections come
 * from `reviewSectionsFor`; the primary button's label comes from the ticked parts. Cancel writes
 * nothing.
 */

import { Fragment } from 'react';
import { Alert, Text } from '@mantine/core';
import { Button } from '../../../v2/index.ts';
import classes from '../RadioWriteStepper.module.css';
import type { WriteFlowActions, WriteFlowView, WriteStepperConfig } from '../types.ts';
import { writeButtonLabel } from '../writeParts.ts';

interface StepProps {
  config: WriteStepperConfig;
  view: WriteFlowView;
  actions: WriteFlowActions;
}

export function ReviewBody({ config, view }: StepProps) {
  const review = view.review;
  if (!review) return null;
  return (
    <div className={classes.stack}>
      <Alert color="yellow" title="Stopped before writing" data-testid="review-not-written-alert">
        Read &amp; write read the radio and stopped here because something needs your attention.
        Nothing has been written to the radio. Press{' '}
        {writeButtonLabel(review.effectiveParts ?? view.parts)} to write, or Cancel to leave the
        radio as it is.
      </Alert>
      {review.sections.map((section, i) => (
        <Fragment key={i}>{section}</Fragment>
      ))}
      <Text size="xs" c="dimmed">
        {config.options.restartAfterEndSeconds > 0
          ? `Nothing has been written yet. Cancel writes nothing, but the radio restarts (about ${config.options.restartAfterEndSeconds} s).`
          : 'Nothing has been written yet. Cancel leaves the radio as it is.'}
      </Text>
    </div>
  );
}

export function ReviewFooter({ view, actions }: StepProps) {
  return (
    <>
      <Button variant="secondary" size="sm" onClick={actions.onCancelReview}>
        Cancel
      </Button>
      <Button
        variant="primary"
        size="sm"
        disabled={view.review?.writeDisabled === true}
        onClick={actions.onWrite}
      >
        {writeButtonLabel(view.review?.effectiveParts ?? view.parts)}
      </Button>
    </>
  );
}
