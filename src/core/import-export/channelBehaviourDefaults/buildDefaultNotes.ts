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

export interface OutputChoice {
  group:
    | 'behaviour'
    | 'unused'
    | 'settings'
    | 'inclusion'
    | 'omitted'
    | 'scan'
    | 'power'
    | 'squelch'
    | 'read'
    | 'layout'
    | 'expansion';
  label: string;
  field: string;
  before: string;
  after: string;
  source: string;
  entityId?: string;
}

export interface ChannelBehaviourSummary {
  choices?: OutputChoice[];
  channelLabels?: ReadonlyMap<string, string>;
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
  const choices: OutputChoice[] = [];
  const names = {
    transmit: 'Transmit permission',
    txPermit: 'TX permit',
    talkerAlias: 'Talker alias',
    analogSquelch: 'Analog squelch',
  };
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

    const kept: BuildDefaultExportWarning['kept'] = [];
    const changed: BehaviourChannel[] = [];
    for (const channel of channels.values()) {
      const resolved = resolveField(field, context, channel);
      if (!resolved) continue;
      if (resolved.layer === 'channel' || (written && value !== libraryDefault)) {
        const own = resolved.layer === 'channel';
        const before = own ? VALUE_LABELS[value]! : state.libraryValue;
        const after = VALUE_LABELS[resolved.value]!;
        choices.push({
          group: written ? 'behaviour' : 'unused',
          label: channelDisplayLabel(channel),
          entityId: channel.id,
          field: names[field],
          before,
          after,
          source: !written
            ? 'Channel · saved, unused on this output'
            : own
              ? (field === 'talkerAlias'
                  ? 'DMR profile'
                  : field === 'analogSquelch'
                    ? 'Analogue profile'
                    : 'Channel') +
                (before === after ? ' · same as ' : ' · overrides ') +
                layer +
                ' default' +
                (layer === 'build' ? ' · library ' + state.libraryValue : '')
              : 'Build default · channel follows Default',
        });
      }
      if (!written) continue;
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
    if (layer === 'build') {
      const active = written && state.applicable > 0;
      if (active) buildDefaults++;
      choices.push({
        group: active ? 'behaviour' : 'unused',
        label: 'Build default',
        field: names[field],
        before: state.libraryValue,
        after: VALUE_LABELS[value]!,
        source: !active
          ? 'Saved, unused on this output'
          : state.sameAsLibrary
            ? 'Same as library default'
            : 'Replaces library default',
      });
    }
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
    choices,
    channelLabels: new Map(args.channels.map((c) => [c.id, channelDisplayLabel(c)])),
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
  newlyDefault: number;
  alreadyDefault: number;
  receiveOnly: boolean;
  source: 'build' | 'library';
  libraryForbids: boolean;
}

/** A repeat Read only calls out channels still made receive only by a default. */
export function readTransmitNote(args: {
  count: number;
  followingCount?: number;
  libraryDefaults: ChannelBehaviourDefaults | null | undefined;
  exportSettings?: BuildExportSettings;
}): ReadTransmitNote | null {
  const context = buildChannelBehaviourContext(args.libraryDefaults, args.exportSettings);
  const { value, layer } = resolveForbidTransmitWithLayer({ forbidTransmit: 'default' }, context);
  const receiveOnly = value === 'forbid';
  const alreadyDefault = receiveOnly ? Math.max(0, (args.followingCount ?? 0) - args.count) : 0;
  if (!args.count && !alreadyDefault) return null;
  return {
    newlyDefault: args.count,
    alreadyDefault,
    receiveOnly,
    source: layer === 'build' ? 'build' : 'library',
    libraryForbids: libraryBehaviourDefaults(args.libraryDefaults).forbidTransmit,
  };
}
