/**
 * QYT KT-WP12 with the MM9PDY firmware: its radio settings as a person sees them. Labels are those of the radio's own
 * menu. Values are the radio's stored numbers, so nothing is lost between a radio, a build and a load.
 * Docs: docs/reference/radios/qyt/kt-wp12-mm9pdy/settings.md.
 */
import {
  KT_WP12_MM9PDY_BANDS_MHZ as BANDS_MHZ,
  KT_WP12_MM9PDY_DEFAULT_TX_RANGES_MHZ as DEFAULT_TX_RANGES_MHZ,
  KT_WP12_MM9PDY_FREQUENCY_STEP_HZ as STEP_HZ,
  KT_WP12_MM9PDY_LIMITS as LIMITS,
  KT_WP12_MM9PDY_SETTING_LIMITS as SETTING_LIMITS,
} from './limits.ts';

export type SettingName = keyof typeof SETTING_LIMITS;
export type SettingValues = Record<SettingName, number>;

/** Where the radio may transmit, both ends included. */
export interface TransmitRange {
  lowHz: number;
  highHz: number;
}

/** Everything a settings block says. A build has all of it or none. */
export interface RadioSettings {
  values: SettingValues;
  /** None: the radio never transmits. */
  transmitRanges: TransmitRange[];
  startLines: [string, string];
}

export type SettingSection = 'transmit' | 'listening' | 'sound' | 'screen' | 'radio';

export const SETTING_SECTIONS: readonly { id: SettingSection; label: string }[] = [
  { id: 'transmit', label: 'Transmit' },
  { id: 'listening', label: 'Listening' },
  { id: 'sound', label: 'Sound and keys' },
  { id: 'screen', label: 'Screen' },
  { id: 'radio', label: 'Radio' },
];

export interface SettingField {
  name: SettingName;
  section: SettingSection;
  label: string;
  help: string;
  /** The values offered, in order. A radio may hold others inside its limits. */
  choices: readonly number[];
  text: (value: number) => string;
}

const seconds = (s: number) => (s < 60 || s % 60 !== 0 ? `${s} s` : `${s / 60} min`);
const upTo = (from: number, to: number, step = 1) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);
const whole = (name: SettingName, step = 1) =>
  upTo(SETTING_LIMITS[name].min, SETTING_LIMITS[name].max, step);
const onOff = (v: number) => (v === 1 ? 'On' : 'Off');
const oneOf = (names: readonly string[]) => (v: number) => names[v]!;
const tenths = (v: number) => `${v / 10} s`;

/** 5, 10, 15, 20, 30 s, 1, 2, 3 and 5 min, in the stored 5 s steps. */
const KEY_TIMES = [1, 2, 3, 4, 6, 12, 24, 36, 60] as const;

export const SETTING_FIELDS: readonly SettingField[] = [
  {
    name: 'transmitTimeout',
    section: 'transmit',
    label: 'Time-out',
    help: 'The longest you can transmit in one go. It can’t be switched off.',
    // Every 10 s up to a minute, then whole minutes.
    choices: [...upTo(1, 5), ...upTo(6, SETTING_LIMITS.transmitTimeout.max, 6)],
    text: (v) => seconds(v * 10),
  },
  {
    name: 'toneBurst',
    section: 'transmit',
    label: 'Tone burst',
    help: 'The tone sent to open a repeater that wants one.',
    choices: whole('toneBurst'),
    text: oneOf(['1750 Hz', '1000 Hz', '1450 Hz', '2100 Hz']),
  },
  {
    name: 'monitorHold',
    section: 'listening',
    label: 'Monitor hold',
    help: 'How long the radio stays on a VFO after a call, before it listens to the others again.',
    choices: whole('monitorHold', 5),
    text: tenths,
  },
  {
    name: 'tailSquelch',
    section: 'listening',
    label: 'Tail squelch',
    help: 'Cuts the burst of noise at the end of a call, for stations that send a tail tone.',
    choices: whole('tailSquelch'),
    text: onOff,
  },
  {
    name: 'scanMode',
    section: 'listening',
    label: 'Scan mode',
    help: 'On a call: Wait stays until it is over, Timed stays for a set time, Stay ends the scan there.',
    choices: [1, 0, 2],
    text: oneOf(['Timed', 'Wait', 'Stay']),
  },
  {
    name: 'scanWait',
    section: 'listening',
    label: 'Scan time, in Wait',
    help: 'How long the scan waits after the signal drops.',
    choices: whole('scanWait', 5),
    text: tenths,
  },
  {
    name: 'scanListen',
    section: 'listening',
    label: 'Scan time, in Timed',
    help: 'How long the scan listens to a call before it goes on.',
    choices: whole('scanListen'),
    text: (v) => `${v} s`,
  },
  {
    name: 'beep',
    section: 'sound',
    label: 'Beeps',
    help: 'The beeps when you press a key.',
    choices: whole('beep'),
    text: onOff,
  },
  {
    name: 'autoKeyLock',
    section: 'sound',
    label: 'Auto lock',
    help: 'Locks the keys this long after the last one.',
    choices: [0, ...KEY_TIMES],
    text: (v) => (v === 0 ? 'Off' : seconds(v * 5)),
  },
  {
    name: 'backlight',
    section: 'screen',
    label: 'Light level',
    help: 'How bright the screen is.',
    choices: whole('backlight'),
    text: String,
  },
  {
    name: 'backlightTime',
    section: 'screen',
    label: 'Light time',
    help: 'How long the screen stays lit after the last key.',
    choices: [...KEY_TIMES, 0],
    text: (v) => (v === 0 ? 'Always on' : seconds(v * 5)),
  },
  {
    name: 'powerOn',
    section: 'radio',
    label: 'Power-on',
    help: 'What the radio does when it gets power, for instance with the ignition.',
    choices: whole('powerOn'),
    text: oneOf(['As it was left', 'Always start', 'Wait for the power button']),
  },
];

