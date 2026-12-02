import type { RadioLibraryRead } from '../../readIntoLibrary.ts';
import type { ProgressFn, RadioSession } from '../../types.ts';
import { listUnreadableBtechSlots } from '../btech-family/channelCodec.ts';
import { BtechCloneProtocol } from '../btech-family/protocol.ts';

/** Radio settings a KT-WP12 channel record holds that the library has no field for. */
export const KT_WP12_READ_DROPPED_FIELDS = [
  'Busy channel lockout',
  'PTT ID mode',
  'PTT ID signal code',
  'Optional signalling',
  'Speaker mute',
  'Scramble',
  'Unnamed record bits',
] as const;

export async function readKtWp12IntoLibrary(
  session: RadioSession,
  opts: { onProgress?: ProgressFn; signal?: AbortSignal },
): Promise<RadioLibraryRead> {
  const radio = session.radio;
  if (!(radio instanceof BtechCloneProtocol)) throw new Error('Expected a KT-WP12 protocol');
  const image = await radio.download(opts);
  const notes: string[] = [];
  const unreadable = listUnreadableBtechSlots(radio.layout, image);
  if (unreadable.length > 0) {
    notes.push(
      `Skipped ${unreadable.length} records the radio holds but Studio could not read: slots ${unreadable.join(', ')}.`,
    );
  }
  return {
    modelLabel: session.descriptor.label,
    profileId: 'radio-io-kt-wp12',
    firmwareLabel: 'Stock firmware',
    channels: radio
      .decodeChannels(image)
      .filter((c) => !c.empty)
      .map((c) => ({ ...c, analogMode: 'fm' as const })),
    zones: [],
    droppedFields: KT_WP12_READ_DROPPED_FIELDS,
    notes,
  };
}
