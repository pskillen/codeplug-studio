/** YSF (System Fusion) wire codec (RadioFoundry docs/spec/ysf-codeplug.md). */
import { isYsfDgId, normalizeYsfCallsign } from '@core/domain/ysfAddress.ts';
import { CHANNEL_TAG_KEY_FIRST, CHANNEL_TAG_KEY_LAST } from './channelTags.ts';

export const RADIOFOUNDRY_KIND_YSF = 103;
/** Radio-wide record of kind 103: the station's callsign. */
export const YSF_RADIO_WIDE_KEY = 0x0a67;
/** The VERSION `features=` token of a build that runs YSF. */
export const RADIOFOUNDRY_YSF_FEATURE = 'YSF';

const CALLSIGN_BYTES = 10;
const FLAG_TX_VW = 0x01;

export interface YsfChannelBlock {
  /** Sent DG-ID, 0–99. */
  txDgId: number;
  /** Heard DG-ID, 0–99; 0 hears every DG-ID. */
  rxDgId: number;
  /** PTT sends VW voice, else DN. */
  txVw: boolean;
}

export function encodeYsfChannelBlock(block: YsfChannelBlock): Uint8Array {
  if (!isYsfDgId(block.txDgId) || !isYsfDgId(block.rxDgId)) throw new RangeError('Invalid DG-ID');
  return Uint8Array.of(block.txDgId, block.rxDgId, block.txVw ? FLAG_TX_VW : 0);
}

/** Missing octets read as 0, a DG-ID above 99 as 0; other flag bits and extra octets are not read. */
export function decodeYsfChannelBlock(bytes: Uint8Array | null | undefined): YsfChannelBlock {
  const dgId = (at: number): number => {
    const value = bytes?.[at] ?? 0;
    return isYsfDgId(value) ? value : 0;
  };
  return { txDgId: dgId(0), rxDgId: dgId(1), txVw: ((bytes?.[2] ?? 0) & FLAG_TX_VW) !== 0 };
}

/** Upper case, 0x00 padded to 10. Null when the text is not a YSF callsign. */
export function encodeYsfCallsignRecord(text: string): Uint8Array | null {
  const callsign = normalizeYsfCallsign(text);
  if (!callsign) return null;
  const out = new Uint8Array(CALLSIGN_BYTES);
  for (let i = 0; i < callsign.length; i += 1) out[i] = callsign.charCodeAt(i);
  return out;
}

/**
 * Up to 10 characters, ending at 0x00, trailing spaces dropped. Any other character, lower case
 * included, means no callsign, as the radio reads it. Bytes past the first 10 are ignored.
 */
export function decodeYsfCallsignRecord(bytes: Uint8Array | null | undefined): string | null {
  if (!bytes) return null;
  const field = bytes.subarray(0, CALLSIGN_BYTES);
  const end = field.indexOf(0);
  const text = String.fromCharCode(...(end < 0 ? field : field.subarray(0, end))).replace(
    / +$/,
    '',
  );
  return /^[A-Z0-9/-]{1,10}$/.test(text) ? text : null;
}

/** Settings-tab label for a kind-103 tag or the YSF callsign. Null for every other key. */
export function describeYsfSettingsEntry(key: number, value: Uint8Array): string | null {
  if (key === YSF_RADIO_WIDE_KEY) {
    const callsign = decodeYsfCallsignRecord(value);
    return callsign ? `YSF callsign: ${callsign}` : 'YSF callsign';
  }
  if (
    key < CHANNEL_TAG_KEY_FIRST ||
    key > CHANNEL_TAG_KEY_LAST ||
    value.length < 5 ||
    value[0] !== RADIOFOUNDRY_KIND_YSF
  ) {
    return null;
  }
  // Flag bit 2: four fallback octets come before the block.
  const block = decodeYsfChannelBlock(value.subarray((value[4]! & 0x04) !== 0 ? 9 : 5));
  const heard = block.rxDgId === 0 ? 'hears every DG-ID' : `hears DG-ID ${block.rxDgId}`;
  return `Channel ${key - CHANNEL_TAG_KEY_FIRST + 1}: YSF, sends DG-ID ${block.txDgId}, ${heard}, ${block.txVw ? 'VW' : 'DN'}`;
}
