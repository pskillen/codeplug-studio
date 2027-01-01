import type { AprsChannelSlot } from '@core/models/aprs.ts';
import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';

export const APRS_DMR_DESTINATION_KEY = 0x0011;

/** RadioFoundry has one private destination, shared across all DMR channels. */
export function radioFoundryAprsDestination(slots: readonly (AprsChannelSlot | null)[]): {
  id?: number;
  message: string;
  problem: boolean;
} {
  const max = RADIOFOUNDRY_LIMITS.DMR_ID_MAX;
  const index = slots.findIndex((slot) => {
    const id = slot?.targetDmrId;
    return (
      slot?.callType === 'private' && id != null && Number.isInteger(id) && id >= 1 && id <= max
    );
  });
  if (index < 0) {
    const populated = slots.filter((slot) => slot?.targetDmrId != null);
    const reason = !populated.length
      ? 'No destination set.'
      : populated.every((slot) => slot?.callType === 'group')
        ? 'Only group destinations are set. RadioFoundry needs a private call.'
        : `No valid private destination. Use a whole ID from 1 to ${max}.`;
    return { message: `${reason} The radio keeps its destination.`, problem: populated.length > 0 };
  }
  const id = slots[index]!.targetDmrId!;
  const different = slots.some((slot) => slot?.targetDmrId != null && slot.targetDmrId !== id);
  return {
    id,
    message:
      `Use private ID ${id} from slot ${index + 1} for all DMR position reports.` +
      (different ? ' Other slots have different IDs. Only this ID will be used.' : '') +
      ' Older firmware may ignore this setting.',
    problem: different,
  };
}

export function encodeAprsDestination(id: number): Uint8Array {
  const value = new Uint8Array(4);
  new DataView(value.buffer).setUint32(0, id, true);
  return value;
}
