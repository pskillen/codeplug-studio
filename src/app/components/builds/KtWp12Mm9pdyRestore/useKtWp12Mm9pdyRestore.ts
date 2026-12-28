/**
 * The two jobs a saved backup does for a KT-WP12 MM9PDY: go back on the radio, and have the radio allow transmitting.
 * Restore: connect and read, review, run, done. Allow transmitting has no review: it replaces nothing.
 */
import { useEffect, useRef, useState } from 'react';
import type { EgressPath } from '@core/models/egressPath.ts';
import { memoryMapFromBytes } from '@integrations/radio-io/kit/memoryMap.ts';
import { planForOperation } from '@integrations/radio-io/plannedStages.ts';
import {
  calibrationCheck,
  type CalibrationCheck,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/calibrationCheck.ts';
import type { MemoryState } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/commands.ts';
import { KtWp12Mm9pdyProtocol } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/protocol.ts';
import {
  ASK_STAGE,
  COMPARE_CALIBRATION_STAGE,
  restoredMemoryText,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/restore.ts';
import type { SafetyBackup } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/safetyBackup.ts';
import type { SavedBackup } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/savedBackup.ts';
import type {
  MemoryMap,
  PlannedStage,
  ProgressUpdate,
  RadioDescriptor,
  RadioSession,
} from '@integrations/radio-io/types.ts';
import { createProgressCoalescer } from '../../../lib/progressCoalescer.ts';
import {
  classifyWriteError,
  reportWriteError,
  retryLabelFor,
  type WriteErrorOutcome,
} from '../../../services/egress/writeErrorOutcome.ts';
import { useEarlierTry } from '../../egress/useEarlierTry.ts';
import { closeRadioSession, openRadioSessionForEgress } from '../../../services/radioIoSession.ts';
import {
  newTrack,
  stageRows,
  trackWithEvent,
  trackWithPlan,
} from '../RadioWriteStepper/stageRows.ts';
import type { WriteStageRow } from '../RadioWriteStepper/types.ts';
import { KtWp12Mm9pdyBackupGate } from './ktWp12Mm9pdyBackupGate.ts';

export type BackupJob = 'restore' | 'allow';
export type BackupJobStep = 'connect' | 'review' | 'running' | 'done';

/** The backup of what the radio holds now, before a restore replaces it. */
export class KtWp12Mm9pdyRestoreGate extends KtWp12Mm9pdyBackupGate {
  readonly memory: MemoryState | undefined;

  constructor(
    session: RadioSession,
    radio: KtWp12Mm9pdyProtocol,
    private readonly now: SafetyBackup,
  ) {
    super(session, radio);
    this.memory = radio.identity?.memory;
  }

  protected backup(): SafetyBackup {
    return this.now;
  }

  protected image(): MemoryMap {
    return memoryMapFromBytes(this.now.image);
  }

  get confirmed(): boolean {
    return this.now.confirmed;
  }
}

export interface BackupJobResult {
  check: CalibrationCheck;
  /** Restore: what the restored memory means under this firmware. */
  memoryText?: string;
  /** Allow transmitting: it was allowed before, so the radio wasn't asked. */
  already?: boolean;
}

export interface BackupJobView {
  open: boolean;
  job: BackupJob;
  step: BackupJobStep;
  busy: boolean;
  file: SavedBackup | null;
  gate: KtWp12Mm9pdyRestoreGate | null;
  /** The radio shows its question and waits for its user. */
  asking: boolean;
  progress: ProgressUpdate | null;
  rows: WriteStageRow[];
  startedAt: number | null;
  error: WriteErrorOutcome | null;
  retryLabel: string | null;
  /** An earlier restore stopped part way and none has finished since. */
  earlierTryStopped: boolean;
  result: BackupJobResult | null;
}

export interface BackupJobActions {
  start(job: BackupJob, file: SavedBackup): void;
  /** Stop what is running. What that leaves behind is said in {@link BackupJobView.error}. */
  cancel(): void;
  confirmRestore(): void;
  retry(): void;
  close(): void;
}

/** This restore always sends the whole codeplug memory. */
const RESTORE_PART = 'codeplug';

const ALLOW_PLAN: PlannedStage[] = [
  { label: COMPARE_CALIBRATION_STAGE, weight: 3 },
  { label: ASK_STAGE, weight: 1 },
];

const START = {
  open: false,
  job: 'restore' as BackupJob,
  step: 'connect' as BackupJobStep,
  busy: false,
  file: null as SavedBackup | null,
  gate: null as KtWp12Mm9pdyRestoreGate | null,
  startedAt: null as number | null,
  error: null as WriteErrorOutcome | null,
  retryLabel: null as string | null,
  result: null as BackupJobResult | null,
};

export function useKtWp12Mm9pdyRestore({
  egress,
  descriptor,
  onCheck,
}: {
  egress: EgressPath;
  descriptor: RadioDescriptor | undefined;
  /** How the calibration check stands, as this radio just said, or `null` when a job left that open. */
  onCheck: (check: CalibrationCheck | null) => void;
}): { view: BackupJobView; actions: BackupJobActions } {
  const [state, setState] = useState(START);
  const [progress, setProgress] = useState<ProgressUpdate | null>(null);
  const [track, setTrack] = useState(newTrack);
  const sessionRef = useRef<RadioSession | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sentRef = useRef(false);
  const earlierTry = useEarlierTry(egress.profileId);
  const stageRef = useRef<string | undefined>(undefined);
  const coalescerRef = useRef<ReturnType<typeof createProgressCoalescer> | null>(null);

  const patch = (next: Partial<typeof START>) => setState((s) => ({ ...s, ...next }));

  async function release(): Promise<void> {
    const session = sessionRef.current;
    sessionRef.current = null;
    if (session) await closeRadioSession(session).catch(() => undefined);
  }

  useEffect(
    () => () => {
      abortRef.current?.abort();
      coalescerRef.current?.cancel();
      const session = sessionRef.current;
      sessionRef.current = null;
      if (session) void closeRadioSession(session).catch(() => undefined);
    },
    [],
  );

  function onProgress(p: ProgressUpdate): void {
    coalescerRef.current ??= createProgressCoalescer(setProgress);
    coalescerRef.current.push(p);
    if (p.dataSent) sentRef.current = true;
    if (p.stage) {
      stageRef.current = p.stage;
      setTrack((t) => trackWithEvent(t, p));
    }
  }

  async function fail(
    err: unknown,
    signal: AbortSignal,
    connected: boolean,
    failedJob: BackupJob,
  ): Promise<void> {
    await release();
    coalescerRef.current?.flush();
    const outcome = classifyWriteError(err, {
      phase: connected ? 'restore' : 'connect',
      transmitStarted: sentRef.current,
      ...(failedJob === 'restore'
        ? { job: 'restore' as const, earlierTryStopped: earlierTry.isStopped() }
        : {}),
      userCancelled: signal.aborted,
      radioLabel: descriptor?.label ?? 'radio',
      profileId: egress.profileId,
      stage: stageRef.current,
      build: { version: __BUILD_VERSION__, env: __BUILD_ENV__ },
    });
    if (failedJob === 'restore') earlierTry.failed(outcome, [RESTORE_PART]);
    if (
      outcome.kind === 'cancelled' &&
      !outcome.fromEarlierTry &&
      !(err as { cancelMessage?: string }).cancelMessage
    ) {
      outcome.message =
        !connected && !signal.aborted
          ? 'No port chosen, so nothing happened.'
          : 'Cancelled. Nothing was sent to change the radio.';
    }
    reportWriteError(outcome);
    if (outcome.sent !== 'nothing-sent' && outcome.sent !== 'nothing-saved') onCheck(null);
    patch({ busy: false, error: outcome, retryLabel: retryLabelFor(outcome, 'restore') });
  }

  async function run(job: BackupJob, file: SavedBackup): Promise<void> {
    abortRef.current?.abort();
    const abort = (abortRef.current = new AbortController());
    const { signal } = abort;
    sentRef.current = false;
    stageRef.current = undefined;
    coalescerRef.current?.cancel();
    coalescerRef.current = null;
    setProgress(null);
    setTrack(
      trackWithPlan(
        newTrack(),
        job === 'allow'
          ? ALLOW_PLAN
          : descriptor
            ? planForOperation(descriptor, 'restore', {})
            : undefined,
      ),
    );
    setState({ ...START, open: true, busy: true, job, file, startedAt: Date.now() });
    let connected = false;
    try {
      const { session } = await openRadioSessionForEgress(egress, {
        forcePortSelection: true,
        purpose: 'read',
        signal,
      });
      sessionRef.current = session;
      connected = true;
      signal.throwIfAborted();
      const { radio } = session;
      if (!(radio instanceof KtWp12Mm9pdyProtocol)) throw new Error('This isn’t a KT-WP12 MM9PDY.');
      if (job === 'restore') {
        const now = await radio.prepareRestore(file, { onProgress, signal });
        patch({
          step: 'review',
          busy: false,
          gate: new KtWp12Mm9pdyRestoreGate(session, radio, now),
        });
        return;
      }
      patch({ step: 'running' });
      const { hello, already } = await radio.allowTransmitting(file, { onProgress, signal });
      await release();
      const check = calibrationCheck(hello);
      onCheck(check);
      patch({ step: 'done', busy: false, result: { check, already } });
    } catch (err) {
      if (abortRef.current === abort) await fail(err, signal, connected, job);
    }
  }

  async function runRestore(): Promise<void> {
    const radio = sessionRef.current?.radio;
    const abort = abortRef.current;
    const prepared = state.file;
    if (!abort || !prepared || !(radio instanceof KtWp12Mm9pdyProtocol)) return;
    const { signal } = abort;
    patch({ step: 'running', busy: true, startedAt: Date.now() });
    try {
      const hello = await radio.restore({ onProgress, signal });
      earlierTry.finished([RESTORE_PART]);
      await release();
      const check = calibrationCheck(hello);
      onCheck(check);
      patch({
        step: 'done',
        busy: false,
        result: { check, memoryText: restoredMemoryText(prepared, hello) },
      });
    } catch (err) {
      if (abortRef.current === abort) await fail(err, signal, true, 'restore');
    }
  }

  const { job, step, busy, file, error } = state;
  return {
    view: {
      ...state,
      earlierTryStopped: earlierTry.stopped,
      asking: busy && step === 'running' && progress?.stage === ASK_STAGE && progress.cur === 0,
      progress,
      rows: stageRows(track, { finished: step === 'done', startActive: busy }),
    },
    actions: {
      start: (nextJob, nextFile) => void run(nextJob, nextFile),
      cancel: () => abortRef.current?.abort(),
      confirmRestore: () => {
        if (step === 'review' && !busy && !error && state.gate?.confirmed) void runRestore();
      },
      retry: () => {
        if (file && !busy) void run(job, file);
      },
      close: () => {
        if (busy) return;
        void release();
        setState(START);
      },
    },
  };
}