export const TRANSMIT_RANGES_LABEL = 'Transmit ranges';
export const START_LINE_LABELS = ['Start-up text, line 1', 'Start-up text, line 2'] as const;

export const settingField = (name: SettingName): SettingField =>
  SETTING_FIELDS.find((f) => f.name === name)!;

export const isSettingValue = (name: SettingName, value: number): boolean =>
  Number.isInteger(value) && value >= SETTING_LIMITS[name].min && value <= SETTING_LIMITS[name].max;

export function defaultSettingValues(): SettingValues {
  return Object.fromEntries(
    Object.entries(SETTING_LIMITS).map(([name, { def }]) => [name, def]),
  ) as SettingValues;
}

const defaultRanges = (): TransmitRange[] =>
  DEFAULT_TX_RANGES_MHZ.map((r) => ({ lowHz: r.min * 1e6, highHz: r.max * 1e6 }));

export function defaultRadioSettings(): RadioSettings {
  return {
    values: defaultSettingValues(),
    transmitRanges: defaultRanges(),
    startLines: ['', ''],
  };
}

/** MHz without trailing noughts. A step is 62.5 Hz, so seven decimals hold every one. */
export const mhzText = (hz: number): string => String(Math.round(hz * 10) / 1e7);
export const rangeText = (r: TransmitRange): string =>
  `${mhzText(r.lowHz)} to ${mhzText(r.highHz)} MHz`;
export const rangesText = (ranges: readonly TransmitRange[]): string =>
  ranges.map(rangeText).join(' and ');
export const startLineText = (line: string): string => (line === '' ? 'Empty' : `“${line}”`);

/** Hz from a typed number of MHz, or `null` when it isn't one. A comma counts as a point. */
export function parseMhz(text: string): number | null {
  const clean = text.trim().replace(',', '.');
  return /^\d+(\.\d*)?$|^\.\d+$/.test(clean) ? Math.round(Number(clean) * 1e7) / 10 : null;
}

const bandOf = (hz: number) =>
  Object.values(BANDS_MHZ).find((b) => hz >= b.min * 1e6 && hz <= b.max * 1e6);
const bandsText = Object.values(BANDS_MHZ)
  .map((b) => `${b.min} to ${b.max} MHz`)
  .join(' or ');

/** Why a range can't be typed in like this, or `null`. Ranges may overlap: the radio transmits where any of them says so. */
export function transmitRangeProblem({ lowHz, highHz }: TransmitRange): string | null {
  const band = bandOf(lowHz);
  if (!band || !bandOf(highHz)) return `The radio works on ${bandsText}.`;
  if (lowHz >= highHz) return 'The start has to be below the end.';
  if (band !== bandOf(highHz)) return 'A range has to stay in one band. Make it two.';
  for (const hz of [lowHz, highHz]) {
    if (hz % STEP_HZ !== 0) {
      return `${mhzText(hz)} isn’t on the radio’s ${STEP_HZ} Hz step. The nearest is ${mhzText(Math.round(hz / STEP_HZ) * STEP_HZ)}.`;
    }
  }
  return null;
}

/** The ranges that reach outside the ones Studio starts with. */
export const widerThanDefaults = (ranges: readonly TransmitRange[]): TransmitRange[] =>
  ranges.filter((r) => !defaultRanges().some((d) => r.lowHz >= d.lowHz && r.highHz <= d.highHz));

/** Why the radio can't show this line, or `null`. */
export function startLineProblem(text: string): string | null {
  if (text.length > LIMITS.STARTUP_LINE_LENGTH) {
    return `At most ${LIMITS.STARTUP_LINE_LENGTH} characters.`;
  }
  return /^[\x20-\x7e]*$/.test(text)
    ? null
    : 'The radio has only plain letters, digits and signs: no accents, no emoji.';
}

/** Everything a set of settings says, in words: transmit ranges first, then the order of the page. */
export function settingLines(s: RadioSettings): { what: string; text: string }[] {
  return [
    {
      what: TRANSMIT_RANGES_LABEL,
      text: s.transmitRanges.length > 0 ? rangesText(s.transmitRanges) : 'None: never transmits',
    },
    ...SETTING_FIELDS.map((f) => ({ what: f.label, text: f.text(s.values[f.name]) })),
    ...s.startLines.map((line, i) => ({
      what: START_LINE_LABELS[i]!,
      text: startLineText(line),
    })),
  ];
}
