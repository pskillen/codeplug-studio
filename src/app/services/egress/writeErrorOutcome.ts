import {
  RadioInterlockError,
  RadioTimeoutError,
  type RadioRetryAdvice,
  type RadioSentState,
} from '@integrations/radio-io/kit/errors.ts';

export type WriteErrorPhase =
  'connect' | 'preflight' | 'read' | 'review' | 'write' | 'keps' | 'check' | 'restore';

export interface WriteErrorContext {
  phase: WriteErrorPhase;
  /** What the dialog does, for the phases a write and a restore share. Unset is a write. */
  job?: 'write' | 'restore';
  /** A write-class frame may have gone out (the stepper's transmitStarted). */
  transmitStarted: boolean;
  /**
   * Every frame of the write was acknowledged (the upload returned). An error or Cancel after this, in the
   * Check write's reopen, the restart wait or the read-back, is not a partial codeplug.
   */
  uploadFinished?: boolean;
  /** The user's own Cancel fired the abort signal. */
  userCancelled: boolean;
  radioLabel: string;
  profileId: string;
  /** Last stage label seen, when there was one. */
  stage?: string;
  /** The link in use. `ble` swaps the cable wording for Bluetooth wording; unset is the cable. */
  link?: 'serial' | 'ble';
  /**
   * An earlier try, since the page opened, stopped after data went out and none has finished since (`useEarlierTry`).
   * Whatever this try did, the radio may still hold part of that one: no text here then says that nothing was written.
   */
  earlierTryStopped?: boolean;
  /** Studio build, for the debug text: pass __BUILD_VERSION__ and __BUILD_ENV__. */
  build?: { version: string; env: string };
}

export interface WriteErrorOutcome {
  kind: 'cancelled' | 'error';
  retry: RadioRetryAdvice;
  sent: RadioSentState;
  message: string;
  /** Never empty: the module's debugText, or Studio's fallback. */
  debugText: string;
  /** RadioIoError.code, else the error's name, else 'unknown'. */
  code: string;
  /** This try sent nothing, but an earlier one stopped part way: `sent` is about that one. */
  fromEarlierTry?: boolean;
  /** When the refusal is a known interlock (e.g. foreign storage). */
  interlockKey?: string;
}

type ErrShape = Error & {
  retry?: RadioRetryAdvice;
  sent?: RadioSentState;
  cancelMessage?: string;
  debugText?: string;
  code?: string;
};

function errShape(err: unknown): ErrShape | null {
  if (err instanceof Error) return err as ErrShape;
  // Browser port-picker cancel is a DOMException; some test DOMs do not subclass Error.
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
    return err as unknown as ErrShape;
  }
  return null;
}

function cancelledMessage(ctx: WriteErrorContext, err: ErrShape | null): string {
  if (ctx.link === 'ble' && err?.name === 'NotFoundError') {
    return ctx.phase === 'connect'
      ? 'No radio chosen, so nothing happened. Press Read & write to choose again.'
      : 'No radio chosen, so nothing happened.';
  }
  if (ctx.phase === 'connect' && err?.name === 'NotFoundError') {
    return 'No port chosen, so nothing happened. Press Read & write to choose again.';
  }
  if (ctx.phase === 'review') {
    return err?.name === 'RestoreCancelledError'
      ? 'Restore cancelled. Nothing was written.'
      : 'Write cancelled. Nothing was written.';
  }
  if (ctx.phase === 'write') return 'Write cancelled. Nothing was written.';
  if (ctx.phase === 'restore') return 'Restore cancelled. Nothing was written.';
  return 'Read cancelled. Nothing was written.';
}

function fallbackDebugText(err: unknown, ctx: WriteErrorContext, message: string): string {
  const e = errShape(err);
  const name = e?.name ?? (err != null ? typeof err : 'unknown');
  const code = e?.code ?? 'none';
  const studioLine =
    ctx.build !== undefined ? `studio: ${ctx.build.version} (${ctx.build.env})` : undefined;
  const lines = [
    `error: ${name}`,
    `code: ${code}`,
    `message: ${message}`,
    `phase: ${ctx.phase}`,
    `stage: ${ctx.stage ?? 'none'}`,
    `radio: ${ctx.radioLabel}`,
    `profile: ${ctx.profileId}`,
    ...(studioLine ? [studioLine] : []),
    'stack:',
    e?.stack?.trim() ? e.stack.trim() : 'none',
  ];
  return lines.join('\n');
}

/** "Nothing was written." and its variants, wherever they sit in a module's message. */
const NOTHING_CLAIM =
  /[.;:,]?\s*(?:\bso\s+)?\b(?:nothing (?:was|has been)|no block was) (?:written|sent|saved|restored|changed)\b[^.;]*[.;]?\s*(\S?)/gi;

function withoutNothingClaim(text: string): string {
  return text
    .replace(
      NOTHING_CLAIM,
      (_m, next: string, at: number) => (at === 0 ? '' : next ? '. ' : '.') + next.toUpperCase(),
    )
    .trimEnd();
}

