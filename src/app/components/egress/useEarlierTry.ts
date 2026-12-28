import { useRef, useState } from 'react';
import type { WriteErrorOutcome } from '../../services/egress/writeErrorOutcome.ts';

interface StoppedTry {
  profileId: string;
  /** What it was sending: write parts, or backup regions. */
  parts: readonly string[];
}

/**
 * Whether an earlier write or restore stopped after data went out, with none finished since. A retry that sends
 * nothing must not say that nothing was written: the radio may still hold part of the earlier one.
 *
 * Kept while the page is open, across closing and reopening the dialog, and only for the radio profile it happened on.
 * Never saved: leaving the page forgets it. A finished try clears only the parts it sent, so a settings-only write
 * after a half-written codeplug doesn't hide the codeplug.
 */
export function useEarlierTry(profileId: string): {
  /** For render. */
  stopped: boolean;
  /** For code that runs between renders. */
  isStopped: () => boolean;
  /** After a failed or cancelled try that was sending `parts`; only one that may have left some on the radio counts. */
  failed: (outcome: WriteErrorOutcome, parts: readonly string[]) => void;
  /** Every frame of `parts` was acknowledged. */
  finished: (parts: readonly string[]) => void;
} {
  const ref = useRef<StoppedTry | null>(null);
  const [current, setCurrent] = useState<StoppedTry | null>(null);

  function set(parts: readonly string[]) {
    ref.current = parts.length > 0 ? { profileId, parts } : null;
    setCurrent(ref.current);
  }
  const earlierParts = () => (ref.current?.profileId === profileId ? ref.current.parts : []);

  return {
    stopped: current?.profileId === profileId,
    isStopped: () => earlierParts().length > 0,
    failed: (outcome, parts) => {
      if (outcome.sent !== 'may-hold-part' || outcome.fromEarlierTry) return;
      set([...new Set([...earlierParts(), ...parts])]);
    },
    finished: (parts) => set(earlierParts().filter((part) => !parts.includes(part))),
  };
}
