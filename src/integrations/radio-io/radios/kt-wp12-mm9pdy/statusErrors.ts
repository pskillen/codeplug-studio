/** The status byte of an answer as a typed error with a message for the user. */
import { COMMAND } from './commands.ts';
import {
  RadioNoResponseError,
  RadioProtocolError,
  adviseRadioError,
  type RadioRetryAdvice,
  type RadioSentState,
} from '../../kit/errors.ts';

export const STATUS = {
  DONE: 0,
  BUSY: 1,
  WRONG_LENGTH: 2,
  ADDRESS_NOT_ALLOWED: 3,
  NO_SESSION: 4,
  NO_LOAD_BEGUN: 5,
  MEMORY_NOT_OURS: 6,
  CRC_DIFFERS: 7,
  INVALID_DATA: 8,
  REFUSED: 9,
  ASKING: 10,
  SUPPLY_LOW: 11,
  MEMORY_FAULT: 12,
  WRONG_ORDER: 13,
  CALIBRATION_BLANK: 14,
  NOT_READY: 15,
} as const;

const TEXT: Record<number, { message: string; retry: RadioRetryAdvice }> = {
  [STATUS.BUSY]: {
    message: 'The radio stayed busy. Wait a few seconds, then try again.',
    retry: 'reconnect',
  },
  [STATUS.WRONG_LENGTH]: {
    message: 'The radio didn’t accept the length of a command. This is a fault in Studio.',
    retry: 'none',
  },
  [STATUS.ADDRESS_NOT_ALLOWED]: {
    message: 'The radio didn’t allow that memory address. This is a fault in Studio.',
    retry: 'none',
  },
  [STATUS.NO_SESSION]: {
    message: 'The connection to the radio lapsed. Connect again.',
    retry: 'reconnect',
  },
  [STATUS.NO_LOAD_BEGUN]: {
    message: 'The radio has forgotten that a load began. Start the load again.',
    retry: 'reconnect',
  },
  [STATUS.MEMORY_NOT_OURS]: {
    message: 'The radio’s memory holds no complete MM9PDY codeplug.',
    retry: 'none',
  },
  [STATUS.CRC_DIFFERS]: {
    message: 'What the radio stored differs from what Studio sent.',
    retry: 'reconnect',
  },
  [STATUS.INVALID_DATA]: {
    message: 'The radio didn’t accept the data. This is a fault in Studio.',
    retry: 'none',
  },
  [STATUS.REFUSED]: { message: 'This was refused at the radio.', retry: 'none' },
  [STATUS.ASKING]: {
    message:
      'The radio asked a question and nobody answered it. Look at its screen, then try again.',
    retry: 'reconnect',
  },
  [STATUS.SUPPLY_LOW]: {
    message:
      'The radio’s supply voltage is too low to write safely. Check its power supply, then try again.',
    retry: 'reconnect',
  },
  [STATUS.MEMORY_FAULT]: {
    message:
      'The radio can’t use its memory: it doesn’t answer, or doesn’t keep what is written to it.',
    retry: 'reconnect',
  },
  [STATUS.WRONG_ORDER]: {
    message: 'The radio got pages in the wrong order. This is a fault in Studio.',
    retry: 'none',
  },
  [STATUS.CALIBRATION_BLANK]: { message: 'The radio’s calibration is blank.', retry: 'none' },
  [STATUS.NOT_READY]: {
    message:
      'The radio isn’t ready: it is switched off, or still starting. Switch it on, then try again.',
    retry: 'reconnect',
  },
};

const NO_AGREEMENT = 'either somebody said no, or nobody answered in time';

/** Where a status means something else to the user than after another command. */
const TEXT_FOR: Record<number, typeof TEXT> = {
  [COMMAND.RESTORE]: {
    [STATUS.REFUSED]: {
      message: `The restore wasn’t agreed at the radio: ${NO_AGREEMENT}.`,
      retry: 'reconnect',
    },
  },
  [COMMAND.SEAL]: {
    [STATUS.MEMORY_NOT_OURS]: {
      message:
        'The radio’s memory holds no complete MM9PDY codeplug, so it can’t remember that transmitting is allowed. Write a codeplug to it first.',
      retry: 'none',
    },
    [STATUS.CRC_DIFFERS]: {
      message:
        'This radio’s calibration has changed since that backup was made, so Studio won’t allow transmitting on it.',
      retry: 'none',
    },
    [STATUS.REFUSED]: {
      message: `Transmitting wasn’t agreed at the radio: ${NO_AGREEMENT}.`,
      retry: 'reconnect',
    },
    [STATUS.CALIBRATION_BLANK]: {
      message: 'The radio’s calibration is blank, so it can’t be allowed to transmit.',
      retry: 'none',
    },
  },
};

export class RadioStatusError extends RadioProtocolError {
  constructor(
    readonly status: number,
    readonly command: number,
    message: string,
  ) {
    super(message);
    this.name = 'RadioStatusError';
  }
}

export function statusError(
  status: number,
  command: number,
  sent: RadioSentState,
): RadioStatusError {
  const known = TEXT_FOR[command]?.[status] ?? TEXT[status];
  return adviseRadioError(
    new RadioStatusError(
      status,
      command,
      known?.message ?? `The radio answered with status ${status}, which this Studio doesn’t know.`,
    ),
    { retry: known?.retry ?? 'none', sent },
  );
}

/** Nothing on the line answered HELLO. Studio can't tell which of these it is, so it names them all. */
export function noHelloError(): RadioNoResponseError {
  return adviseRadioError(
    new RadioNoResponseError(
      'The radio didn’t answer as a KT-WP12 with the MM9PDY firmware. It may be running the stock firmware, be switched off, or have the cable out. If it runs the stock firmware, pick the stock KT-WP12 instead.',
    ),
    { retry: 'reconnect', sent: 'nothing-sent' },
  );
}

export function wentSilentError(sent: RadioSentState): RadioNoResponseError {
  return adviseRadioError(
    new RadioNoResponseError(
      'The radio stopped answering. Check that it is switched on and the cable is in, then try again.',
    ),
    { retry: 'reconnect', sent },
  );
}
