/**
 * Whose settings a load sends, and what they change in the radio. Three cases: the build's own, or what the radio has,
 * or the defaults for a radio that has none that are good.
 */
import {
  TRANSMIT_RANGES_LABEL,
  defaultRadioSettings,
  mhzText,
  rangesText,
  settingField,
  settingLines,
  widerThanDefaults,
  type RadioSettings,
  type TransmitRange,
} from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import { decodeSettings, encodeSettings, type UnknownSettings } from './blocks.ts';

export interface SettingChange {
  what: string;
  /** `null` when the radio has no good settings to compare with. */
  from: string | null;
  to: string;
}

export interface SettingsPlan {
  source: 'build' | 'radio' | 'defaults';
  /** What is sent. */
  settings: RadioSettings;
  /** Every difference from what the radio holds, transmit ranges first. All of them for a radio with no good settings. */
  changes: SettingChange[];
  /** The transmit ranges sent that reach outside the ones Studio starts with. */
  wider: TransmitRange[];
}

const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');

/** One line for each thing in the radio's settings that Studio doesn't know. */
export function unknownSettingsText(unknown: UnknownSettings): string[] {
  return [
    ...unknown.values.map(
      ({ name, stored }) => `${settingField(name).label}: ${oddValue(name, stored)}`,
    ),
    ...unknown.ranges.map((r) => `${TRANSMIT_RANGES_LABEL}: ${oddRange(r)}`),
    ...(unknown.spare.length > 0
      ? [`Bytes without a known meaning: ${spareText(unknown.spare)}`]
      : []),
  ];
}
const oddValue = (name: keyof RadioSettings['values'], stored: number) => {
  const field = settingField(name);
  return `unknown value ${stored}, which counts as ${field.text(defaultRadioSettings().values[name])}`;
};
const oddRange = ({ lowHz, highHz }: TransmitRange) =>
  `${mhzText(lowHz)} to ${mhzText(highHz)} MHz, which isn’t a range and doesn’t count`;
const spareText = (spare: UnknownSettings['spare']) =>
  spare.map(({ at, stored }) => `${hex(stored)} at ${hex(at)}`).join(', ');

function changesFrom(
  kept: NonNullable<ReturnType<typeof decodeSettings>>,
  settings: RadioSettings,
  bytes: Uint8Array,
): SettingChange[] {
  const { unknown } = kept;
  const now = new Map(settingLines(kept.settings).map(({ what, text }) => [what, text]));
  if (unknown.ranges.length > 0) {
    const good = kept.settings.transmitRanges;
    const all = [...(good.length > 0 ? [rangesText(good)] : []), ...unknown.ranges.map(oddRange)];
    now.set(TRANSMIT_RANGES_LABEL, all.join('; '));
  }
  for (const { name, stored } of unknown.values) {
    now.set(settingField(name).label, oddValue(name, stored));
  }
  const changes = settingLines(settings)
    .map(({ what, text }) => ({ what, from: now.get(what)!, to: text }))
    .filter(({ from, to }) => from !== to);
  const spare = unknown.spare.filter(({ at, stored }) => bytes[at] !== stored);
  if (spare.length > 0) {
    changes.push({ what: 'Bytes without a known meaning', from: spareText(spare), to: '0' });
  }
  return changes;
}

/**
 * `ours` is the radio's memory when it holds our firmware's records, and `null` when nothing in it may be used. The
 * build's settings make a new block, spare bytes 0. The radio's own keep theirs.
 */
export function planSettings(
  build: RadioSettings | undefined,
  ours: Uint8Array | null,
): { plan: SettingsPlan; bytes: Uint8Array } {
  const kept = ours && decodeSettings(ours);
  const settings = build ?? kept?.settings ?? defaultRadioSettings();
  const { bytes, rounded } = encodeSettings(settings, build ? undefined : kept?.raw);
  // The page takes only ranges on the step, so what Review shows is what is stored.
  if (rounded.length > 0) throw new RangeError('A transmit range isn’t on the radio’s step');
  return {
    plan: {
      source: build ? 'build' : kept ? 'radio' : 'defaults',
      settings,
      changes: kept
        ? changesFrom(kept, settings, bytes)
        : settingLines(settings).map(({ what, text }) => ({ what, from: null, to: text })),
      wider: widerThanDefaults(settings.transmitRanges),
    },
    bytes,
  };
}
