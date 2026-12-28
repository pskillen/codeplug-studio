import type { ChannelBehaviourSummary } from '@core/import-export/channelBehaviourDefaults/buildDefaultNotes.ts';
import type {
  BuildDefaultExportWarning,
  BuildDefaultField,
} from '@core/import-export/exportWarning.ts';

const fields: Record<BuildDefaultField, string> = {
  transmit: 'Transmit permission',
  txPermit: 'TX permit',
  talkerAlias: 'Talker alias',
  analogSquelch: 'Analog squelch',
};

export function quantity(count: number, noun: string) {
  return count + ' ' + noun + (count === 1 ? '' : 's');
}

export function settingsSummary({
  channelCount,
  buildDefaults,
  overrideChannels,
}: ChannelBehaviourSummary) {
  if (!channelCount) return 'No channels in this build.';
  if (!buildDefaults && !overrideChannels) return 'No channel behaviour overrides for this output.';
  return (
    quantity(buildDefaults, 'active build default') +
    ' · ' +
    quantity(overrideChannels, 'channel') +
    ' with overrides'
  );
}

export function transmitException(count: number) {
  return quantity(count, 'channel') + ' still ' + (count === 1 ? 'allows' : 'allow') + ' TX';
}

export function behaviourCopy(note: BuildDefaultExportWarning) {
  const { field, buildValue: value, libraryValue, source, kept, changedCount: count } = note;
  const own = kept.length;
  const setting = source === 'library' ? 'library default' : 'build default';
  const label = fields[field];
  const change = count
    ? quantity(count, 'channel') +
      ' on Default ' +
      (count === 1 ? 'uses ' : 'use ') +
      value +
      ' here. The library default is ' +
      libraryValue +
      '.'
    : null;
  if (note.severity === 'problem')
    return {
      title: transmitException(own),
      reason:
        (source === 'library'
          ? 'This build uses the library default of RX only.'
          : 'The build default is RX only.') +
        ' ' +
        (own === 1 ? 'This channel has its' : 'These channels have their') +
        ' own Allow TX setting.',
      change,
    };
  const title = count
    ? quantity(count, 'channel') +
      (count === 1 ? ' uses ' : ' use ') +
      value +
      (field === 'transmit'
        ? ' in this build'
        : ' for ' + (field === 'txPermit' ? 'TX permit' : label.toLowerCase()))
    : label + ' · ' + value + ' from the ' + setting;
  const reason = count
    ? (count === 1 ? 'Its' : 'Their') +
      ' setting is Default. The build default is ' +
      value +
      '. The library default is ' +
      libraryValue +
      '.'
    : null;
  return { title, reason, change: null };
}
