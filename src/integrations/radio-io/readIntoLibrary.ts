import type { ReadChannelInput } from '@core/services/radioRead/types.ts';
import type { RadioReadZone } from '@core/services/radioRead/upsertReadZones.ts';
import type { ProgressFn, RadioSession } from './types.ts';

/** The firmware a read could not tell apart: the caller asks, then saves under the chosen profile. */
export interface RadioFirmwareChoice {
  prompt: string;
  /** `description`: one line that helps the user tell this option from the others. */
  options: readonly { profileId: string; firmwareLabel: string; description?: string }[];
  /** The option to tick. Absent: nothing is ticked and the user must choose. */
  recommendedProfileId?: string;
}

/** What one radio read hands the library pipeline. */
export interface RadioLibraryRead {
  modelLabel: string;
  profileId: string;
  firmwareLabel: string;
  /** Occupied slots in slot order. */
  channels: ReadChannelInput[];
  zones: RadioReadZone[];
  droppedFields: readonly string[];
  notes: readonly string[];
  /**
   * Set when the read could not tell the firmware. With a recommendation, `profileId` and `firmwareLabel` hold it, so
   * a caller that ignores the choice saves as the recommendation. Without one they hold the first option only as a
   * placeholder: the caller must ask ({@link withFirmwareChoice}), and saving such a read is refused.
   */
  firmwareChoice?: RadioFirmwareChoice;
}

/** `read` with the chosen option's profile and label, and no choice left. Throws for an id not offered. */
export function withFirmwareChoice(read: RadioLibraryRead, profileId: string): RadioLibraryRead {
  const option = read.firmwareChoice?.options.find((o) => o.profileId === profileId);
  if (!option) throw new Error(`Firmware option ${profileId} was not offered`);
  const chosen: RadioLibraryRead = {
    ...read,
    profileId: option.profileId,
    firmwareLabel: option.firmwareLabel,
  };
  delete chosen.firmwareChoice;
  return chosen;
}

/** True when `read` still needs the user's firmware answer before it can be saved (no option to fall back on). */
export function needsFirmwareAnswer(read: RadioLibraryRead): boolean {
  return (
    read.firmwareChoice !== undefined && read.firmwareChoice.recommendedProfileId === undefined
  );
}

export interface RadioReadIntoLibraryHooks {
  read(
    session: RadioSession,
    opts: { onProgress?: ProgressFn; signal?: AbortSignal },
  ): Promise<RadioLibraryRead>;
}
