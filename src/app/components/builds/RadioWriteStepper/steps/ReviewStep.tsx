/**
 * Step 3: review (#1393). Shown only when a provider gives a reason to stop (#1638). Sections come
 * from `reviewSectionsFor`; the primary button's label comes from the ticked parts. Cancel writes
 * nothing.
 */

import { Fragment } from 'react';
import { Alert, Text } from '@mantine/core';
import {
  nothingSentYetText,
  reviewCancelText,
} from '../../../../services/egress/writeErrorOutcome.ts';
import { Button } from '../../../v2/index.ts';
import classes from '../RadioWriteStepper.module.css';
import type { WriteFlowActions, WriteFlowView, WriteStepperConfig } from '../types.ts';
import { writeButtonLabel } from '../writeParts.ts';

interface StepProps {
  config: WriteStepperConfig;
  view: WriteFlowView;
  actions: WriteFlowActions;
}

const NOTHING_TO_WRITE = {
  'already-there': 'The radio already has everything this Write would send. Press Cancel to close.',
  'list-full':
    "There is nothing this Write can send: the radio's contact list is full. Press Cancel to close.",
  'left-out': 'There is nothing this Write can send. Press Cancel to close.',
};

export function ReviewBody({ config, view }: StepProps) {
  const review = view.review;
  if (!review) return null;
  return (
    <div className={classes.stack}>
      <Alert color="yellow" title="Stopped before writing" data-testid="review-not-written-alert">
        {view.parts.keps
          ? 'Check the selected spacecraft and radio before writing. '
          : 'Read & write read the radio and stopped here because something needs your attention. '}
        {view.earlierTryStopped
          ? nothingSentYetText('write')
          : 'Nothing has been written to the radio.'}{' '}
        {review.nothingToWrite
          ? NOTHING_TO_WRITE[review.nothingToWrite]
          : `Press ${writeButtonLabel(review.effectiveParts ?? view.parts)} to write, or Cancel to leave the radio as it is.`}
        {review.warnings?.map((text) => (
          <Text key={text} size="sm" fw={600} mt="xs" data-testid="review-contacts-warning">
            {text}
          </Text>
        ))}
      </Alert>
      {review.sections.map((section, i) => (
        <Fragment key={i}>{section}</Fragment>
      ))}
      <Text size="xs" c="dimmed">
        {reviewCancelText(
          view.earlierTryStopped ? 'write' : null,
          config.options.restartAfterEndSeconds,
        )}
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
