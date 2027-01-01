/**
 * State machine and service calls behind the Write stepper (#1393):
 * whatToWrite → connectRead → review → writing → restartCheck → done.
 *
 * Each part maps to the services Write already used: the codeplug and contacts go through one
 * `prepareRadioWriteImage` + `uploadPreparedRadioWrite` session (the codeplug's mode and contact
 * source are what the old popup's buttons picked); keps use the keps adapter. The session is held
 * open between the read and the transmit; `beforeTransmit` is the pause.
 */

import { useCallback, useEffectEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  dualBankOptionsFromWriteSource,
  writeSourceIncludesDirectory,
  type DigitalContactsWriteSource,
  type DualBankWriteMode,
} from '@core/domain/digitalIdDirectoryProjection.ts';
import {
  sameContactListOutcome,
  type ContactListOutcome,
} from '@core/domain/contactListOutcome.ts';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import { channelDisplayLabel } from '@core/domain/channelNaming.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import { satelliteChoices } from '@core/services/outputReport.ts';
import type { RadioChannelDto } from '@integrations/radio-io/radioChannelDto.ts';
import {
  classifyWriteError,
  reportWriteError,
  retryLabelFor,
  type WriteErrorContext,
  type WriteErrorOutcome,
  type WriteErrorPhase,
} from '../../../services/egress/writeErrorOutcome.ts';
import { useEarlierTry } from '../../egress/useEarlierTry.ts';
import { reviewNeedsReconnect } from '@integrations/radio-io/programHold.ts';
import type {
  PlannedStage,
  ProgressUpdate,
  RadioDescriptor,
  RadioPlanContext,
  RadioSession,
  RadioWriteRefusal,
} from '@integrations/radio-io/types.ts';
import type {
  WriteVerifyPendingPayload,
  WriteVerifyResult,
} from '@integrations/radio-io/writeVerify.ts';
import { listOfferedDangerZoneTools } from '../../../services/dangerZone/gate.ts';
import { RADIOFOUNDRY_STORAGE_CLAIM_TOOL_ID } from '../../../services/dangerZone/registry.ts';
import { useRestartCountdown } from '../../radio-io/useRestartCountdown.ts';
import { loadLibrarySlice } from '../../../lib/loadLibrarySlice.ts';
import { createProgressCoalescer, type ProgressCoalescer } from '../../../lib/progressCoalescer.ts';
import { persistence } from '../../../state/persistence.ts';
import {
  clearInterruptedWriteWarning,
  interruptedWriteNotice,
  type InterruptedWriteNotice,
} from '../../../services/radioIoInterruptedWrite.ts';
import {
  radioSettingsPartFor,
  radioWriteExtrasFor,
  type RadioReviewGate,
  type RadioSettingsPartDeps,
  type SettingsOnlyReviewContext,
  type SettingsReviewController,
} from '../../../services/egress/radioSettingsParts.ts';
import {
  closeRadioSession,
  grantRadioLink,
  grantRadioSerialPortForEgress,
  openRadioSessionAfterRestart,
  openRadioSessionForEgress,
  prepareRadioWriteImage,
  uploadPreparedRadioWrite,
  verifyRadioWrite,
  RadioWriteBlockedError,
  RadioWriteCancelledError,
  type AtD890PreTransmitContext,
  type AtD890PreTransmitResult,
  type BeforeTransmitContext,
  type GrantedRadioLink,
  type RadioLinkKind,
  type Rt95PreTransmitContext,
  type Rt95PreTransmitResult,
} from '../../../services/radioIoSession.ts';
import {
  clearWriteVerifyPending,
  deserializeWriteVerifyPending,
  loadWriteVerifyPending,
  saveWriteVerifyPending,
  serializeWriteVerifyPending,
} from '../../../services/writeVerifyStorage.ts';
import {
  enrichSatelliteKepsWriteResult,
  getSatelliteKepsWriteCapacity,
  kepsWriteChecks,
  type SatelliteKepsWriteResult,
} from '../../../services/satelliteKepsWriteAdapters.ts';
import './d890/registerAtD890Review.tsx';
import './rt95/registerRt95Review.tsx';
import './ktWp12Mm9pdy/registerKtWp12Mm9pdyReview.tsx';
import { reviewContactWarnings, reviewPauseReasons, reviewSectionsFor } from './reviewSections.tsx';
import {
  contactsReview,
  contactsSent,
  nothingToWrite,
  type ContactsReview,
  type ContactsSent,
} from './contactsText.ts';
import {
  newTrack,
  readPlanFor,
  stageRows,
  trackWithEvent,
  trackWithPlan,
  writePartOfPlan,
  type StageTrack,
} from './stageRows.ts';
import type {
  CheckStatus,
  RadioIdentityView,
  WriteFlowActions,
  WriteFlowView,
  ReviewDecision,
  WriteReviewView,
  WriteStep,
  WriteSummary,
} from './types.ts';
import { estimateWriteSeconds, measuredThroughput } from './writeEstimate.ts';
import { resolveBleUntriedWrite } from '../../../services/radioWriteEnvGate.ts';
import { resolveWriteShellOptions } from '../../../services/egress/writeShellOptions.ts';
import { clampPartsToSupport } from './writeParts.ts';
import {
  DEFAULT_WRITE_PARTS,
  warningsForParts,
  writesToRadioImage,
  type WriteParts,
} from './writeParts.ts';

/** Clock for event handlers (kept out of render by the purity lint). */
function now(): number {
  return Date.now();
}

type ContactSource = Exclude<DigitalContactsWriteSource, 'none'>;
type Phase = 'read' | 'write' | 'keps' | 'check';

/** Thrown out of `beforeTransmit` when the user cancels on Review: nothing is sent. */
export class WriteCancelledError extends Error {
  constructor() {
    super('Write cancelled on Review.');
    this.name = 'WriteCancelledError';
  }
}

/** Thrown out of `beforeTransmit` when Review was open longer than the radio is trusted to hold. */
export class ReconnectRequiredError extends Error {
  constructor() {
    super('The radio may have left programming mode.');
    this.name = 'ReconnectRequiredError';
  }
}

/** Thrown out of `beforeTransmit` for "Review its settings": nothing is sent, the settings page opens. */
export class ReviewSettingsRequestedError extends Error {
  constructor() {
    super('Review the settings of this radio.');
    this.name = 'ReviewSettingsRequestedError';
  }
}

export interface UseRadioWriteFlowArgs {
  build: RadioBuild;
  egress: EgressPath;
  descriptor: RadioDescriptor | undefined;
  activeProjectId: string | null;
  kepsLastUpdatedIso?: string | null;
  kepsRefresh?: number;
  kepsEditing?: boolean;
  onBuildChanged?: (next: RadioBuild) => void;
  /** How the operator reaches the radio: the cable (default) or a Bluetooth link. */
  link?: RadioLinkKind;
  /** AT-D890 only: open the settings page (Edit on the part row, Review its settings). */
  onOpenSettingsPage?: () => void;
}

export interface RadioWriteFlow {
  view: WriteFlowView;
  actions: WriteFlowActions;
  /** Open the dialog at step 1 with the default ticks (or the ticks a part of the Write asks for). */
  open: (initialParts?: Partial<WriteParts>, now?: Date) => void;
  /** The check's result, once a check ran. */
  checkResult: WriteVerifyResult | null;
}

interface WrittenFacts {
  codeplugWritten: boolean;
  contactsWritten: boolean;
  contactsSent: ContactsSent;
  contactList: ContactListOutcome | null;
  /** Radio settings were applied to this radio (the count of fields that changed). */
  settingsChanged: number | null;
  channelCount: number;
  kepsResult: SatelliteKepsWriteResult | null;
  kepsUnitNoun: string | null;
  kepsError: string | null;
  kepsUnconfirmed: boolean;
  warnings: ExportWarning[];
  /** Per-stage write timings from the upload (AT-D890); keps after a restart are not timed. */
  writeTimings: string | null;
}

const EMPTY_FACTS: WrittenFacts = {
  codeplugWritten: false,
  contactsWritten: false,
  contactsSent: null,
  contactList: null,
  settingsChanged: null,
  channelCount: 0,
  kepsResult: null,
  kepsUnitNoun: null,
  kepsError: null,
  kepsUnconfirmed: false,
  warnings: [],
  writeTimings: null,
};

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The ticked parts the main upload sends; keps go out on their own, in the `keps` phase. */
function uploadParts(parts: WriteParts): string[] {
  return Object.entries(parts).flatMap(([part, on]) => (on && part !== 'keps' ? [part] : []));
}

