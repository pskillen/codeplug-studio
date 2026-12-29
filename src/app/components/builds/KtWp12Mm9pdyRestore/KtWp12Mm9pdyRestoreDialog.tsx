/** Restore, and Allow transmitting, for a KT-WP12 MM9PDY: from connecting to what the radio says at the end. */
import { useSyncExternalStore, type ReactNode } from 'react';
import { Alert, Stack, Text } from '@mantine/core';
import type { MemoryState } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/commands.ts';
import type { RadioSentState } from '@integrations/radio-io/kit/errors.ts';
import { onlyReceivesText } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/restore.ts';
import type { SavedBackup } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/savedBackup.ts';
import { EgressShell, ErrorPanel, StageProgress, type EgressStep } from '../../egress/index.ts';
import { reviewCancelText } from '../../../services/egress/writeErrorOutcome.ts';
import { Button } from '../../v2/index.ts';
import CalibrationCheckNote from './CalibrationCheckNote.tsx';
import SafetyBackupSteps from './SafetyBackupSteps.tsx';
import type {
  BackupJob,
  BackupJobActions,
  BackupJobStep,
  BackupJobView,
  KtWp12Mm9pdyRestoreGate,
} from './useKtWp12Mm9pdyRestore.ts';

const TITLE: Record<BackupJob, string> = {
  restore: 'Restore a backup',
  allow: 'Allow transmitting',
};
const STEPS: Record<BackupJob, readonly (readonly [BackupJobStep, string])[]> = {
  restore: [
    ['connect', 'Read the radio'],
    ['review', 'Review'],
    ['running', 'Restore'],
    ['done', 'Done'],
  ],
  allow: [
    ['connect', 'Connect'],
    ['running', 'Agree at the radio'],
    ['done', 'Done'],
  ],
};
const QUESTION: Record<BackupJob, string> = {
  restore: 'Restore a backup?',
  allow: 'Allow transmit?',
};

const ERROR_TITLE: Record<BackupJob, Record<RadioSentState, string>> = {
  restore: {
    'nothing-sent': 'Nothing was restored',
    'nothing-saved': 'Nothing was restored',
    'may-hold-part': 'The restore isn’t finished',
    'write-complete': 'The restore isn’t confirmed',
  },
  allow: {
    'nothing-sent': 'Transmitting hasn’t been allowed',
    'nothing-saved': 'Transmitting hasn’t been allowed',
    'may-hold-part': 'Studio can’t tell whether transmitting is allowed',
    'write-complete': 'Studio can’t tell whether transmitting is allowed',
  },
};
const ERROR_CHIP: Record<BackupJob, Record<RadioSentState, string>> = {
  restore: {
    'nothing-sent': 'Nothing sent',
    'nothing-saved': 'Memory unchanged',
    'may-hold-part': 'May hold part of the backup',
    'write-complete': 'Backup sent, not confirmed',
  },
  allow: {
    'nothing-sent': 'Nothing sent',
    'nothing-saved': 'Nothing changed',
    'may-hold-part': 'Not known',
    'write-complete': 'Not known',
  },
};

const HOLDS: Partial<Record<MemoryState, string>> = {
  good: 'a complete MM9PDY codeplug',
  'half-loaded': 'a load that was never finished',
  blank: 'a blank codeplug memory',
  'other-version': 'a codeplug of another version of the MM9PDY memory format',
};
const HOLDS_OTHER =
  'something that isn’t an MM9PDY codeplug: the stock firmware’s codeplug, a restore that was cut off, or something else';

const fileText = (file: SavedBackup): string =>
  `${file.fileName}, made ${new Date(file.capturedAt).toLocaleString()}`;

function Review({
  gate,
  file,
  earlierTryStopped,
}: {
  gate: KtWp12Mm9pdyRestoreGate;
  file: SavedBackup;
  earlierTryStopped: boolean;
}) {
  const onlyReceives = onlyReceivesText(file.memory);
  return (
    <Stack gap="sm">
      <Text size="sm">The backup is from this radio: {fileText(file)}.</Text>
      {file.fromStockType ? (
        <Alert color="orange" title="This backup was made with the stock KT-WP12 type">
          That type reads the radio only once. If it misread a channel or a setting, nobody can
          tell, and the mistake goes onto the radio.
        </Alert>
      ) : null}
      {onlyReceives ? (
        <Alert color="orange" title="The radio will only receive until you write a codeplug to it">
          {onlyReceives}
        </Alert>
      ) : null}
      <Alert color="red" title="This restore replaces what is in the radio">
        The radio now holds {(gate.memory && HOLDS[gate.memory]) ?? HOLDS_OTHER}. All of it is
        replaced: channels, zones, FM presets, DTMF memories, settings and transmit ranges. The
        calibration and the radio’s identity stay as they are: Studio never writes them.
      </Alert>
      <Text size="sm">
        Save what it holds now first. Keep the backup you are restoring as well, also after this.
      </Text>
      <SafetyBackupSteps
        gate={gate}
        required
        replaceLabel={`Replace what is in this radio with ${file.fileName}.`}
      />
      <Text size="sm">
        The radio asks “{QUESTION.restore}” before anything changes. Then leave the cable in and the
        radio on until Studio says it is done. If a restore is cut off, the radio holds part of each
        until you restore the same backup again.
      </Text>
      <Text size="xs" c="dimmed">
        {earlierTryStopped
          ? reviewCancelText('restore', 0)
          : 'Nothing has been sent yet. Cancel leaves the radio as it is.'}
      </Text>
    </Stack>
  );
}

