import type {
  FirmwareRadioLayoutQuestion,
  RadioInfoAnswers,
  RadioLayoutAnswer,
} from '../../../firmware/types.ts';
import { decodeUv5rMiniRadioReport, uv5rMiniLayoutFromReport } from './radioReport.ts';
import {
  UV5RMINI_NO_BUILD_FOR_RADIO,
  UV5RMINI_RADIO_INFO_REFUSAL,
  uv5rMiniStockBase,
  UV5RMINI_STOCK_BASES,
  type Uv5rMiniStockBase,
} from './stockBases.ts';

export { UV5RMINI_NO_BUILD_FOR_RADIO, UV5RMINI_RADIO_INFO_REFUSAL };

/** The pick for a line whose value isn't listed. */
export const UV5RMINI_RADIO_INFO_OTHER = 'Other';

/** `v0.27`, `V 0.27` and `0.27` all read as `V0.27`. */
export function normaliseRadioInfoLine(line: string): string {
  const s = line.replace(/\s+/g, '').toUpperCase();
  if (s === '') return '';
  return s.startsWith('V') ? s : `V${s}`;
}

export const UV5RMINI_SUFFIX_NOT_SUPPORTED =
  "Studio doesn't support this radio's suffix; nothing was sent.";

export function uv5rMiniAnswerOptions(rows: readonly Uv5rMiniStockBase[] = UV5RMINI_STOCK_BASES) {
  const options = (values: string[]) => [...new Set(values), UV5RMINI_RADIO_INFO_OTHER];
  return {
    suffix: options(rows.map((b) => b.suffix)),
    hardware: options(rows.map((b) => b.hardware)),
    firmware: options(rows.map((b) => b.firmware)),
  };
}

const ANSWER_OPTIONS = uv5rMiniAnswerOptions();
export const UV5RMINI_SUFFIX_OPTIONS = ANSWER_OPTIONS.suffix;
export const UV5RMINI_HARDWARE_OPTIONS = ANSWER_OPTIONS.hardware;

/** The variant a base is for: its suffix (`nrf`, `nrfb`). NRF and NRFB radios get separate builds. */
export function uv5rMiniVariantOfBase(base: string): string | undefined {
  return /^(nrfb?)-/.exec(base)?.[1];
}

/** Shown with the question: only a registered tuple can proceed. */
export const UV5RMINI_RADIO_INFO_WARNING =
  'Pick the suffix, Firmware and Hardware lines the radio shows. Unsupported combinations stop the update.';

export function uv5rMiniLayoutFromRadioInfo(
  answers: RadioInfoAnswers,
  rows: readonly Uv5rMiniStockBase[] = UV5RMINI_STOCK_BASES,
): RadioLayoutAnswer {
  const hardware = normaliseRadioInfoLine(answers.hardware);
  const suffix = (answers.suffix ?? '').replace(/\s+/g, '').toUpperCase();
  const firmware = normaliseRadioInfoLine(answers.firmware);
  if (hardware === '' || suffix === '' || firmware === '') return { kind: 'incomplete' };
  if (!rows.some((b) => b.hardware === hardware)) {
    return { kind: 'refused', message: UV5RMINI_RADIO_INFO_REFUSAL };
  }
  if (!rows.some((b) => b.suffix === suffix))
    return { kind: 'refused', message: UV5RMINI_SUFFIX_NOT_SUPPORTED };
  const stock = uv5rMiniStockBase(suffix, firmware, hardware, rows);
  if (!stock) return { kind: 'refused', message: UV5RMINI_NO_BUILD_FOR_RADIO(suffix, firmware) };
  return { kind: 'layout', layout: stock.layout, codeBase: stock.base };
}

/** Where the Firmware and Hardware lines are. */
export const UV5RMINI_RADIO_INFO_HELP = 'From Radio Info (MENU → Radio Info).';

/** Where the suffix is: not on Radio Info, only on a start-up screen shown for about a second. */
export const UV5RMINI_SUFFIX_HELP =
  'Not on Radio Info. Switch the radio off, then hold 8 while switching it on: for about a second it shows 5RMINI NRF or 5RMINI NRFB, then boots normally. Repeat it, or film the screen with your phone, if you miss it.';

export const UV5RMINI_RADIO_LAYOUT_QUESTION: FirmwareRadioLayoutQuestion = {
  intro:
    'Each UV-5R Mini firmware gets its own releases. On a stock radio, enter all three details.',
  steps: [
    'Pick the Firmware and Hardware lines from the Radio Info screen (MENU → Radio Info).',
    'Pick the suffix from the start-up screen, as described under it.',
  ],
  firmwareOptions: ANSWER_OPTIONS.firmware,
  firmwareLabel: 'Radio Info: Firmware',
  hardwareLabel: 'Radio Info: Hardware',
  suffixLabel: 'Suffix',
  hardwareHelp: UV5RMINI_RADIO_INFO_HELP,
  suffixHelp: UV5RMINI_SUFFIX_HELP,
  suffixOptions: UV5RMINI_SUFFIX_OPTIONS,
  hardwareOptions: UV5RMINI_HARDWARE_OPTIONS,
  warning: UV5RMINI_RADIO_INFO_WARNING,
  resolve: uv5rMiniLayoutFromRadioInfo,
  report: {
    intro:
      "Each UV-5R Mini firmware gets its own releases. Studio reads the radio to find out your radio's firmware, so it offers only the releases built for it. The read writes nothing.",
    steps: [
      'Switch the radio on normally (not in update mode) and connect the programming cable.',
      "Choose Read the radio and pick the cable's port.",
    ],
    resolve: (bytes) => uv5rMiniLayoutFromReport(decodeUv5rMiniRadioReport(bytes)),
  },
};
