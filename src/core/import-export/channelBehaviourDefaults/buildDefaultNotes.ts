/**
 * What a build's own channel defaults do to its channels: how many follow them instead of the
 * library, and which channels keep their own setting. File export, cable Write and the build's
 * settings page all report the same notes.
 */
import { channelDisplayLabel } from '@core/domain/channelNaming.ts';
import { findAnalogProfile, findDmrProfile } from '@core/domain/modeProfiles.ts';
import type {
  BuildDefaultExportWarning,
  BuildDefaultField,
} from '@core/import-export/exportWarning.ts';
import { isRadioFoundryRadioIoProfileId } from '@core/import-export/formats/radiofoundry/profiles.ts';
import type { ChannelBehaviourDefaults } from '@core/models/channelBehaviourDefaults.ts';
import type { BuildExportSettings } from '@core/models/formatBuild.ts';
import type { Channel } from '@core/models/library.ts';
import { libraryBehaviourDefaults } from './resolve.ts';

const FIELDS: readonly BuildDefaultField[] = [
  'transmit',
  'txPermit',
  'talkerAlias',
  'analogSquelch',
];

const VALUE_LABELS: Record<string, string> = {
  allow: 'Allow TX',
  forbid: 'RX only',
  permitAlways: 'Permit always',
  busyLock: 'Busy lock',
  on: 'On',
  off: 'Off',
  carrier: 'Carrier',
  tone: 'Tone',
};

/** Which channel defaults an export or cable Write puts on the radio. Every one takes transmit. */
export function channelBehaviourFieldsWritten(
  formatId: string,
  profileId: string,
): readonly BuildDefaultField[] {
  switch (formatId) {
    case 'anytone':
      return FIELDS;
    case 'dm32':
      return ['transmit', 'txPermit', 'analogSquelch'];
    case 'radiofoundry':
      return ['transmit', 'talkerAlias'];
    case 'radio-io':
      if (isRadioFoundryRadioIoProfileId(profileId)) return ['transmit', 'talkerAlias'];
      if (profileId === 'radio-io-kt-wp12-mm9pdy') return ['transmit', 'txPermit'];
      return ['transmit'];
    default:
      return ['transmit'];
  }
}

function buildValue(
  field: BuildDefaultField,
  settings: BuildExportSettings | undefined,
): string | undefined {
  switch (field) {
    case 'transmit':
      return settings?.defaultForbidTransmit;
    case 'txPermit':
      return settings?.defaultTxPermit;
    case 'talkerAlias':
      return settings?.defaultSendTalkerAlias;
    case 'analogSquelch':
      return settings?.defaultAnalogSquelchMode;
  }
}

function libraryValue(field: BuildDefaultField, defaults: ChannelBehaviourDefaults): string {
  switch (field) {
    case 'transmit':
      return defaults.forbidTransmit ? 'forbid' : 'allow';
    case 'txPermit':
      return defaults.txPermit;
    case 'talkerAlias':
      return defaults.sendTalkerAlias;
    case 'analogSquelch':
      return defaults.analogSquelchMode;
  }
}

/** The channel's own setting; undefined when it has no mode the field applies to. */
function ownValue(field: BuildDefaultField, channel: Channel): string | undefined {
  switch (field) {
    case 'transmit':
      return channel.forbidTransmit ?? 'default';
    case 'txPermit':
      return channel.txPermit ?? 'default';
    case 'talkerAlias': {
      const profile = findDmrProfile(channel);
      return profile ? (profile.sendTalkerAlias ?? 'default') : undefined;
    }
    case 'analogSquelch': {
      const profile = findAnalogProfile(channel);
      return profile ? (profile.analogSquelchMode ?? 'default') : undefined;
    }
  }
}

/** Whether the build replaces any of the library's channel defaults. */
export function hasBuildDefaults(settings: BuildExportSettings | undefined): boolean {
  return FIELDS.some((field) => buildValue(field, settings) !== undefined);
}

/**
 * One note per build default that changes something or that a channel in the build beats. A
 * receive-only build with channels that still transmit is a problem, so a Write stops to show it.
 */