function RestoreButton({
  gate,
  onRestore,
}: {
  gate: KtWp12Mm9pdyRestoreGate;
  onRestore: () => void;
}) {
  useSyncExternalStore(gate.subscribe, gate.getState, gate.getState);
  return (
    <Button size="sm" variant="destructive" disabled={!gate.confirmed} onClick={onRestore}>
      Restore to this radio
    </Button>
  );
}

function Done({ view }: { view: BackupJobView }) {
  const { result, job } = view;
  if (!result) return null;
  const { check, memoryText, already } = result;
  if (job === 'restore') {
    return (
      <Stack gap="sm">
        <Alert color="green" title="The backup is back on the radio">
          Studio read the radio again and it matches the backup.
        </Alert>
        <Text size="sm">{memoryText}</Text>
        <CalibrationCheckNote check={check} />
      </Stack>
    );
  }
  return (
    <Stack gap="sm">
      <Text size="sm">
        {already
          ? 'The radio’s check was good already, so it wasn’t asked again.'
          : check.state === 'good'
            ? 'It was agreed at the radio, and the radio says its check is good.'
            : 'It was agreed at the radio, but the radio doesn’t say its check is good.'}
      </Text>
      <CalibrationCheckNote check={check} />
      {check.state === 'good' ? (
        <Text size="sm">If a VFO says “Set frequency”, type a frequency or pick a channel.</Text>
      ) : null}
    </Stack>
  );
}

export default function KtWp12Mm9pdyRestoreDialog({
  view,
  actions,
}: {
  view: BackupJobView;
  actions: BackupJobActions;
}) {
  const { job, step, busy, error, gate, file } = view;
  const at = STEPS[job].findIndex(([id]) => id === step);
  const steps: EgressStep[] = STEPS[job].map(([id, label], i) => ({
    id,
    label,
    status: i < at ? 'done' : i > at ? 'pending' : error ? 'error' : 'current',
  }));
  const cancelled = error?.kind === 'cancelled';
  const reviewing = step === 'review' && gate !== null && file !== null && !error;

  let body: ReactNode;
  if (step === 'done') body = <Done view={view} />;
  else if (reviewing)
    body = <Review gate={gate} file={file} earlierTryStopped={view.earlierTryStopped} />;
  else {
    body = (
      <Stack gap="sm">
        {view.asking ? (
          <Alert color="blue" title={`The radio asks “${QUESTION[job]}”`} role="status">
            Answer on the radio. It asks for about half a minute. If nobody answers, nothing has
            changed and you can start again.
          </Alert>
        ) : null}
        <StageProgress
          testId="kt-wp12-mm9pdy-job-progress"
          groups={[{ id: job, rows: view.rows }]}
          progress={view.progress}
          startedAt={view.startedAt}
          running={busy}
        />
      </Stack>
    );
  }

  return (
    <EgressShell
      open={view.open}
      title={TITLE[job]}
      onClose={actions.close}
      dismissible={!busy}
      steps={steps}
      busy={busy}
      error={
        error ? (
          <ErrorPanel
            testId="kt-wp12-mm9pdy-job-error"
            outcome={error}
            title={ERROR_TITLE[job][error.sent]}
            sentLabel={ERROR_CHIP[job][error.sent]}
            retryLabel={view.retryLabel}
            onRetry={actions.retry}
          />
        ) : null
      }
      notice={cancelled ? <Text size="sm">{error.message}</Text> : null}
      footer={
        <>
          {busy ? (
            <Button size="sm" variant="secondary" onClick={actions.cancel}>
              Cancel
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={actions.close}>
              {reviewing ? 'Cancel' : 'Close'}
            </Button>
          )}
          {reviewing ? <RestoreButton gate={gate} onRestore={actions.confirmRestore} /> : null}
          {cancelled ? (
            <Button size="sm" onClick={actions.retry}>
              Start again
            </Button>
          ) : null}
        </>
      }
    >
      {body}
    </EgressShell>
  );
}