export function asSentence(text: string): string {
  return text === '' || /[.!?]$/.test(text) ? text : `${text}.`;
}

/**
 * The one rule after a try that stopped part way: every outcome names that try, and none keeps a claim that nothing
 * was written, in its message or its debug text, whatever this try's own error says.
 */
function afterEarlierTry(thisTry: WriteErrorOutcome, ctx: WriteErrorContext): WriteErrorOutcome {
  const restore = ctx.phase === 'restore' || ctx.job === 'restore';
  const outcome = {
    ...thisTry,
    debugText: thisTry.debugText.split('\n').map(withoutNothingClaim).join('\n'),
  };
  if (outcome.sent !== 'nothing-sent' && outcome.sent !== 'nothing-saved') {
    const own = asSentence(withoutNothingClaim(outcome.message));
    const held = `The radio may also hold part of the earlier ${restore ? 'restore' : 'write'}.`;
    return { ...outcome, message: [own, held].filter(Boolean).join(' ') };
  }
  const cancelled = outcome.kind === 'cancelled';
  // "No port chosen, so nothing happened. …" and "Write cancelled. Nothing was written." keep their first clause.
  const reason = cancelled
    ? `${/^[^.,]+/.exec(outcome.message)?.[0] ?? 'Cancelled'}.`
    : asSentence(withoutNothingClaim(outcome.message));
  const state = `This try ${outcome.sent === 'nothing-saved' ? 'saved' : 'sent'} nothing, but the radio may still hold part of the earlier ${restore ? 'restore' : 'write'}.`;
  const next = restore ? 'restore' : 'write';
  const retry = cancelled ? 'reconnect' : outcome.retry;
  const advice =
    retry === 'none' ? `Put this right, then ${next} again.` : `Reconnect and ${next} again.`;
  return {
    ...outcome,
    retry,
    sent: 'may-hold-part',
    fromEarlierTry: true,
    message: [reason, state, advice].filter(Boolean).join(' '),
  };
}

export function classifyWriteError(err: unknown, ctx: WriteErrorContext): WriteErrorOutcome {
  const outcome = classifyThisTry(err, ctx);
  return ctx.earlierTryStopped ? afterEarlierTry(outcome, ctx) : outcome;
}

