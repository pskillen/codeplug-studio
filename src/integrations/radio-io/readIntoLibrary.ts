import type { ReadChannelInput } from '@core/services/radioRead/types.ts';
import type { RadioReadZone } from '@core/services/radioRead/upsertReadZones.ts';
import type { ProgressFn, RadioSession } from './types.ts';

/** The firmware a read could not tell apart: the caller asks, then saves under the chosen profile. */
export interface RadioFirmwareChoice {
  prompt: string;
  options: readonly { profileId: string; firmwareLabel: string }[];
  recommendedProfileId: string;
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
   * Set when the read could not tell the firmware. `profileId` and `firmwareLabel` then hold the recommended option,
   * so a caller that ignores the choice saves as the recommendation.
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

export interface RadioReadIntoLibraryHooks {
  read(
    session: RadioSession,
    opts: { onProgress?: ProgressFn; signal?: AbortSignal },
  ): Promise<RadioLibraryRead>;
}
