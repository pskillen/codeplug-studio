import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RadioHello } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/commands.ts';
import {
  calibrationCheck,
  type CalibrationCheckState,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/calibrationCheck.ts';
import { setDeveloperMode } from '@integrations/preferences/developerMode.ts';
import { calibrationCheckText } from './ktWp12Mm9pdyCalibrationText.ts';

const STATES: CalibrationCheckState[] = ['good', 'none', 'differs', 'blank', 'no-codeplug'];
const check = (seal: CalibrationCheckState) =>
  calibrationCheck({
    calibration: seal === 'no-codeplug' ? null : { seal },
  } as unknown as RadioHello);
const POINTER = /Allow transmitting|Backup \/ Restore/;

afterEach(() => {
  setDeveloperMode(false);
  vi.unstubAllGlobals();
});

describe('calibrationCheckText', () => {
  it.each(STATES)('%s: points to Allow transmitting only for a check not done', (state) => {
    vi.stubGlobal('__BUILD_ENV__', 'staging');
    const text = calibrationCheckText(check(state));
    expect(text.startsWith(check(state).text)).toBe(true);
    expect(POINTER.test(text)).toBe(state === 'none');
  });

  it.each(STATES)('%s: points nowhere on production, where that is hidden', (state) => {
    vi.stubGlobal('__BUILD_ENV__', 'prod');
    expect(calibrationCheckText(check(state))).toBe(check(state).text);
    expect(calibrationCheckText(check(state), 'Other words.')).toBe('Other words.');
    // Read into library shows the adapter's own words.
    expect(check(state).text).not.toMatch(POINTER);
  });

  it('points there on production in developer mode, which shows it', () => {
    vi.stubGlobal('__BUILD_ENV__', 'prod');
    setDeveloperMode(true);
    expect(calibrationCheckText(check('none'))).toMatch(POINTER);
  });
});
