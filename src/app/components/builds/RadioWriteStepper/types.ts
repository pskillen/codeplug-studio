import type { ChannelBehaviourSummary } from '@core/import-export/channelBehaviourDefaults/buildDefaultNotes.ts';
/**
 * Shared shapes for the Write stepper (#1393): the step machine and the view-model that
 * `useRadioWriteFlow` produces and `RadioWriteStepper` renders.
 */

import type { ReactNode } from 'react';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import type { DigitalContactsWriteSource } from '@core/domain/digitalIdDirectoryProjection.ts';
import type {
  ProgressUpdate,
  RadioPreflightIdentity,
  RadioPreflightRow,
  RadioWriteRefusal,
} from '@integrations/radio-io/types.ts';
import type { WriteVerifyResult } from '@integrations/radio-io/writeVerify.ts';
import type { SatelliteKepsWriteResult } from '../../../services/satelliteKepsWriteAdapters.ts';
import type { WriteErrorOutcome } from '../../../services/egress/writeErrorOutcome.ts';
import type { WriteShellOptions } from '../../../services/egress/writeShellOptions.ts';
import type { RadioLinkChoiceState } from '../../radio-io/useRadioLinkChoice.ts';
import type { ContactListOutcome } from '@core/domain/contactListOutcome.ts';
import type { CodeplugContacts, ContactsSent } from './contactsText.ts';
import type { WriteParts } from './writeParts.ts';

export type WriteStep =
  'whatToWrite' | 'connect' | 'connectRead' | 'review' | 'writing' | 'restartCheck' | 'done';

export const WRITE_STEPS: readonly WriteStep[] = [
  'whatToWrite',
  'connect',
  'connectRead',
  'review',
  'writing',
  'restartCheck',
  'done',
];

export const WRITE_STEP_LABEL: Record<WriteStep, string> = {
  whatToWrite: 'What to write',
  connect: 'Connect',
  connectRead: 'Read',
  review: 'Review',
  writing: 'Writing',
  restartCheck: 'Restart & check',
  done: 'Done',
};

export type ReviewDecision = 'undecided' | 'paused' | 'skipped';

/** What Studio knows about the connected radio. Serial is shown in full. */
export interface RadioIdentityView {
  model: string;
  serial?: string;
  name?: string;
  firmware?: string;
  /** Caveats about the firmware line, one sentence each. Facts, not pause reasons. */
  firmwareNotes?: readonly string[];
}

export type CheckStatus = 'none' | 'available' | 'running' | 'passed' | 'failed' | 'skipped';

/** Static facts about the radio and build that the part list needs. */
export interface WriteStepperConfig {
  radioLabel: string;
  buildId: string;
  /** The chosen link (cable or Bluetooth) works on this device. */
  linkOk: boolean;
  /** The Cable / Bluetooth choice for this radio. Absent: cable only. */
  linkChoice?: RadioLinkChoiceState;
  writeHidden: boolean;
  options: WriteShellOptions;
  /** Part summaries. */
  codeplugSummary?: string;
  kepsSummary?: string;
  kepsFixes?: ReactNode;
  kepsLastUpdatedIso?: string | null;
  channelLocationNote?: string | null;
  /** Whether the codeplug has talk groups or contacts for the radio. Absent until Studio knows. */
  codeplugContacts?: CodeplugContacts;
  /** MM9PDY step-key switch (DM-32 only; the AT-D890 has the Review nudge instead). */
  stepKeys?: {
    checked: boolean;
    description: string;
    onChange: (checked: boolean) => void;
  };
  /** AT-D890 Radio settings part and Done-screen choice. Absent on every other radio. */
  radioSettings?: {
    /** Fields set this session. */
    count: number;
    /** The first few changes in words. */
    words: string[];
    /** "Don't ask again for other radios until I reload" (the Done screen's tick). */
    applyToEveryRadio: boolean;
    onApplyToEveryRadioChange: (checked: boolean) => void;
  };
}

export interface WriteStageRow {
  id: string;
  label: string;
  status: 'pending' | 'active' | 'success' | 'error';
  weight?: number;
  optional?: boolean;
  /** One event per stage (D890 download): no in-stage fraction until the stage completes. */
  coarse?: boolean;
  /** Held in-stage fraction from the stage cursor (0..1). */
  fraction?: number;
}

export interface WriteSummary {
  channelSettings?: ChannelBehaviourSummary;
  codeplugWritten: boolean;
  contactsWritten: boolean;
  /** What the Digital contacts part sent. */
  contactsSent?: ContactsSent;
  /** What the Write did to the radio's own contact list. */
  contactList?: ContactListOutcome | null;
  /** Radio settings applied to this radio: how many fields changed; null when none were applied. */
  settingsChanged: number | null;
  /** Radio settings was ticked. */
  settingsTicked: boolean;
  channelCount: number;
  kepsResult: SatelliteKepsWriteResult | null;
  /** Unit noun for keps capacity on this write (`satellite` vs `transmitter`). */
  kepsUnitNoun: string | null;
  /** Keps were ticked (so "not written" is worth saying when `kepsResult` is null). */
  kepsTicked: boolean;
  /** Why the keps part failed or stopped after the codeplug went onto the radio (D890). */
  kepsError: string | null;
  /** The keps part stopped after the radio was told to save them: it may hold the new set. `kepsError` says why. */
  kepsUnconfirmed?: boolean;
  warnings: ExportWarning[];
  checkStatus: CheckStatus;
  checkResult: WriteVerifyResult | null;
  identity: RadioIdentityView | null;
  /** Per-stage write timings as one line of text to paste into a report; null when the radio has none. */
  writeTimings: string | null;
  /** What the radio's Review gate says about it after the write. */
  radioNote?: string | null;
}

