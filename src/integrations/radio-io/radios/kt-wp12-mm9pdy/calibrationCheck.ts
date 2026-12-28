/**
 * Whether the radio transmits, as far as its calibration check goes, in words for the user. One place for all screens.
 * What to do about a check not done is the app's to say (`ktWp12Mm9pdyCalibrationText.ts`): not every site offers it.
 */
import type { RadioHello } from './commands.ts';

export type CalibrationCheckState = 'good' | 'none' | 'differs' | 'blank' | 'no-codeplug';

export interface CalibrationCheck {
  state: CalibrationCheckState;
  /** A few words, for a badge or a row. */
  label: string;
  text: string;
}

/** Goes with every text that says where the radio may transmit: Studio knows its transmit ranges only. */
export const OWN_BAND_LIMITS =
  'The radio also keeps to its own band limits, and answers “Out of range” outside them.';

const CHECKS: Record<CalibrationCheckState, Omit<CalibrationCheck, 'state'>> = {
  good: {
    label: 'Good: transmitting is allowed',
    text: `The radio’s calibration is the one that was checked, so it may transmit in its transmit ranges. ${OWN_BAND_LIMITS}`,
  },
  none: {
    label: 'Not done: the radio won’t transmit',
    text: 'The radio won’t transmit until its calibration has been checked.',
  },
  differs: {
    label: 'Differs: the radio won’t transmit',
    text: 'The radio won’t transmit: its calibration isn’t the one that was checked. Something has changed it since.',
  },
  blank: {
    label: 'Blank: the radio won’t transmit',
    text: 'The radio won’t transmit: its calibration is blank.',
  },
  'no-codeplug': {
    label: 'Not known: the radio won’t transmit',
    text: 'The radio holds no complete MM9PDY codeplug. Until it does, it won’t transmit, and it doesn’t say how its calibration check stands.',
  },
};

export function calibrationCheck(hello: RadioHello): CalibrationCheck {
  const state = hello.calibration?.seal ?? 'no-codeplug';
  return { state, ...CHECKS[state] };
}
