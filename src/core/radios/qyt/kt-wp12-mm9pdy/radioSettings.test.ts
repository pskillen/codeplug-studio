import { describe, expect, it } from 'vitest';
import {
  KT_WP12_MM9PDY_BANDS_MHZ as BANDS,
  KT_WP12_MM9PDY_SETTING_LIMITS as SETTING_LIMITS,
} from './limits.ts';
import {
  SETTING_FIELDS,
  defaultRadioSettings,
  isSettingValue,
  mhzText,
  parseMhz,
  settingField,
  settingLines,
  startLineProblem,
  transmitRangeProblem,
  widerThanDefaults,
} from './radioSettings.ts';

const range = (low: number, high: number) => ({
  lowHz: parseMhz(String(low))!,
  highHz: parseMhz(String(high))!,
});

describe('the settings', () => {
  it('has one field for each, with only values the radio takes', () => {
    expect(SETTING_FIELDS.map((f) => f.name).sort()).toEqual(Object.keys(SETTING_LIMITS).sort());
    for (const { name, choices } of SETTING_FIELDS) {
      expect(new Set(choices).size).toBe(choices.length);
      expect(choices).toContain(SETTING_LIMITS[name].def);
      for (const value of choices)
        expect(isSettingValue(name, value), `${name} ${value}`).toBe(true);
    }
  });

  it.each([
    ['transmitTimeout', 1, '10 s'],
    ['transmitTimeout', 18, '3 min'],
    ['transmitTimeout', 60, '10 min'],
    ['transmitTimeout', 7, '70 s'],
    ['toneBurst', 0, '1750 Hz'],
    ['toneBurst', 1, '1000 Hz'],
    ['toneBurst', 2, '1450 Hz'],
    ['toneBurst', 3, '2100 Hz'],
    ['monitorHold', 20, '2 s'],
    ['scanWait', 5, '0.5 s'],
    ['scanMode', 0, 'Timed'],
    ['scanMode', 1, 'Wait'],
    ['scanMode', 2, 'Stay'],
    ['scanListen', 60, '60 s'],
    ['tailSquelch', 0, 'Off'],
    ['beep', 1, 'On'],
    ['autoKeyLock', 0, 'Off'],
    ['autoKeyLock', 60, '5 min'],
    ['backlight', 8, '8'],
    ['backlightTime', 0, 'Always on'],
    ['backlightTime', 6, '30 s'],
    ['powerOn', 0, 'As it was left'],
    ['powerOn', 1, 'Always start'],
    ['powerOn', 2, 'Wait for the power button'],
  ] as const)('says what %s %i means', (name, value, text) => {
    expect(settingField(name).text(value)).toBe(text);
  });

  it('starts from the defaults, transmit ranges first', () => {
    expect(settingLines(defaultRadioSettings())).toEqual([
      { what: 'Transmit ranges', text: '144 to 146 MHz and 430 to 440 MHz' },
      { what: 'Time-out', text: '3 min' },
      { what: 'Tone burst', text: '1750 Hz' },
      { what: 'Monitor hold', text: '2 s' },
      { what: 'Tail squelch', text: 'On' },
      { what: 'Scan mode', text: 'Wait' },
      { what: 'Scan time, in Wait', text: '3 s' },
      { what: 'Scan time, in Timed', text: '5 s' },
      { what: 'Beeps', text: 'On' },
      { what: 'Auto lock', text: 'Off' },
      { what: 'Light level', text: '8' },
      { what: 'Light time', text: '30 s' },
      { what: 'Power-on', text: 'As it was left' },
      { what: 'Start-up text, line 1', text: 'Empty' },
      { what: 'Start-up text, line 2', text: 'Empty' },
    ]);
  });
});

describe('a transmit range', () => {
  const step = 0.0000625;
  it.each<readonly [number, number]>([
    ...Object.values(BANDS).map((b) => [b.min, b.max] as const),
    [BANDS.vhf.min + step, BANDS.vhf.max - step],
    [BANDS.uhf.max - step, BANDS.uhf.max],
    [144, 146],
  ])('may go from %d to %d', (low, high) => {
    expect(transmitRangeProblem(range(low, high))).toBeNull();
  });

  it.each([
    [BANDS.vhf.min - step, 146, /134 to 174 MHz or 400 to 500 MHz/],
    [144, BANDS.vhf.max + step, /The radio works on/],
    [BANDS.uhf.min - step, 440, /The radio works on/],
    [430, BANDS.uhf.max + step, /The radio works on/],
    [146, 144, /start has to be below the end/],
    [145, 145, /start has to be below the end/],
    [174, 400, /one band/],
    [144.00001, 146, /144\.00001 isn’t on the radio’s 62\.5 Hz step. The nearest is 144\./],
    [144, 145.99999, /62\.5 Hz step/],
    [144.0000125, 146, /62\.5 Hz step/],
  ])('may not go from %d to %d', (low, high, why) => {
    expect(transmitRangeProblem(range(low, high))).toMatch(why);
  });

  it('is wider than the defaults only when it reaches outside them', () => {
    const inside = [range(144, 146), range(430, 440), range(144.5, 145)];
    const outside = [
      range(144 - step, 146),
      range(144, 146 + step),
      range(134, 174),
      range(440, 441),
    ];
    expect(widerThanDefaults([...inside, ...outside])).toEqual(outside);
  });

  it.each([
    ['144', 144_000_000],
    [' 145,5 ', 145_500_000],
    ['145.0000625', 145_000_062.5],
    ['144.', 144_000_000],
    ['', null],
    ['2m', null],
    ['-144', null],
    ['1e3', null],
    ['.', null],
  ])('reads %j', (text, hz) => {
    expect(parseMhz(text)).toBe(hz);
    if (hz) expect(parseMhz(mhzText(hz))).toBe(hz);
  });
});

it.each([
  ['', null],
  ['MM9PDY ~ 73!', null],
  ['1234567890123456', null],
  ['12345678901234567', /At most 16/],
  ['Größe', /plain letters/],
  ['73 📻', /plain letters/],
])('a start-up line %j', (text, why) => {
  if (why) expect(startLineProblem(text)).toMatch(why);
  else expect(startLineProblem(text)).toBeNull();
});