export interface WriteReviewView {
  channelCount: number;
  kepsCount: number | null;
  estimateSeconds: number | null;
  /** Studio reads the rest while writing (radios whose read happens inside upload). */
  identityOnly: boolean;
  /** Per-radio sections from `reviewSectionsFor` (the D890's included). */
  sections: ReactNode[];
  /** A Review that would write nothing (Radio settings alone with Keep): Write is disabled. */
  writeDisabled?: boolean;
  /** What is lost or left out, shown in the notice at the top. */
  warnings?: string[];
  /** Why this Write has nothing to send, whatever the user does here: Write is disabled for good. */
  nothingToWrite?: 'already-there' | 'list-full' | 'left-out';
  /**
   * The parts the Write will actually send, when that differs from the ticked ones (the D890 with
   * Keep chosen sends no settings). The primary button's label follows it.
   */
  effectiveParts?: WriteParts;
}

/** Everything the stepper renders. `useRadioWriteFlow` is the one producer. */
export interface WriteFlowView {
  kepsSummary?: string;
  kepsPending?: boolean;
  kepsBuildOmissions?: string[];
  open: boolean;
  step: WriteStep;
  parts: WriteParts;
  contactSource: Exclude<DigitalContactsWriteSource, 'none'>;
  /** Present only when the selected contacts source requires the ID directory. */
  contactDirectoryStatus?: 'checking' | 'empty' | 'error' | 'ready';
  /** A read or transfer is in flight (abort is possible, leaving is blocked). */
  busy: boolean;
  errorOutcome: WriteErrorOutcome | null;
  retryLabel: string | null;
  /** An earlier write stopped part way and none has finished since: Review doesn't say nothing was written. */
  earlierTryStopped?: boolean;
  /** The chosen link has never written this target: warning and box on step 1, nothing connects until ticked. */
  untriedWrite?: { warning: string; label: string; checked: boolean };
  /** The box offered with the link's confirmable refusal; unset for every other error. */
  writeConfirm?: { label: string; note: string; checked: boolean };
  /** Quiet return line (picker dismissed, read cancelled) on step 1. */
  notice: string | null;
  /** AT-D890: a pending-units record sits behind the error; offers "I have rewritten this radio". */
  pendingWarning: { recordedAt: string; interrupted: boolean } | null;
  /** "Reconnecting: the radio may have left programming mode". */
  reconnecting: boolean;
  progress: ProgressUpdate | null;
  readStartedAt: number | null;
  writeStartedAt: number | null;
  checkStartedAt: number | null;
  /** Rows for the Read step (empty when the radio declares no read plan). */
  readRows: WriteStageRow[];
  /** Rows for the Writing step. */
  writeRows: WriteStageRow[];
  identity: RadioIdentityView | null;
  review: WriteReviewView | null;
  /** Set at each run: whether Review paused, was skipped, or not decided yet. */
  reviewDecision: ReviewDecision;
  /** Restart & check. */
  restartSecondsLeft: number;
  checkStatus: CheckStatus;
  kepsAfterRestart: 'none' | 'pending' | 'running' | 'done';
  /** Keps failed or were aborted after the codeplug was written in the same session. */
  kepsFailure: string | null;
  summary: WriteSummary | null;
  buildChecks: {
    channelSettings?: ChannelBehaviourSummary;
    status: 'idle' | 'checking' | 'ready' | 'error';
    warnings: ExportWarning[];
    refusals: readonly RadioWriteRefusal[];
    /** Every refusal is about satellites, so advice about channels doesn't apply. */
    onlyKepsRefusals?: boolean;
    message?: string;
    progress?: string;
  };
  preflight: {
    status: 'checking' | 'passed' | 'refused';
    identity?: RadioPreflightIdentity;
    rows: readonly RadioPreflightRow[];
  };
  channelLabel?: (entityId: string) => string | undefined;
  /** Danger zone unlock when pre-flight refused foreign storage. */
  storageUnlockHref?: string;
}

export interface WriteFlowActions {
  onClose: () => void;
  onPartsChange: (parts: WriteParts) => void;
  onContactSourceChange: (source: Exclude<DigitalContactsWriteSource, 'none'>) => void;
  onConnectAndRead: () => void;
  /** Abort the current read or transfer. */
  onAbort: () => void;
  onWrite: () => void;
  /** Review → Cancel: nothing is written. */
  onCancelReview: () => void;
  onRetry: () => void;
  /** Tick or untick {@link WriteFlowView.untriedWrite}. */
  onUntriedWriteChange?: (checked: boolean) => void;
  /** Tick or untick {@link WriteFlowView.writeConfirm}; the next retry writes to the same radio with it. */
  onWriteConfirmChange?: (checked: boolean) => void;
  onChangeTicks: () => void;
  /** The operator confirmed the radio was rewritten (CPS or Studio): clear the pending-units warning. */
  onClearPendingWarning: () => void;
  onCheckWrite: () => void;
  onSkipCheck: () => void;
  onWriteKepsAfterRestart: () => void;
  onWriteAnother: () => void;
  onViewCheckReport: () => void;
  /** AT-D890 Radio settings part: Edit on the part row (the ticks are kept). */
  onEditSettings: () => void;
}
