import {
  DPMR_CHANNEL_CODE_MAX,
  DPMR_COMMON_ID_ALL_CALL,
  isDpmrDialedNumber,
  isDpmrOwnNumber,
} from '@core/domain/dpmrAddress.ts';
import type { ChannelModeProfileDpmr, DpmrAddressing } from '@core/models/library.ts';

export const DPMR_FIELD_LABELS = {
  channelCode: 'Channel code',
  squelch: 'Squelch',
  addressing: 'Addressing',
  commonId: 'Common ID',
  calledId: 'Called ID',
  ownId: 'Own ID',
} as const;

export const DPMR_FIELD_HINTS = {
  channelCode: `Code number 0–${DPMR_CHANNEL_CODE_MAX} (TS 102 658 table 6.1). Automatic works it out from the frequency.`,
  squelch:
    'By address plays calls to this channel, to you and to everyone. All calls plays every call on the channel code.',
  commonId: '1–254, or 255 to call everyone. Radios with the same Common ID hear each other.',
  calledId: 'Seven characters: three digits, then four digits or *. Empty calls every station.',
  ownId: 'Seven digits, 0000001–9999999. Empty uses the radio’s own dPMR ID.',
} as const;

export const DPMR_ADDRESSING_OPTIONS: ReadonlyArray<{ value: DpmrAddressing; label: string }> = [
  { value: 'initial', label: 'Initial (Common ID)' },
  { value: 'configured', label: 'Configured (called and own ID)' },
];

export const DPMR_SQUELCH_OPTIONS = [
  { value: 'address', label: 'By address (default)' },
  { value: 'all', label: 'All calls' },
];

export function dpmrAddressingOf(profile: ChannelModeProfileDpmr): DpmrAddressing {
  return profile.addressing ?? 'initial';
}

/** Empty text is `null` (the codeplug's zero). A bad entry is `'invalid'`. */
export function parseDpmrNumber(text: string, kind: 'called' | 'own'): string | null | 'invalid' {
  const value = text.trim();
  if (!value) return null;
  const ok = kind === 'own' ? isDpmrOwnNumber(value) : isDpmrDialedNumber(value);
  return ok ? value : 'invalid';
}

export function dpmrCommonIdLabel(id: number | null): string {
  return (id ?? 1) === DPMR_COMMON_ID_ALL_CALL ? 'All call (255)' : String(id ?? 1);
}