export function buildDefaultNotes(args: {
  formatId: string;
  profileId: string;
  exportSettings: BuildExportSettings | undefined;
  libraryDefaults: ChannelBehaviourDefaults | null | undefined;
  channels: readonly Channel[];
}): BuildDefaultExportWarning[] {
  const library = libraryBehaviourDefaults(args.libraryDefaults);
  const channels = new Map(args.channels.map((channel) => [channel.id, channel]));
  const notes: BuildDefaultExportWarning[] = [];
  for (const field of channelBehaviourFieldsWritten(args.formatId, args.profileId)) {
    const value = buildValue(field, args.exportSettings);
    if (value === undefined) continue;
    const libraryDefault = libraryValue(field, library);
    let following = 0;
    const kept: BuildDefaultExportWarning['kept'] = [];
    for (const channel of channels.values()) {
      const own = ownValue(field, channel);
      if (own === 'default') following += 1;
      else if (own !== undefined && own !== value) {
        kept.push({
          channelId: channel.id,
          label: channelDisplayLabel(channel),
          value: VALUE_LABELS[own] ?? own,
        });
      }
    }
    const changedCount = value === libraryDefault ? 0 : following;
    if (changedCount === 0 && kept.length === 0) continue;
    notes.push({
      kind: 'build_default',
      severity: field === 'transmit' && value === 'forbid' && kept.length > 0 ? 'problem' : 'info',
      field,
      buildValue: VALUE_LABELS[value] ?? value,
      libraryValue: VALUE_LABELS[libraryDefault] ?? libraryDefault,
      changedCount,
      kept,
    });
  }
  return notes;
}

export interface ReadTransmitNote {
  message: string;
  /** The channels came in able to transmit but end up receive only: say so prominently. */
  receiveOnly: boolean;
}

/**
 * What to tell the operator after channels came in from a radio. A radio doesn't say why a channel
 * may transmit, so those channels are stored as Default and follow the build or library default.
 */
export function readTransmitNote(args: {
  /** Channels this read or import set to Default. */
  count: number;
  /** All channels it matched that are on Default, when more than `count` (a repeated read). */
  followingCount?: number;
  libraryDefaults: ChannelBehaviourDefaults | null | undefined;
  exportSettings?: BuildExportSettings;
}): ReadTransmitNote | null {
  const buildDefault = args.exportSettings?.defaultForbidTransmit;
  const libraryForbids = libraryBehaviourDefaults(args.libraryDefaults).forbidTransmit;
  const receiveOnly = buildDefault ? buildDefault === 'forbid' : libraryForbids;
  // Receive only is worth repeating on a read that changed nothing; the rest is not.
  const count = receiveOnly ? (args.followingCount ?? args.count) : args.count;
  if (count === 0) return null;
  const one = count === 1;
  const them = one ? 'it' : 'them';
  const stored = `${count} ${one ? 'channel' : 'channels'} that can transmit on the radio ${one ? 'is' : 'are'} set to Default for transmit.`;
  if (buildDefault === 'forbid') {
    return {
      message: `${stored} This build is set to RX only, so it makes ${them} receive only. To transmit, set Allow TX on the channel or change the build.`,
      receiveOnly: true,
    };
  }
  if (receiveOnly) {
    return {
      message: `${stored} Your library default is RX only, so ${one ? 'it is' : 'they are'} receive only. To transmit, set Allow TX on the channel or change the library default.`,
      receiveOnly: true,
    };
  }
  const transmits = one ? 'It still transmits' : 'They still transmit';
  if (buildDefault === 'allow') {
    const elsewhere = libraryForbids
      ? ` Your library default is RX only, so ${one ? 'it is' : 'they are'} receive only in a build without that setting.`
      : '';
    return {
      message: `${stored} ${transmits} in this build, which is set to Allow TX.${elsewhere}`,
      receiveOnly: false,
    };
  }
  return {
    message: `${stored} ${transmits}, unless you set the library or a build to RX only.`,
    receiveOnly: false,
  };
}