function classifyThisTry(err: unknown, ctx: WriteErrorContext): WriteErrorOutcome {
  const e = errShape(err);
  let message = e?.message ?? String(err);
  if (ctx.link === 'ble' && !ctx.transmitStarted) {
    if ((e as { linkNeverOpened?: boolean } | null)?.linkNeverOpened) {
      message =
        "Studio couldn't open a Bluetooth link to the radio. Check that Wireless Cps is on in the radio's menu, keep the radio close, and try again. Nothing was written.";
    } else if (e?.name === 'RadioClosedError') {
      message =
        'The Bluetooth link dropped. Nothing was written. Move closer to the radio, keep this screen on, and try again.';
    } else if (e?.name === 'RadioWrongIdentError' && e.cause instanceof RadioTimeoutError) {
      // The ident went out and nothing answered: the handshake wraps the timeout and keeps it as the cause.
      message =
        "The radio didn't answer over Bluetooth. Check that Wireless Cps is on in the radio's menu, keep the radio close, and try again. Nothing was written.";
    } else if (e?.name === 'RadioLinkAuthError') {
      message = 'The radio wants pairing first.';
    }
    // The texts above assume that nothing went out; the driver may say otherwise.
    if (e?.sent === 'may-hold-part') message = withoutNothingClaim(message);
  }

  if (ctx.userCancelled && e?.cancelMessage) {
    const sent = e.sent ?? 'may-hold-part';
    const untouched = sent === 'nothing-sent' || sent === 'nothing-saved';
    return {
      kind: untouched ? 'cancelled' : 'error',
      retry: untouched ? 'none' : (e.retry ?? 'rewrite'),
      sent,
      message: e.cancelMessage,
      debugText: e.debugText?.trim() ? e.debugText : fallbackDebugText(err, ctx, message),
      code: e.code ?? e.name,
    };
  }

  if (ctx.uploadFinished && ctx.phase !== 'keps') {
    const cancelled =
      ctx.userCancelled ||
      e?.name === 'WriteCancelledError' ||
      e?.name === 'RadioWriteCancelledError' ||
      e?.name === 'RestoreCancelledError' ||
      e?.name === 'RadioAbortedError';
    const subject =
      ctx.phase === 'restore' ? 'Restore' : ctx.phase === 'check' ? 'Check write' : 'Write';
    const reason = (e?.message ?? String(err)).trim().replace(/[.\s]+$/, '');
    return {
      kind: 'error',
      retry: 'reconnect',
      sent: 'write-complete',
      message: cancelled
        ? `${subject} cancelled. The write had finished.`
        : `The write finished. Studio couldn't reconnect to check it: ${reason}. Press Check write to try again, or read the radio to check it.`,
      debugText: e?.debugText?.trim() ? e.debugText : fallbackDebugText(err, ctx, message),
      code: e?.code ?? e?.name ?? 'unknown',
    };
  }

  if (
    ctx.link === 'ble' &&
    ctx.transmitStarted &&
    !ctx.userCancelled &&
    e?.name === 'RadioClosedError'
  ) {
    const [job, held, orElse] =
      ctx.phase === 'restore'
        ? ['Restore', 'backup', '']
        : ['Write', 'new codeplug', ' Or restore your backup.'];
    return {
      kind: 'error',
      retry: 'rewrite',
      sent: 'may-hold-part',
      message: `The Bluetooth link dropped during the ${job.toLowerCase()}. The radio holds part of the ${held} and restarts in a few seconds. Move closer and press ${job} again: a new ${job} rewrites every block.${orElse}`,
      debugText: e?.debugText?.trim() ? e.debugText : fallbackDebugText(err, ctx, message),
      code: e?.code ?? e?.name ?? 'unknown',
    };
  }

  if (ctx.userCancelled && ctx.transmitStarted) {
    return {
      kind: 'error',
      retry: 'rewrite',
      sent: 'may-hold-part',
      message: 'Write stopped by Cancel after data was sent. The radio may hold part of the write.',
      debugText: e?.debugText?.trim() ? e.debugText : fallbackDebugText(err, ctx, message),
      code: e?.code ?? e?.name ?? 'unknown',
    };
  }

  const isCancelledName =
    e?.name === 'WriteCancelledError' ||
    e?.name === 'RadioWriteCancelledError' ||
    e?.name === 'RestoreCancelledError';
  const isPickerCancelled =
    e?.name === 'NotFoundError' && (ctx.phase === 'connect' || ctx.link === 'ble');
  if ((!ctx.transmitStarted && (isCancelledName || ctx.userCancelled)) || isPickerCancelled) {
    return {
      kind: 'cancelled',
      retry: 'none',
      sent: 'nothing-sent',
      message: cancelledMessage(ctx, e),
      debugText: e?.debugText?.trim() ? e.debugText : fallbackDebugText(err, ctx, message),
      code: e?.code ?? e?.name ?? 'unknown',
    };
  }

  let retry = e?.retry;
  let sent = e?.sent;
  if (
    retry === undefined &&
    (e?.name === 'RadioInterlockError' || err instanceof RadioInterlockError)
  ) {
    retry = 'none';
  }
  if (sent === undefined) {
    sent = ctx.transmitStarted ? 'may-hold-part' : 'nothing-sent';
  }
  if (retry === undefined) {
    retry = ctx.transmitStarted ? 'rewrite' : 'reconnect';
  }

  const debugText = e?.debugText?.trim() ? e.debugText : fallbackDebugText(err, ctx, message);
  const code = e?.code ?? e?.name ?? 'unknown';

  const interlockKey =
    err instanceof RadioInterlockError && err.interlockKey ? err.interlockKey : undefined;

  return {
    kind: 'error',
    retry,
    sent,
    message,
    debugText,
    code,
    interlockKey,
  };
}

export function reportWriteError(outcome: WriteErrorOutcome): void {
  if (outcome.kind === 'error') {
    console.error('[radio-write]', outcome.message, outcome.debugText);
  }
}

export function retryLabelFor(outcome: WriteErrorOutcome, phase: WriteErrorPhase): string | null {
  if (outcome.retry === 'none') return null;
  if (phase === 'check') return 'Check again';
  if (phase === 'keps') return 'Write keps again';
  if (outcome.code === 'wrongIdent') return 'Connect again';
  if (outcome.retry === 'reconnect') return 'Reconnect and try again';
  if (outcome.retry === 'rewrite') return phase === 'restore' ? 'Restore again' : 'Write again';
  return null;
}

export function sentStateLabel(sent: RadioSentState, job: 'write' | 'restore' = 'write'): string {
  if (sent === 'nothing-sent') return 'Nothing sent';
  if (sent === 'nothing-saved') return 'Nothing saved';
  if (sent === 'write-complete') return job === 'restore' ? 'Restore finished' : 'Write finished';
  return `May hold part of the ${job}`;
}

/** Review, before this try sends anything: what the radio holds, and what Cancel does. */
export function nothingSentYetText(earlier: 'write' | 'restore' | null): string {
  return earlier
    ? `This try has sent nothing yet, but the radio may still hold part of the earlier ${earlier}.`
    : 'Nothing has been written yet.';
}

export function reviewCancelText(
  earlier: 'write' | 'restore' | null,
  restartSeconds: number,
): string {
  const cancel =
    restartSeconds > 0
      ? `Cancel writes nothing, but the radio restarts (about ${restartSeconds} s).`
      : 'Cancel leaves the radio as it is.';
  return `${nothingSentYetText(earlier)} ${cancel}`;
}