export function useRadioWriteFlow(args: UseRadioWriteFlowArgs): RadioWriteFlow {
  const { build, egress, descriptor, activeProjectId, onOpenSettingsPage } = args;
  const linkRef = useRef<RadioLinkKind>('serial');
  linkRef.current = args.link ?? 'serial';
  const settingsPart = radioSettingsPartFor(egress.profileId);
  const untried =
    args.link === 'ble'
      ? resolveBleUntriedWrite(descriptor?.bleLinks?.[0], egress.profileId)
      : undefined;
  const writeExtras = radioWriteExtrasFor(egress.profileId);
  const shellOptions = useMemo(
    () => resolveWriteShellOptions(egress, descriptor),
    [egress, descriptor],
  );
  const kepsWriteFn = shellOptions.keps?.writeFn;
  const kepsSameSessionAfterUpload = shellOptions.keps?.session === 'same';
  const supportsDualBankWrite = shellOptions.parts.contacts;
  const supportsRadioSettings = shellOptions.parts.settings;
  const supportsDigitalContacts = supportsDualBankWrite;
  const writeVerifyHooks = descriptor?.writeVerify;
  const restartWaitSeconds = shellOptions.restartAfterEndSeconds;

  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState<WriteStep>('whatToWrite');
  const [parts, setParts] = useState<WriteParts>({ ...DEFAULT_WRITE_PARTS });
  const [contactSource, setContactSource] = useState<ContactSource>('library');
  const [busy, setBusy] = useState(false);
  const [errorOutcome, setErrorOutcome] = useState<WriteErrorOutcome | null>(null);
  const [retryLabel, setRetryLabel] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingBlock, setPendingBlock] = useState<InterruptedWriteNotice['block'] | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [progress, setProgress] = useState<ProgressUpdate | null>(null);
  // Stage lists (4a's cursor): one track per list, kept in a ref so no event is lost between renders.
  const readTrackRef = useRef<StageTrack>(newTrack());
  const writeTrackRef = useRef<StageTrack>(newTrack());
  const [readTrack, setReadTrack] = useState<StageTrack>(readTrackRef.current);
  const [writeTrack, setWriteTrack] = useState<StageTrack>(writeTrackRef.current);
  const [identity, setIdentity] = useState<RadioIdentityView | null>(null);
  const [review, setReview] = useState<WriteReviewView | null>(null);
  const [reviewDecision, setReviewDecision] = useState<ReviewDecision>('undecided');
  const [readStartedAt, setReadStartedAt] = useState<number | null>(null);
  const [writeStartedAt, setWriteStartedAt] = useState<number | null>(null);
  const [checkStartedAt, setCheckStartedAt] = useState<number | null>(null);
  const [writeFinished, setWriteFinished] = useState(false);
  const restartCountdown = useRestartCountdown();
  const restartSecondsLeft = restartCountdown.secondsLeft;
  const [checkStatus, setCheckStatus] = useState<CheckStatus>('none');
  const [checkResult, setCheckResult] = useState<WriteVerifyResult | null>(null);
  const [kepsAfterRestart, setKepsAfterRestart] =
    useState<WriteFlowView['kepsAfterRestart']>('none');
  const [kepsFailure, setKepsFailure] = useState<string | null>(null);
  const [summary, setSummary] = useState<WriteSummary | null>(null);
  const [buildChecks, setBuildChecks] = useState<WriteFlowView['buildChecks']>({
    status: 'idle',
    warnings: [],
    refusals: [],
  });
  const projectionRefusalsRef = useRef<readonly RadioWriteRefusal[]>([]);
  const kepsNow = useRef(new Date());
  const [kepsSummary, setKepsSummary] = useState<string>();
  const [kepsBuildOmissions, setKepsBuildOmissions] = useState<string[]>([]);
  const reviewedKeps = useRef<string | null>(null);
  const approvedKeps = useRef<ReturnType<typeof kepsWriteChecks> | null>(null);
  const approvedOverrides = useRef<RadioBuild['satelliteOverrides']>(undefined);
  const kepsRefusalsRef = useRef<readonly RadioWriteRefusal[]>([]);
  const kepsChoices = useRef<ReturnType<typeof satelliteChoices>>([]);
  const kepsWarningsRef = useRef<readonly ExportWarning[]>([]);
  const channelSettingsRef = useRef<WriteFlowView['buildChecks']['channelSettings']>(undefined);
  const prepareWarningsRef = useRef<readonly ExportWarning[]>([]);
  const buildRefusalsRef = useRef<readonly RadioWriteRefusal[]>([]);
  const preflightFindingsRef = useRef<readonly ExportWarning[]>([]);
  const [preflight, setPreflight] = useState<WriteFlowView['preflight']>({
    status: 'checking',
    rows: [],
  });
  const [channelLabel, setChannelLabel] = useState<
    ((entityId: string) => string | undefined) | undefined
  >(undefined);
  const buildWarningsRef = useRef<readonly ExportWarning[]>([]);
  const prepareAbortRef = useRef<AbortController | null>(null);
  const prepareCacheRef = useRef<{
    key: string;
    promise: Promise<Awaited<ReturnType<typeof prepareRadioWriteImage>>>;
    result?: Awaited<ReturnType<typeof prepareRadioWriteImage>>;
  } | null>(null);
  const prepareDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const directoryAttemptRef = useRef(0);
  useEffect(
    () => () => {
      directoryAttemptRef.current += 1;
    },
    [],
  );
  const [directoryStatus, setDirectoryStatus] =
    useState<NonNullable<WriteFlowView['contactDirectoryStatus']>>('checking');
  const needsDirectory =
    supportsDigitalContacts && parts.contacts && writeSourceIncludesDirectory(contactSource);

  useEffect(() => {
    if (!isOpen || !needsDirectory) return;
    let cancelled = false;
    if (!activeProjectId) return;
    void persistence.countDigitalIdDirectoryEntries(activeProjectId).then(
      (count) => {
        if (!cancelled) setDirectoryStatus(count === 0 ? 'empty' : 'ready');
      },
      () => {
        if (!cancelled) setDirectoryStatus('error');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [isOpen, needsDirectory, activeProjectId, contactSource]);

  // Persisted builds can be re-materialised on render. Key the effects by ID,
  // revision and the satellite overrides, then read that render's build once.
  const currentBuild = useEffectEvent(() => build);
  const prepareCacheKey = useCallback(
    function prepareCacheKey(p: WriteParts, contactSource: ContactSource): string {
      const source = p.contacts ? contactSource : 'none';
      return `${build.revision}|${p.codeplug}|${p.contacts}|${source}`;
    },
    [build.revision],
  );

  const reportForParts = useCallback(function reportForParts(selected: WriteParts) {
    const summary = selected.codeplug ? channelSettingsRef.current : undefined;
    if (!selected.keps || !kepsChoices.current.length) return summary;
    return {
      ...(summary ?? { channelCount: 0, buildDefaults: 0, overrideChannels: 0 }),
      choices: [...(summary?.choices ?? []), ...kepsChoices.current],
    };
  }, []);

  const publishBuildChecks = useCallback(
    function publishBuildChecks(
      status: WriteFlowView['buildChecks']['status'],
      extra?: Pick<WriteFlowView['buildChecks'], 'message' | 'progress'>,
    ): void {
      const mergedRefusals = [...projectionRefusalsRef.current, ...kepsRefusalsRef.current];
      const mergedWarnings = [...prepareWarningsRef.current, ...kepsWarningsRef.current];
      buildRefusalsRef.current = mergedRefusals;
      buildWarningsRef.current = mergedWarnings;
      setBuildChecks({
        status,
        channelSettings: reportForParts(parts),
        warnings: mergedWarnings,
        refusals: mergedRefusals,
        onlyKepsRefusals:
          kepsRefusalsRef.current.length > 0 && projectionRefusalsRef.current.length === 0,
        ...extra,
      });
    },
    [parts, reportForParts],
  );

  function describeKeps(checks: ReturnType<typeof kepsWriteChecks>) {
    return `${checks.spacecraftCount} spacecraft · ${checks.eligible} / ${checks.capacity?.max} slots`;
  }

  // Include the actual data, not just the number of rows. A new orbit, pair or
  // encoded name can replace the previous one without changing the count.
  const selectionKey = useCallback(
    function selectionKey(checks: ReturnType<typeof kepsWriteChecks>) {
      return JSON.stringify([
        egress.profileId,
        build.id,
        build.satelliteOverrides,
        checks.satellites,
        checks.entries,
        checks.buildOmissions,
        checks.warnings,
      ]);
    },
    [egress.profileId, build.id, build.satelliteOverrides],
  );

  const showKeps = useCallback(
    function showKeps(target: RadioBuild, checks: ReturnType<typeof kepsWriteChecks>) {
      setKepsBuildOmissions(checks.buildOmissions);
      setKepsSummary(checks.capacity ? describeKeps(checks) : undefined);
      reviewedKeps.current = selectionKey(checks);
      if (!parts.keps) return;
      kepsRefusalsRef.current = checks.refusals;
      kepsChoices.current = satelliteChoices(
        target,
        new Map(
          checks.satellites.flatMap((s) =>
            s.transmitters.map((t) => [t.id, s.name + ' / ' + t.label] as const),
          ),
        ),
      );
      kepsWarningsRef.current = checks.warnings;
      publishBuildChecks('ready');
    },
    [selectionKey, parts.keps, publishBuildChecks],
  );

  useEffect(() => {
    if (!isOpen || !activeProjectId || args.kepsEditing) return;
    let cancelled = false;
    reviewedKeps.current = null;
    kepsRefusalsRef.current = [];
    kepsChoices.current = [];
    kepsWarningsRef.current = [];
    if (!parts.keps || !kepsWriteFn) {
      queueMicrotask(() => {
        if (!cancelled) publishBuildChecks(writesToRadioImage(parts) ? 'ready' : 'idle');
      });
    }
    if (kepsWriteFn) {
      const target = currentBuild();
      void persistence
        .listSatellites(activeProjectId)
        .then((all) => {
          if (cancelled) return;
          showKeps(
            target,
            kepsWriteChecks(
              egress.profileId,
              all,
              build.satelliteOverrides,
              kepsNow.current,
              args.kepsLastUpdatedIso,
            ),
          );
        })
        .catch(() => {
          if (cancelled) return;
          setKepsBuildOmissions([]);
          setKepsSummary(undefined);
          if (parts.keps) {
            kepsRefusalsRef.current = [
              {
                message:
                  'Could not check satellite data. Untick Satellite keps and select it again to retry.',
                retry: 'none',
              },
            ];
            publishBuildChecks('ready');
          }
        });
    }
    return () => {
      cancelled = true;
      directoryAttemptRef.current += 1;
    };
  }, [
    isOpen,
    activeProjectId,
    showKeps,
    publishBuildChecks,
    args.kepsRefresh,
    args.kepsEditing,
    args.kepsLastUpdatedIso,
    parts,
    kepsWriteFn,
    egress.profileId,
    build.satelliteOverrides,
    build.id,
    build.revision,
  ]);

  useEffect(() => {
    if (!isOpen || !activeProjectId) return;
    if (!writesToRadioImage(parts)) {
      channelSettingsRef.current = undefined;
      prepareWarningsRef.current = [];
      projectionRefusalsRef.current = [];
      queueMicrotask(() => publishBuildChecks(parts.keps && kepsWriteFn ? 'ready' : 'idle'));
      return undefined;
    }
    const target = currentBuild();
    const key = prepareCacheKey(parts, contactSource);
    prepareDebounceRef.current = setTimeout(() => {
      prepareDebounceRef.current = null;
      prepareAbortRef.current?.abort();
      const ac = new AbortController();
      prepareAbortRef.current = ac;
      publishBuildChecks('checking', { progress: undefined });
      const runPrepare = async (): Promise<Awaited<ReturnType<typeof prepareRadioWriteImage>>> => {
        const library = await loadLibrarySlice(persistence, activeProjectId);
        if (ac.signal.aborted) throw ac.signal.reason;
        setChannelLabel(() => (entityId: string) => {
          const ch = library.channels.find((c) => c.id === entityId);
          return ch ? channelDisplayLabel(ch) : undefined;
        });
        const writeMode: DualBankWriteMode = parts.codeplug ? 'codeplug' : 'digitalIdList';
        const dualBankPrepare = supportsDualBankWrite
          ? {
              dualBank: {
                mode: writeMode,
                options: dualBankOptionsFromWriteSource(parts.contacts ? contactSource : 'none'),
              },
              persistence,
              projectId: activeProjectId,
              onProgress: (u: ProgressUpdate) => {
                setBuildChecks((prev) =>
                  prev.status === 'checking' ? { ...prev, progress: u.msg } : prev,
                );
              },
            }
          : {};
        return prepareRadioWriteImage(target, egress, library, {
          ...dualBankPrepare,
          signal: ac.signal,
        });
      };
      const promise = runPrepare()
        .then((result) => {
          // Connect may already be awaiting this result. Skip stale UI updates only.
          if (ac.signal.aborted) return result;
          channelSettingsRef.current = parts.codeplug ? result.channelSettings : undefined;
          prepareWarningsRef.current = warningsForParts(parts, result);
          projectionRefusalsRef.current = parts.codeplug
            ? (descriptor?.checkWriteProjection?.({
                channels: result.channels,
                organisation: result.organisation,
              }) ?? [])
            : [];
          publishBuildChecks('ready');
          if (prepareCacheRef.current?.key === key) {
            prepareCacheRef.current = { ...prepareCacheRef.current, result };
          }
          return result;
        })
        .catch((err) => {
          if (ac.signal.aborted) throw err;
          channelSettingsRef.current = undefined;
          prepareWarningsRef.current = [];
          projectionRefusalsRef.current = [];
          if (err instanceof RadioWriteBlockedError) {
            publishBuildChecks('error', { message: err.message });
          } else {
            publishBuildChecks('error', { message: String(err) });
          }
          throw err;
        });
      prepareCacheRef.current = { key, promise };
    }, 300);
    return () => {
      if (prepareDebounceRef.current != null) clearTimeout(prepareDebounceRef.current);
      prepareAbortRef.current?.abort();
    };
  }, [
    isOpen,
    activeProjectId,
    build.revision,
    build.id,
    parts,
    contactSource,
    prepareCacheKey,
    publishBuildChecks,
    kepsWriteFn,
    egress,
    supportsDualBankWrite,
    descriptor,
  ]);

  // React state cannot prevent a second click before the next render (including port picking).
  const writeActionPendingRef = useRef(false);
  const sessionRef = useRef<RadioSession | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const grantedPortRef = useRef<GrantedRadioLink | null>(null);
  /** The grant the operator ticked the box for: the confirmation never reaches another chosen radio. */
  const confirmedGrantRef = useRef<GrantedRadioLink | null>(null);
  const [writeConfirmed, setWriteConfirmed] = useState(false);
  /** The untried-write tick: this dialog only (cleared by `open`), never saved. */
  const [untriedTicked, setUntriedTicked] = useState(false);
  const decisionRef = useRef<{ resolve: () => void; reject: (err: Error) => void } | null>(null);
  const reviewOpenedAtRef = useRef(0);
  const autoProceedRef = useRef(false);
  /** What the Write the user agreed to does to the radio's contact list; undefined before that. */
  const agreedContactsRef = useRef<ContactListOutcome | null | undefined>(undefined);
  const phaseRef = useRef<Phase>('read');
  const readStartRef = useRef(0);
  const readPlanRef = useRef<PlannedStage[]>([]);
  const transmitStartedRef = useRef(false);
  const uploadFinishedRef = useRef(false);
  const earlierTry = useEarlierTry(egress.profileId);
  const userCancelledRef = useRef(false);
  const lastStageRef = useRef<string | undefined>(undefined);
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);
  const readLabelsRef = useRef<Set<string>>(new Set());
  const pendingVerifyRef = useRef<WriteVerifyPendingPayload | null>(null);
  const factsRef = useRef<WrittenFacts>({ ...EMPTY_FACTS });
  const identityRef = useRef<RadioIdentityView | null>(null);
  const checkStatusRef = useRef<CheckStatus>('none');
  const checkResultRef = useRef<WriteVerifyResult | null>(null);
  const kepsPendingRef = useRef(false);

  const settingsAppliedRef = useRef<number | null>(null);
  const reviewUnsubscribeRef = useRef<(() => void) | null>(null);
  const settingsControllerRef = useRef<SettingsReviewController | null>(null);
  const reviewGateRef = useRef<RadioReviewGate | null>(null);
  const partsRef = useRef(parts);
  const contactSourceRef = useRef(contactSource);
  useEffect(() => {
    partsRef.current = parts;
    contactSourceRef.current = contactSource;
  });

  function setPhaseBoth(next: Phase) {
    phaseRef.current = next;
  }

  function errorContext(phase: WriteErrorPhase): WriteErrorContext {
    return {
      phase,
      earlierTryStopped: earlierTry.isStopped(),
      transmitStarted: transmitStartedRef.current,
      uploadFinished: uploadFinishedRef.current,
      userCancelled: userCancelledRef.current,
      radioLabel: descriptor?.label ?? 'radio',
      profileId: egress.profileId,
      stage: lastStageRef.current,
      link: grantedPortRef.current
        ? grantedPortRef.current.transport === 'ble'
          ? 'ble'
          : 'serial'
        : linkRef.current,
      build: { version: __BUILD_VERSION__, env: __BUILD_ENV__ },
    };
  }

  function runPhaseFromHook(): WriteErrorPhase {
    return stepRef.current === 'review' ? 'review' : phaseRef.current;
  }

  function showPlainError(outcome: WriteErrorOutcome): void {
    setErrorOutcome(outcome);
    setRetryLabel(retryLabelFor(outcome, runPhaseFromHook()));
    setNotice(null);
  }

  function fail(err: unknown, phase: WriteErrorPhase): void {
    const outcome = classifyWriteError(err, errorContext(phase));
    reportWriteError(outcome);
    if (outcome.kind === 'cancelled') {
      setNotice(outcome.message);
      setErrorOutcome(null);
      setRetryLabel(null);
      setPendingBlock(null);
      setStep('whatToWrite');
      return;
    }
    showPlainError(outcome);
  }

  function setBusyNotify(next: boolean) {
    setBusy(next);
  }

  function setCheck(next: CheckStatus) {
    checkStatusRef.current = next;
    setCheckStatus(next);
  }

  async function releaseSession(): Promise<void> {
    const session = sessionRef.current;
    sessionRef.current = null;
    if (session) await closeRadioSession(session);
  }

  // Leaving the page drops the session; the radio is closed the way a read-only session is.
  useEffect(() => {
    return () => {
      coalescerRef.current?.cancel();
      abortRef.current?.abort();
      decisionRef.current?.reject(new WriteCancelledError());
      const session = sessionRef.current;
      sessionRef.current = null;
      if (session) void closeRadioSession(session);
    };
  }, []);

  // Every event is folded into the track refs at once (so none is lost or reordered); React state
  // is flushed at about 10 Hz, and immediately on a stage change or a stage's last event (#1558).
  const coalescerRef = useRef<ProgressCoalescer | null>(null);
  function coalescer(): ProgressCoalescer {
    coalescerRef.current ??= createProgressCoalescer((p) => {
      setProgress(p);
      setReadTrack(readTrackRef.current);
      setWriteTrack(writeTrackRef.current);
    });
    return coalescerRef.current;
  }

  function clearProgress() {
    coalescerRef.current?.cancel();
    setProgress(null);
    // A cancelled flush must not leave the stage lists behind the refs.
    setReadTrack(readTrackRef.current);
    setWriteTrack(writeTrackRef.current);
  }

  function onProgress(p: ProgressUpdate) {
    const stage = p.stage;
    if (stage) lastStageRef.current = stage;
    if (stage) {
      if (phaseRef.current === 'read') {
        readLabelsRef.current.add(stage);
        readTrackRef.current = trackWithEvent(readTrackRef.current, p);
      } else {
        // Data is sent from the first W (`dataSent`); a radio that does not say counts from its first stage event.
        if (phaseRef.current === 'write' && p.dataSent !== false) transmitStartedRef.current = true;
        // The read's stages are not part of the write list (DM-32 re-emits 'Discover memory map').
        if (!readLabelsRef.current.has(stage)) {
          writeTrackRef.current = trackWithEvent(writeTrackRef.current, p);
        }
      }
    }
    coalescer().push(p);
  }

  function updateReadTrack(fn: (t: StageTrack) => StageTrack) {
    readTrackRef.current = fn(readTrackRef.current);
    setReadTrack(readTrackRef.current);
  }

  function updateWriteTrack(fn: (t: StageTrack) => StageTrack) {
    writeTrackRef.current = fn(writeTrackRef.current);
    setWriteTrack(writeTrackRef.current);
  }

  async function ensureSession(
    forWrite: boolean,
    grantedPort?: GrantedRadioLink,
  ): Promise<RadioSession> {
    if (sessionRef.current) return sessionRef.current;
    const held = grantedPortRef.current;
    const grant = grantedPort ?? held;
    const confirmed = grant && grant === confirmedGrantRef.current;
    const confirm = confirmed ? { confirmedStockFirmware: true as const } : {};
    // After the radio restarted over Bluetooth, reuse the device the operator already chose (no second chooser)
    // and wait for it to come back. A cable keeps today's picker.
    if (!grantedPort && held?.transport === 'ble') {
      const { session } = await openRadioSessionAfterRestart(egress, held, {
        purpose: forWrite ? 'write' : 'read',
        ...confirm,
        onProgress,
        signal: abortRef.current?.signal,
      });
      sessionRef.current = session;
      return session;
    }
    const { session } = await openRadioSessionForEgress(egress, {
      forcePortSelection: !grantedPort,
      grantedPort,
      purpose: forWrite ? 'write' : 'read',
      ...confirm,
    });
    sessionRef.current = session;
    return session;
  }

  function resetRun() {
    setErrorOutcome(null);
    setRetryLabel(null);
    setNotice(null);
    setPendingBlock(null);
    setReconnecting(false);
    clearProgress();
    readPlanRef.current = [];
    updateReadTrack(() => newTrack());
    updateWriteTrack(() => newTrack());
    setIdentity(null);
    identityRef.current = null;
    setReview(null);
    setWriteFinished(false);
    restartCountdown.clear();
    setCheck('none');
    setCheckResult(null);
    checkResultRef.current = null;
    setKepsFailure(null);
    setKepsAfterRestart('none');
    kepsPendingRef.current = false;
    setSummary(null);
    pendingVerifyRef.current = null;
    clearWriteVerifyPending();
    factsRef.current = { ...EMPTY_FACTS };
    readLabelsRef.current = new Set();
    transmitStartedRef.current = false;
    uploadFinishedRef.current = false;
    userCancelledRef.current = false;
    lastStageRef.current = undefined;
    autoProceedRef.current = false;
    agreedContactsRef.current = undefined;
    confirmedGrantRef.current = null;
    setWriteConfirmed(false);
    settingsAppliedRef.current = null;
    settingsControllerRef.current = null;
    reviewGateRef.current = null;
    reviewUnsubscribeRef.current?.();
    reviewUnsubscribeRef.current = null;
    setReviewDecision('undecided');
    preflightFindingsRef.current = [];
    setPreflight({ status: 'checking', rows: [] });
    setReadStartedAt(null);
    setWriteStartedAt(null);
    setCheckStartedAt(null);
    setPhaseBoth('read');
  }

  function goDone() {
    const facts = factsRef.current;
    setSummary({
      codeplugWritten: facts.codeplugWritten,
      contactsWritten: facts.contactsWritten,
      contactsSent: facts.contactsSent,
      contactList: facts.contactList,
      settingsChanged: facts.settingsChanged,
      settingsTicked: partsRef.current.settings,
      channelCount: facts.channelCount,
      kepsResult: facts.kepsResult,
      kepsUnitNoun: facts.kepsUnitNoun,
      kepsTicked: partsRef.current.keps,
      kepsError: facts.kepsError,
      kepsUnconfirmed: facts.kepsUnconfirmed,
      warnings: facts.warnings,
      channelSettings: reportForParts({ ...partsRef.current, codeplug: facts.codeplugWritten }),
      checkStatus: checkStatusRef.current,
      // A ref, not the render's state: check-then-keps reaches here from an older closure.
      checkResult: checkResultRef.current,
      identity: identityRef.current,
      writeTimings: facts.writeTimings,
      radioNote: reviewGateRef.current?.doneNote?.() ?? null,
    });
    setBusyNotify(false);
    setStep('done');
  }

  /**
   * The pause: show Review and wait for Write / Cancel. Auto-proceeds on a reconnect pass, and
   * whenever no per-radio provider gives a reason to stop (`reviewPauseReasons`, #1638).
   */
  function awaitReview(
    ctx: {
      identity: RadioIdentityView;
      channelCount: number;
      plan?: PlannedStage[];
      identityOnly: boolean;
      atD890?: AtD890PreTransmitContext;
      rt95Settings?: Rt95PreTransmitContext;
      channels?: readonly RadioChannelDto[];
      contactList?: ContactListOutcome;
    },
    extra: {
      contacts?: ContactsReview;
      kepsCount: number | null;
      rt95?: {
        modData?: { zones: number; descriptions: number; zoneKey?: { group: number; key: number } };
      };
    },
  ): Promise<void> {
    const gate =
      (sessionRef.current && writeExtras?.createReviewGate?.(sessionRef.current)) ?? null;
    reviewGateRef.current = gate;
    if (gate?.identity) ctx = { ...ctx, identity: { ...ctx.identity, ...gate.identity } };
    const reviewIdentity: RadioIdentityView = ctx.atD890?.masterIdName
      ? { ...ctx.identity, name: ctx.atD890.masterIdName }
      : ctx.identity;
    ctx = { ...ctx, identity: reviewIdentity };
    identityRef.current = ctx.identity;
    setIdentity(ctx.identity);
    // Before any early return: a reconnect pass reset the write track, and step 5's bar, percent
    // and time left need this plan's weights.
    const writeOnly = writePartOfPlan(ctx.plan, readPlanRef.current);
    updateWriteTrack((t) => trackWithPlan(t, writeOnly));
    // A gate's answer holds for the connection it was given on, so a reconnect asks again.
    if (gate) autoProceedRef.current = false;
    const contactList = ctx.contactList ?? null;
    const agreed = agreedContactsRef.current;
    // The user agreed to what the earlier read counted, not to this.
    const contactsChanged =
      autoProceedRef.current &&
      agreed !== undefined &&
      !sameContactListOutcome(agreed, contactList);
    if (contactsChanged || (agreed === undefined && contactList)) autoProceedRef.current = false;
    if (autoProceedRef.current) {
      autoProceedRef.current = false;
      // The user already pressed Write; the hold clock restarts with this fresh read.
      reviewOpenedAtRef.current = now();
      return Promise.resolve();
    }
    const p = partsRef.current;
    const readMs = now() - readStartRef.current;
    const rate = measuredThroughput(
      readPlanRef.current.length ? readPlanRef.current : undefined,
      readMs,
    );
    const tx = ctx as BeforeTransmitContext;
    const settingsDeps = settingsPartDeps();
    settingsControllerRef.current = settingsPart
      ? settingsPart.createReviewController(tx, ctx.channels ?? [], settingsDeps)
      : null;
    // A Bluetooth read rate says nothing about its write speed: use the link's own nominal rate and no measurement.
    const bleHeld = grantedPortRef.current;
    const bleSpec = bleHeld?.transport === 'ble' ? bleHeld.specs[0] : undefined;
    const estimateSeconds = ctx.identityOnly
      ? null
      : bleSpec
        ? estimateWriteSeconds(
            writeOnly,
            null,
            bleSpec.nominalBytesPerSecond ?? descriptor?.nominalBytesPerSecond,
          )
        : estimateWriteSeconds(writeOnly, rate, descriptor?.nominalBytesPerSecond);
    let radioBindings: Record<string, unknown> = {};
    if (settingsControllerRef.current && settingsPart) {
      radioBindings = settingsPart.reviewSectionBindings(
        settingsControllerRef.current,
        tx,
        extra.rt95?.modData,
      );
    } else if (extra.rt95?.modData) {
      radioBindings = { rt95: extra.rt95 };
    }
    const sectionsCtx = {
      identity: ctx.identity,
      parts: p,
      channelCount: ctx.channelCount,
      ...(extra.contacts ? { contacts: extra.contacts } : {}),
      contactsChanged,
      kepsCount: extra.kepsCount,
      ...(p.keps && approvedKeps.current
        ? {
            kepsReview: {
              buildName: build.name,
              summary: describeKeps(approvedKeps.current),
              warnings: approvedKeps.current.warnings,
              buildOmissions: approvedKeps.current.buildOmissions,
              names: approvedKeps.current.entries.map(
                (e) => `${e.satelliteName} · ${e.transmitterLabel} → ${e.encodedName}`,
              ),
            },
          }
        : {}),
      estimateSeconds,
      identityOnly: ctx.identityOnly,
      restartsAfterWrite: restartWaitSeconds > 0 && writesToRadioImage(p),
      buildWarnings: buildWarningsRef.current,
      radioWarnings: [...(tx.radioWarnings ?? []), ...preflightFindingsRef.current],
      channelLabel,
      earlierTryStopped: earlierTry.isStopped(),
      ...(gate ? { gate } : {}),
      ...radioBindings,
    };
    // Read and write in one go unless Review shows something the user must act on (#1638). The
    // user already chose to write on step 1 (Read & write); nothing has been sent yet.
    const pauseReasons = descriptor ? reviewPauseReasons(descriptor, sectionsCtx) : [];
    if (pauseReasons.length === 0) {
      reviewUnsubscribeRef.current?.();
      reviewUnsubscribeRef.current = null;
      reviewOpenedAtRef.current = now();
      setReviewDecision('skipped');
      return Promise.resolve();
    }
    const reviewDisabled = () => {
      const c = settingsControllerRef.current;
      // Contacts the radio already has, and nothing else to send.
      const nothing = extra.contacts?.nothing && !partsRef.current.keps && !settingsWillBeWritten();
      return Boolean(nothing || (c && !c.canWrite()) || (gate && !gate.canWrite()));
    };
    setReview({
      channelCount: ctx.channelCount,
      kepsCount: extra.kepsCount,
      estimateSeconds,
      identityOnly: ctx.identityOnly,
      sections: descriptor ? reviewSectionsFor(descriptor, sectionsCtx) : [],
      writeDisabled: reviewDisabled(),
      warnings: reviewContactWarnings(sectionsCtx),
      nothingToWrite: nothingToWrite(extra.contacts),
      effectiveParts: effectivePartsFor(p),
    });
    const controller = settingsControllerRef.current;
    reviewUnsubscribeRef.current?.();
    if (controller || gate) {
      // Keep the footer's Write button in step with the choice (settings alone with Keep writes nothing).
      const refresh = () => {
        const update = {
          writeDisabled: reviewDisabled(),
          effectiveParts: effectivePartsFor(partsRef.current),
        };
        setReview((r) => (r ? { ...r, ...update } : r));
      };
      const stops = [controller?.subscribe(refresh), gate?.subscribe(refresh)];
      reviewUnsubscribeRef.current = () => stops.forEach((stop) => stop?.());
    } else {
      reviewUnsubscribeRef.current = null;
    }
    setBusyNotify(false);
    setReviewDecision('paused');
    setStep('review');
    reviewOpenedAtRef.current = now();
    return new Promise<void>((resolve, reject) => {
      decisionRef.current = { resolve, reject };
    });
  }

  function settingsPartDeps(): RadioSettingsPartDeps {
    return {
      buildId: build.id,
      egress,
      now,
      getParts: () => partsRef.current,
      setParts: (next) => {
        partsRef.current = next;
        setParts(next);
      },
      requestReviewSettings: () => {
        decisionRef.current?.reject(new ReviewSettingsRequestedError());
      },
      getSession: () => sessionRef.current,
      getSignal: () => abortRef.current?.signal,
      getDescriptor: () => descriptor,
      onSettingsPlan: (plan) => {
        readStartRef.current = now();
        if (plan?.length) {
          updateWriteTrack((t) => trackWithPlan(t, plan));
        }
      },
    };
  }

  function settingsWillBeWritten(): boolean {
    const c = settingsControllerRef.current;
    if (!c || !settingsPart) return false;
    return settingsPart.settingsWillBeWritten(c, build.id);
  }

  function settingsPauseResult(): AtD890PreTransmitResult | Rt95PreTransmitResult {
    const c = settingsControllerRef.current;
    if (!c || !settingsPart) return 'keep';
    return settingsPart.pauseResult(c, build.id, settingsWillBeWritten()) as
      AtD890PreTransmitResult | Rt95PreTransmitResult;
  }

  /** The ticked parts, minus settings when the pause would answer Keep (the button names what is sent). */
  function effectivePartsFor(p: WriteParts): WriteParts {
    const c = settingsControllerRef.current;
    if (!c || !p.settings || settingsWillBeWritten()) return p;
    return { ...p, settings: false };
  }

  function appliedSettingsCount(): number {
    const c = settingsControllerRef.current;
    if (!c || !settingsPart) return 0;
    return settingsPart.changedCount(c, build.id);
  }

  async function awaitReviewFromSettings(ctx: SettingsOnlyReviewContext): Promise<void> {
    if ('atD890' in ctx) {
      const atCtx = ctx.atD890;
      await awaitReview(
        {
          identity: {
            model: sessionRef.current?.descriptor.label ?? '',
            serial: atCtx.serial,
          },
          channelCount: 0,
          identityOnly: false,
          ...(ctx.settingsPlan ? { plan: ctx.settingsPlan } : {}),
          atD890: atCtx,
        },
        {
          kepsCount: partsRef.current.keps ? (approvedKeps.current?.spacecraftCount ?? null) : null,
        },
      );
      return;
    }
    await awaitReview(
      {
        identity: { model: sessionRef.current?.descriptor.label ?? '' },
        channelCount: 0,
        identityOnly: false,
        ...(ctx.settingsPlan ? { plan: ctx.settingsPlan } : {}),
        rt95Settings: ctx.rt95Settings,
      },
      {
        kepsCount: partsRef.current.keps ? (approvedKeps.current?.spacecraftCount ?? null) : null,
      },
    );
  }

  /** After Review → Write: refuse to transmit on a session the radio may have dropped. */
  function enterWriting() {
    if (reviewNeedsReconnect(descriptor ?? {}, now() - reviewOpenedAtRef.current)) {
      throw new ReconnectRequiredError();
    }
    setPhaseBoth('write');
    clearProgress();
    setStep('writing');
    setWriteStartedAt(now());
    setReconnecting(false);
    setBusyNotify(true);
  }

  async function writeKeps(session: RadioSession): Promise<void> {
    const approved = approvedKeps.current;
    if (
      !kepsWriteFn ||
      !approved ||
      approved.refusals.length ||
      (approved.capacity && !approved.eligible)
    )
      throw new Error('No approved satellite selection.');
    setPhaseBoth('keps');
    const result = await kepsWriteFn(session, approved.satellites, {
      now: kepsNow.current,
      onProgress,
      signal: abortRef.current?.signal,
      satelliteOverrides: approvedOverrides.current,
    });
    const capacity = getSatelliteKepsWriteCapacity(egress.profileId);
    factsRef.current = {
      ...factsRef.current,
      kepsResult: enrichSatelliteKepsWriteResult(result, approved.satellites),
      kepsUnitNoun: capacity?.unitNoun ?? null,
    };
  }

  /** Steps 2 to 5 for the ticked parts. `reconnect` re-runs the read after the radio may have dropped. */
  async function run(opts: { reconnect: boolean }): Promise<void> {
    const p = partsRef.current;
    setStep('connect');
    setReviewDecision('undecided');
    setErrorOutcome(null);
    setRetryLabel(null);
    setNotice(null);
    setReconnecting(opts.reconnect);
    clearProgress();
    updateReadTrack(() => newTrack());
    updateWriteTrack(() => newTrack());
    setReview(null);
    setBusyNotify(true);
    transmitStartedRef.current = false;
    userCancelledRef.current = false;
    setNotice(null);
    readLabelsRef.current = new Set();
    abortRef.current = new AbortController();
    const signal = abortRef.current.signal;
    autoProceedRef.current = opts.reconnect;
    try {
      if (!activeProjectId) throw new Error('No active project.');
      if (buildRefusalsRef.current.length > 0) {
        setBusyNotify(false);
        setStep('whatToWrite');
        return;
      }
      if (!grantedPortRef.current) {
        try {
          // Serial keeps its own grant path; Bluetooth asks for the descriptor's links. Both run in the click.
          grantedPortRef.current =
            linkRef.current === 'ble'
              ? await grantRadioLink('ble', descriptor ?? { label: 'radio' })
              : await grantRadioSerialPortForEgress({ forcePortSelection: true });
        } catch (err) {
          // Cancelling the browser picker is not a failed radio read. Scope this to the picker:
          // a NotFoundError from an established session must still be reported.
          const outcome = classifyWriteError(err, errorContext('connect'));
          reportWriteError(outcome);
          if (outcome.kind === 'cancelled') {
            setBusyNotify(false);
            setReconnecting(false);
            setNotice(outcome.message);
            setErrorOutcome(null);
            setRetryLabel(null);
            setStep('whatToWrite');
            return;
          }
          throw err;
        }
      }
      const granted = grantedPortRef.current;
      const source: DigitalContactsWriteSource = p.contacts ? contactSourceRef.current : 'none';
      const mode: DualBankWriteMode = p.codeplug ? 'codeplug' : 'digitalIdList';

      let prepared: Awaited<ReturnType<typeof prepareRadioWriteImage>> | undefined;
      if (writesToRadioImage(p)) {
        if (prepareDebounceRef.current != null) {
          clearTimeout(prepareDebounceRef.current);
          prepareDebounceRef.current = null;
        }
        const key = prepareCacheKey(p, contactSourceRef.current);
        const cache = prepareCacheRef.current;
        if (cache?.key === key && cache.result) {
          prepared = cache.result;
        } else if (cache?.key === key) {
          prepared = await cache.promise;
        } else {
          const library = await loadLibrarySlice(persistence, activeProjectId);
          setChannelLabel(() => (entityId: string) => {
            const ch = library.channels.find((c) => c.id === entityId);
            return ch ? channelDisplayLabel(ch) : undefined;
          });
          prepared = await prepareRadioWriteImage(
            build,
            egress,
            library,
            supportsDualBankWrite
              ? {
                  dualBank: { mode, options: dualBankOptionsFromWriteSource(source) },
                  persistence,
                  projectId: activeProjectId,
                  onProgress,
                  signal,
                }
              : { signal },
          );
          prepareCacheRef.current = {
            key,
            promise: Promise.resolve(prepared),
            result: prepared,
          };
        }
        channelSettingsRef.current = p.codeplug ? prepared.channelSettings : undefined;
        prepareWarningsRef.current = warningsForParts(p, prepared);
        projectionRefusalsRef.current = p.codeplug
          ? (descriptor?.checkWriteProjection?.({
              channels: prepared.channels,
              organisation: prepared.organisation,
            }) ?? [])
          : [];
        publishBuildChecks('ready');
        if (buildRefusalsRef.current.length > 0) {
          setBusyNotify(false);
          setStep('whatToWrite');
          return;
        }
        clearProgress();
      }

      setPreflight({ status: 'checking', rows: [] });
      let session: RadioSession;
      try {
        session = await ensureSession(true, granted);
      } catch (err) {
        setPreflight({
          status: 'refused',
          identity: { model: descriptor?.label ?? '' },
          rows: [
            { label: 'Model', value: descriptor?.label ?? '', status: 'ok' },
            {
              label: 'Serial',
              value: 'not reported by this radio',
              status: 'warn',
            },
          ],
        });
        fail(err, 'preflight');
        return;
      }
      const defaultPreflightRows = [
        { label: 'Model', value: descriptor?.label ?? '', status: 'ok' as const },
        {
          label: 'Serial',
          value: 'not reported by this radio',
          status: 'warn' as const,
        },
      ];
      const preflightResult = descriptor?.writePreflight
        ? await descriptor.writePreflight(session, {
            profileId: egress.profileId,
            parts: p,
            signal,
            includesM17: Boolean(p.codeplug && prepared?.includesM17),
            includesNxdn: Boolean(p.codeplug && prepared?.includesNxdn),
            includesP25: Boolean(p.codeplug && prepared?.includesP25),
            includesDpmr: Boolean(p.codeplug && prepared?.includesDpmr),
            includesYsf: Boolean(p.codeplug && prepared?.includesYsf),
            m17ContactCount: p.codeplug ? (prepared?.m17ContactCount ?? 0) : 0,
          })
        : {
            identity: { model: descriptor?.label ?? '' },
            rows: defaultPreflightRows,
          };
      preflightFindingsRef.current = preflightResult.findings ?? [];
      setPreflight({
        status: preflightResult.refusal ? 'refused' : 'passed',
        identity: preflightResult.identity,
        rows: preflightResult.rows,
      });
      setIdentity(preflightResult.identity);
      identityRef.current = preflightResult.identity;
      if (preflightResult.refusal) {
        await releaseSession();
        fail(preflightResult.refusal, 'preflight');
        return;
      }
      setStep('connectRead');
      const readAt = now();
      readStartRef.current = readAt;
      setReadStartedAt(readAt);
      setPhaseBoth('read');
      const planCtx: RadioPlanContext = {
        ...(prepared
          ? { prepared: { channels: prepared.channels, organisation: prepared.organisation } }
          : {}),
        parts: p,
      };
      const readStages = descriptor && prepared ? readPlanFor(descriptor, planCtx) : [];
      readPlanRef.current = readStages;
      updateReadTrack((t) => trackWithPlan(t, readStages.length > 0 ? readStages : undefined));

      const kepsCount = p.keps ? (approvedKeps.current?.spacecraftCount ?? null) : null;

      if (prepared && writesToRadioImage(p)) {
        const image = prepared;
        const result = await uploadPreparedRadioWrite(session, egress, image.image, {
          onProgress,
          signal,
          organisation: { ...image.organisation, ...writeExtras?.organisation?.(build.id) },
          channels: image.channels,
          ...(image.nxdn ? { nxdn: image.nxdn, warnings: image.warnings } : {}),
          ...(image.radioFoundryWrite ? { radioFoundryWrite: image.radioFoundryWrite } : {}),
          parts: p,
          ...(p.settings && settingsPart ? settingsPart.uploadOptions(build.id) : {}),
          beforeTransmit: async (txCtx: BeforeTransmitContext) => {
            await awaitReview(
              {
                ...txCtx,
                channels: txCtx.channels ?? image.channels,
                ...(txCtx.rt95Settings ? { rt95Settings: txCtx.rt95Settings } : {}),
              },
              {
                contacts: contactsReview({
                  organisation: image.organisation,
                  store: descriptor?.contactStore,
                  source,
                  parts: p,
                  outcome: txCtx.contactList,
                }),
                kepsCount,
                ...(txCtx.rt95?.chipGuard.ok && image.organisation.writeRt95ModData
                  ? {
                      rt95: {
                        modData: {
                          zones: image.organisation.zones?.length ?? 0,
                          descriptions: image.channels.filter((c) => !c.empty && c.description)
                            .length,
                          ...(image.organisation.rt95ZoneKey
                            ? { zoneKey: image.organisation.rt95ZoneKey }
                            : {}),
                        },
                      },
                    }
                  : {}),
              },
            );
            agreedContactsRef.current = txCtx.contactList ?? null;
            enterWriting();
            if (!txCtx.atD890 && !txCtx.rt95Settings) return undefined;
            const decision = settingsPauseResult();
            if (typeof decision !== 'string') settingsAppliedRef.current = appliedSettingsCount();
            return decision;
          },
        });
        uploadFinishedRef.current = true;
        earlierTry.finished(uploadParts(p));
        if (p.codeplug && result.channelSettings)
          channelSettingsRef.current = result.channelSettings;
        factsRef.current = {
          ...factsRef.current,
          codeplugWritten: p.codeplug,
          contactsWritten: p.contacts,
          contactsSent: contactsSent(image.organisation, descriptor?.contactStore, source),
          contactList: result.contactList ?? null,
          settingsChanged: settingsAppliedRef.current,
          channelCount: (result.channels ?? image.channels).length,
          warnings: [
            ...(p.codeplug && result.projectionWarnings
              ? result.projectionWarnings
              : warningsForParts(p, image)),
            ...(result.warnings ?? []),
          ],
          writeTimings: result.timings ?? null,
        };
        await afterUpload(
          session,
          p,
          signal,
          result.writeVerifyPending as WriteVerifyPendingPayload | undefined,
        );
        return;
      }

      if (settingsPart && p.settings && !writesToRadioImage(p)) {
        const result = await settingsPart.writeSettingsOnly(session, settingsPartDeps(), {
          onProgress,
          signal,
          beforeTransmit: async (reviewCtx) => {
            await awaitReviewFromSettings(reviewCtx);
            enterWriting();
            const decision = settingsPauseResult();
            if (typeof decision !== 'string') settingsAppliedRef.current = appliedSettingsCount();
            return decision;
          },
        });
        uploadFinishedRef.current = true;
        earlierTry.finished(uploadParts(p));
        factsRef.current = {
          ...factsRef.current,
          settingsChanged: settingsAppliedRef.current,
        };
        await afterUpload(
          session,
          p,
          signal,
          result.writeVerifyPending as WriteVerifyPendingPayload | undefined,
        );
        return;
      }

      // Keps alone: connect, ident, Review, then the keps write.
      await awaitReview(
        {
          identity: { model: session.descriptor.label },
          channelCount: 0,
          identityOnly: true,
        },
        { kepsCount },
      );
      enterWriting();
      await writeKeps(session);
      earlierTry.finished(['keps']);
      await releaseSession();
      coalescerRef.current?.flush();
      setWriteFinished(true);
      goDone();
    } catch (err) {
      await onRunError(err);
    }
  }

  /** Everything after the transmit: keps in the same session, END, the Check write, Done. */
  async function afterUpload(
    session: RadioSession,
    p: WriteParts,
    signal: AbortSignal,
    writeVerifyPending: WriteVerifyPendingPayload | undefined,
  ): Promise<void> {
    {
      {
        if (p.keps && kepsSameSessionAfterUpload) {
          // The keps unit is never touched by upload(); the writer does its own fresh read on the open pipe.
          // The codeplug is already on the radio (closing the session sends END, which commits it), so a
          // keps failure or abort is reported next to that fact, not as a failed write.
          try {
            await writeKeps(session);
            earlierTry.finished(['keps']);
          } catch (err) {
            // `transmitStarted` is the codeplug's; what the keps left on the radio is on the error. The earlier-try
            // wording says "This try sent nothing", which is wrong next to a codeplug that this try wrote.
            const outcome = classifyWriteError(err, {
              ...errorContext('keps'),
              transmitStarted: false,
              earlierTryStopped: false,
            });
            earlierTry.failed(outcome, ['keps']);
            const unconfirmed =
              outcome.sent === 'may-hold-part' || outcome.sent === 'write-complete';
            const reason = unconfirmed
              ? outcome.message
              : signal.aborted
                ? 'cancelled'
                : errorMessage(err);
            factsRef.current = {
              ...factsRef.current,
              kepsError: reason,
              kepsUnconfirmed: unconfirmed,
            };
            setKepsFailure(reason);
          }
        }
        await releaseSession();
        kepsPendingRef.current = p.keps && !kepsSameSessionAfterUpload;
        setKepsAfterRestart(kepsPendingRef.current ? 'pending' : 'none');
        if (writeVerifyHooks && writeVerifyPending) {
          const pending: WriteVerifyPendingPayload = writeVerifyPending;
          pendingVerifyRef.current = pending;
          saveWriteVerifyPending(
            serializeWriteVerifyPending(build.id, egress.id, egress.profileId, pending),
          );
          setCheck('available');
        } else {
          setCheck('none');
        }
        coalescerRef.current?.flush();
        setWriteFinished(true);
        if (checkStatusRef.current === 'available' || kepsPendingRef.current) {
          setBusyNotify(false);
          restartCountdown.start(restartWaitSeconds);
          setStep('restartCheck');
        } else {
          goDone();
        }
      }
    }
  }

  async function onRunError(err: unknown): Promise<void> {
    // The failed radio's serial, before the session (and its pipe) is released.
    const failedSerial =
      sessionRef.current && writeExtras?.failedWriteSerial
        ? writeExtras.failedWriteSerial(sessionRef.current)
        : '';
    await releaseSession().catch(() => undefined);
    decisionRef.current = null;
    if (err instanceof ReviewSettingsRequestedError) {
      // Nothing was written; the session closed (END). The settings page opens with this radio's values.
      setBusyNotify(false);
      setIsOpen(false);
      onOpenSettingsPage?.();
      return;
    }
    if (err instanceof WriteCancelledError || err instanceof RadioWriteCancelledError) {
      reportWriteError(classifyWriteError(err, errorContext('review')));
      setBusyNotify(false);
      setIsOpen(false);
      return;
    }
    if (err instanceof ReconnectRequiredError) {
      await run({ reconnect: true });
      return;
    }
    coalescerRef.current?.flush();
    setBusyNotify(false);
    const outcome = classifyWriteError(err, errorContext(runPhaseFromHook()));
    earlierTry.failed(
      outcome,
      phaseRef.current === 'keps' ? ['keps'] : uploadParts(partsRef.current),
    );
    reportWriteError(outcome);
    if (outcome.kind === 'cancelled') {
      setNotice(outcome.message);
      setErrorOutcome(null);
      setRetryLabel(null);
      setPendingBlock(null);
      setStep('whatToWrite');
      return;
    }
    const noticeText = interruptedWriteNotice(egress.profileId, err, failedSerial);
    setPendingBlock(noticeText?.block ?? null);
    const message = noticeText?.text ? `${outcome.message} ${noticeText.text}` : outcome.message;
    showPlainError({ ...outcome, message });
  }

  async function connectAndRead(): Promise<void> {
    // Behind the disabled button: an untried target connects to nothing until the box is ticked.
    if ((untried && !untriedTicked) || args.kepsEditing) return;
    const p = partsRef.current;
    resetRun();
    if (buildRefusalsRef.current.length > 0) {
      return;
    }
    if (p.keps && kepsWriteFn) {
      if (!activeProjectId) {
        fail(
          new RadioWriteBlockedError('No active project.', undefined, {
            retry: 'none',
            sent: 'nothing-sent',
          }),
          'read',
        );
        return;
      }
      const attempt = directoryAttemptRef.current;
      const reviewed = reviewedKeps.current;
      try {
        const [all, latest] = await Promise.all([
          persistence.listSatellites(activeProjectId),
          persistence.getRadioBuild(activeProjectId, build.id),
        ]);
        if (attempt !== directoryAttemptRef.current) return;
        if (!latest) throw new Error('The selected build is no longer available.');
        if (
          JSON.stringify(latest.satelliteOverrides ?? []) !==
          JSON.stringify(build.satelliteOverrides ?? [])
        ) {
          args.onBuildChanged?.(latest);
          setStep('whatToWrite');
          setNotice('Satellite choices changed. Review this build before connecting again.');
          return;
        }
        const atConnect = new Date();
        const checks = kepsWriteChecks(
          egress.profileId,
          all,
          latest.satelliteOverrides,
          atConnect,
          args.kepsLastUpdatedIso,
        );
        if (checks.refusals.length || selectionKey(checks) !== reviewed) {
          kepsNow.current = atConnect;
          showKeps(latest, checks);
          setStep('whatToWrite');
          setNotice('Satellite data changed. Review the selection before connecting again.');
          return;
        }
        approvedKeps.current = checks;
        approvedOverrides.current = latest.satelliteOverrides;
        kepsNow.current = atConnect;
      } catch (error) {
        if (attempt !== directoryAttemptRef.current) return;
        setStep('whatToWrite');
        setNotice('Could not recheck satellites. ' + errorMessage(error));
        return;
      }
    } else {
      approvedKeps.current = null;
    }
    grantedPortRef.current = null;
    await run({ reconnect: false });
  }

  async function guardedConnectAndRead(): Promise<void> {
    const attempt = directoryAttemptRef.current;
    const p = partsRef.current;
    if (
      supportsDigitalContacts &&
      p.contacts &&
      writeSourceIncludesDirectory(contactSourceRef.current) &&
      activeProjectId
    ) {
      setDirectoryStatus('checking');
      try {
        const count = await persistence.countDigitalIdDirectoryEntries(activeProjectId);
        if (attempt !== directoryAttemptRef.current) return;
        setDirectoryStatus(count === 0 ? 'empty' : 'ready');
        if (count === 0) return;
      } catch {
        if (attempt !== directoryAttemptRef.current) return;
        setDirectoryStatus('error');
        return;
      }
    }
    await connectAndRead();
  }

  async function checkWrite(): Promise<void> {
    const pending =
      pendingVerifyRef.current ??
      (() => {
        const stored = loadWriteVerifyPending(build.id, egress.id, egress.profileId);
        return stored ? deserializeWriteVerifyPending(stored) : null;
      })();
    if (!pending) return;
    userCancelledRef.current = false;
    // A pending check exists only because an upload finished (this run's, or one stored before a reload).
    uploadFinishedRef.current = true;
    setNotice(null);
    setErrorOutcome(null);
    setRetryLabel(null);
    setCheck('running');
    setCheckStartedAt(now());
    setPhaseBoth('check');
    clearProgress();
    setBusyNotify(true);
    abortRef.current = new AbortController();
    try {
      const session = await ensureSession(false);
      const result = await verifyRadioWrite(session, pending, {
        onProgress,
        signal: abortRef.current.signal,
      });
      await releaseSession();
      pendingVerifyRef.current = null;
      clearWriteVerifyPending();
      checkResultRef.current = result;
      setCheckResult(result);
      setCheck(result.ok ? 'passed' : 'failed');
      setBusyNotify(false);
      if (!kepsPendingRef.current) goDone();
    } catch (err) {
      await releaseSession().catch(() => undefined);
      setBusyNotify(false);
      setCheck('available');
      fail(err, 'check');
    }
  }

  async function writeKepsAfterRestart(): Promise<void> {
    if (!kepsWriteFn) return;
    userCancelledRef.current = false;
    setNotice(null);
    setErrorOutcome(null);
    setRetryLabel(null);
    setKepsAfterRestart('running');
    setPhaseBoth('keps');
    clearProgress();
    setBusyNotify(true);
    abortRef.current = new AbortController();
    try {
      const session = await ensureSession(true);
      await writeKeps(session);
      await releaseSession();
      kepsPendingRef.current = false;
      setKepsAfterRestart('done');
      setBusyNotify(false);
      if (checkStatusRef.current !== 'available') goDone();
    } catch (err) {
      await releaseSession().catch(() => undefined);
      setBusyNotify(false);
      setKepsAfterRestart('pending');
      fail(err, 'keps');
    }
  }

  function skipOutstanding() {
    if (checkStatusRef.current === 'available') setCheck('skipped');
    pendingVerifyRef.current = null;
    clearWriteVerifyPending();
    goDone();
  }

  function close() {
    directoryAttemptRef.current += 1;
    if (step === 'review') {
      decisionRef.current?.reject(new WriteCancelledError());
      return;
    }
    if (step === 'restartCheck') {
      pendingVerifyRef.current = null;
      clearWriteVerifyPending();
    }
    setIsOpen(false);
  }

  async function writeAnother(): Promise<void> {
    // Same ticks and options; a fresh port prompt (the previous radio is restarting).
    if (partsRef.current.keps) return guardedConnectAndRead();
    const keep = { parts: partsRef.current };
    resetRun();
    setParts(keep.parts);
    grantedPortRef.current = null;
    await run({ reconnect: false });
  }

  function startWriteAction(action: () => Promise<void>) {
    if (writeActionPendingRef.current) return;
    writeActionPendingRef.current = true;
    void action().finally(() => {
      writeActionPendingRef.current = false;
    });
  }

  const untriedWrite = untried
    ? { warning: untried.warning, label: untried.label, checked: untriedTicked }
    : undefined;
  const confirmCopy = descriptor?.bleLinks?.[0]?.writeConfirm;
  const writeConfirm =
    confirmCopy && errorOutcome?.interlockKey === confirmCopy.interlockKey
      ? { label: confirmCopy.label, note: confirmCopy.note, checked: writeConfirmed }
      : undefined;

  const readFinished = step !== 'connectRead';
  const view: WriteFlowView = {
    open: isOpen,
    kepsSummary,
    kepsBuildOmissions,
    kepsPending: Boolean(args.kepsEditing || (parts.keps && kepsWriteFn && !kepsSummary)),
    step,
    parts,
    contactSource,
    contactDirectoryStatus: needsDirectory
      ? activeProjectId
        ? directoryStatus
        : 'error'
      : undefined,
    busy,
    errorOutcome,
    retryLabel,
    earlierTryStopped: earlierTry.stopped,
    writeConfirm,
    untriedWrite,
    notice,
    pendingWarning:
      errorOutcome && pendingBlock
        ? { recordedAt: pendingBlock.recordedAt, interrupted: pendingBlock.interrupted }
        : null,
    reconnecting,
    progress,
    readStartedAt,
    writeStartedAt,
    checkStartedAt,
    readRows: stageRows(readTrack, { finished: readFinished, startActive: true }),
    writeRows: stageRows(writeTrack, { finished: writeFinished, startActive: true }),
    identity,
    review,
    reviewDecision,
    restartSecondsLeft,
    checkStatus,
    kepsAfterRestart,
    kepsFailure,
    summary,
    buildChecks,
    preflight,
    channelLabel,
    storageUnlockHref:
      errorOutcome?.interlockKey === 'rf-storage-foreign' &&
      listOfferedDangerZoneTools(build.radioTargetId).some(
        (t) => t.id === RADIOFOUNDRY_STORAGE_CLAIM_TOOL_ID,
      )
        ? `/builds/${build.id}/export/danger-zone/storage-claim`
        : undefined,
  };

  const actions: WriteFlowActions = {
    onClose: close,
    onPartsChange: (next) => {
      directoryAttemptRef.current += 1;
      if (next.contacts !== parts.contacts) setDirectoryStatus('checking');
      setNotice(null);
      setParts(next);
    },
    onContactSourceChange: (next) => {
      if (next === contactSource) return;
      directoryAttemptRef.current += 1;
      setDirectoryStatus('checking');
      setContactSource(next);
    },
    onConnectAndRead: () => startWriteAction(guardedConnectAndRead),
    onAbort: () => {
      userCancelledRef.current = true;
      abortRef.current?.abort();
    },
    onWrite: () => decisionRef.current?.resolve(),
    onCancelReview: () => decisionRef.current?.reject(new WriteCancelledError()),
    onRetry: () => {
      if (step === 'restartCheck' && checkStatusRef.current === 'available') {
        void checkWrite();
        return;
      }
      if (step === 'restartCheck' && kepsPendingRef.current) {
        void writeKepsAfterRestart();
        return;
      }
      startWriteAction(
        partsRef.current.keps ? guardedConnectAndRead : () => run({ reconnect: false }),
      );
    },
    onUntriedWriteChange: setUntriedTicked,
    onWriteConfirmChange: (checked) => {
      // Outside render: the grant is the one this refusal came from.
      confirmedGrantRef.current = checked ? grantedPortRef.current : null;
      setWriteConfirmed(checked);
    },
    onChangeTicks: () => {
      setErrorOutcome(null);
      setRetryLabel(null);
      setNotice(null);
      setPendingBlock(null);
      setStep('whatToWrite');
    },
    onClearPendingWarning: () => {
      if (pendingBlock) clearInterruptedWriteWarning(pendingBlock);
      setPendingBlock(null);
      setErrorOutcome(null);
      setRetryLabel(null);
    },
    onCheckWrite: () => void checkWrite(),
    onSkipCheck: skipOutstanding,
    onWriteKepsAfterRestart: () => void writeKepsAfterRestart(),
    onWriteAnother: () => startWriteAction(writeAnother),
    onViewCheckReport: () => undefined,
    onEditSettings: () => {
      directoryAttemptRef.current += 1;
      settingsPart?.saveTicks(build.id, partsRef.current);
      setIsOpen(false);
      onOpenSettingsPage?.();
    },
  };

  return {
    view,
    actions,
    open: (initialParts?: Partial<WriteParts>, now = new Date()) => {
      setKepsBuildOmissions([]);
      setKepsSummary(undefined);
      kepsNow.current = now;
      directoryAttemptRef.current += 1;
      const pendingSettings = settingsPart?.pendingChangeCount(build.id) ?? 0;
      const restored = settingsPart?.takeRestoredTicks(build.id);
      setParts(
        clampPartsToSupport(
          {
            ...DEFAULT_WRITE_PARTS,
            settings: pendingSettings > 0,
            ...(restored ?? {}),
            ...(initialParts ?? {}),
          },
          {
            contacts: supportsDigitalContacts,
            keps: Boolean(kepsWriteFn),
            settings: supportsRadioSettings,
          },
        ),
      );
      setContactSource('library');
      setDirectoryStatus('checking');
      setStep('whatToWrite');
      resetRun();
      setUntriedTicked(false);
      setIsOpen(true);
    },
    checkResult,
  };
}
