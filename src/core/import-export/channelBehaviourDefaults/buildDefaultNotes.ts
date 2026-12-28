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
  BehaviourChannel,
} from '@core/import-export/exportWarning.ts';
import { isRadioFoundryRadioIoProfileId } from '@core/import-export/formats/radiofoundry/profiles.ts';
import type { ChannelBehaviourDefaults } from '@core/models/channelBehaviourDefaults.ts';
import type { BuildExportSettings } from '@core/models/formatBuild.ts';
import type { Channel } from '@core/models/library.ts';
import { isNxdnOnlyChannel } from '../formats/anytone/nxdnOnlyChannels.ts';
import {
  buildChannelBehaviourContext,
  libraryBehaviourDefaults,
  resolveForbidTransmitWithLayer,
  resolveTxPermitWithLayer,
  resolveAnalogSquelchModeWithLayer,
  resolveSendTalkerAliasWithLayer,
  type ChannelBehaviourContext,
} from './resolve.ts';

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

function resolveField(
  field: BuildDefaultField,
  context: ChannelBehaviourContext,
  channel?: Channel,
) {
  switch (field) {
    case 'transmit':
      return resolveForbidTransmitWithLayer(channel ?? { forbidTransmit: 'default' }, context);
    case 'txPermit':
      return resolveTxPermitWithLayer(channel ?? { txPermit: 'default' }, context);
    case 'talkerAlias': {
      const profile = channel ? findDmrProfile(channel) : {};
      return profile && resolveSendTalkerAliasWithLayer(profile, context);
    }
    case 'analogSquelch': {
      const profile = channel ? findAnalogProfile(channel) : {};
      return profile && resolveAnalogSquelchModeWithLayer(profile, context);
    }
  }
}

export interface ChannelBehaviourSummary {
  channelCount: number;
  buildDefaults: number;
  overrideChannels: number;
}

export interface BehaviourFieldState {
  written: boolean;
  applicable: number;
  sameAsLibrary: boolean;
  libraryValue: string;
  agreed: BehaviourChannel[];
  note?: BuildDefaultExportWarning;
}

interface ReportInput {
  formatId: string;
  profileId: string;
  exportSettings: BuildExportSettings | undefined;
  libraryDefaults: ChannelBehaviourDefaults | null | undefined;
  channels: readonly Channel[];
}

/** Count distinct library channels, separately from notices. A matching override is still set. */
export function channelBehaviourReport(args: ReportInput) {
  const library = libraryBehaviourDefaults(args.libraryDefaults);
  const base = buildChannelBehaviourContext(library);
  const context = buildChannelBehaviourContext(library, args.exportSettings);
  const channels = new Map(
    args.channels
      .filter((c) => args.formatId !== 'anytone' || !isNxdnOnlyChannel(c))
      .map((c) => [c.id, c]),
  );
  const supported = channelBehaviourFieldsWritten(args.formatId, args.profileId);
  const overrides = new Set<string>();
  const fields = {} as Record<BuildDefaultField, BehaviourFieldState>;
  const notes: BuildDefaultExportWarning[] = [];
  let buildDefaults = 0;
  for (const field of FIELDS) {
    const { value, layer } = resolveField(field, context)!;
    const libraryDefault = resolveField(field, base)!.value;
    const written = supported.includes(field);
    const state: BehaviourFieldState = {
      written,
      sameAsLibrary: value === libraryDefault,
      applicable: 0,
      libraryValue: VALUE_LABELS[libraryDefault]!,
      agreed: [],
    };
    fields[field] = state;
    if (!written) continue;
    const kept: BuildDefaultExportWarning['kept'] = [];
    const changed: BehaviourChannel[] = [];
    for (const channel of channels.values()) {
      const resolved = resolveField(field, context, channel);
      if (!resolved) continue;
      state.applicable++;
      if (resolved.layer !== 'channel' && value === libraryDefault) continue;
      const row = {
        channelId: channel.id,
        label: channelDisplayLabel(channel),
        callsign: channel.callsign?.trim(),
        name: channel.name,
      };
      if (resolved.layer !== 'channel') changed.push(row);
      else {
        overrides.add(channel.id);
        if (resolved.value === value) state.agreed.push(row);
        else kept.push({ ...row, value: VALUE_LABELS[resolved.value]! });
      }
    }
    if (layer === 'build' && state.applicable > 0) buildDefaults++;
    if (!changed.length && !kept.length) continue;
    state.note = {
      kind: 'build_default',
      severity: field === 'transmit' && value === 'forbid' && kept.length > 0 ? 'problem' : 'info',
      field,
      source: layer === 'build' ? 'build' : 'library',
      buildValue: VALUE_LABELS[value]!,
      libraryValue: state.libraryValue,
      changed,
      changedCount: changed.length,
      kept,
    };
    notes.push(state.note);
  }
  const summary: ChannelBehaviourSummary = {
    channelCount: channels.size,
    buildDefaults,
    overrideChannels: overrides.size,
  };
  return { library, fields, notes, summary };
}

export function buildDefaultNotes(args: ReportInput): BuildDefaultExportWarning[] {
  return channelBehaviourReport(args).notes;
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
