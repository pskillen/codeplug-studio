/** Cable protocol v1: the commands Studio uses, and the fields of the HELLO answer. */
import { decodeText } from './layout.ts';

/** Firmware updates exist in the protocol, are not here, and are refused by the fence. */
export const COMMAND = {
  HELLO: 0x01,
  READ: 0x10,
  BEGIN: 0x11,
  WRITE: 0x12,
  SETTINGS: 0x13,
  COMMIT: 0x14,
  /** One page of a backup. The first one asks at the radio. */
  RESTORE: 0x15,
  /** Asks at the radio whether it may transmit on its calibration. */
  SEAL: 0x16,
  END: 0x17,
} as const;

export const PROTOCOL_VERSION = 1;
const HELLO_ANSWER_LENGTH = 42;

export const MEMORY_STATES = [
  'closed',
  'being-read',
  'good',
  'blank',
  'unknown',
  'other-version',
  'half-loaded',
  'no-answer',
] as const;
export type MemoryState = (typeof MEMORY_STATES)[number];

export interface RadioHello {
  firmware: string;
  formatMajor: number;
  formatMinor: number;
  memory: MemoryState;
  loadBegun: boolean;
  /** Only while the memory is good. */
  calibration: { seal: 'none' | 'good' | 'differs' | 'blank'; crc: number } | null;
  /** Only while the memory is good or half loaded. */
  loaded: { title: string; writtenAt: number } | null;
}

const SEALS = ['none', 'good', 'differs', 'blank'] as const;

/** Decode the answer to HELLO, status byte included. `null` when it is not one of protocol version 1. */
export function decodeHello(answer: Uint8Array): RadioHello | null {
  if (answer.length < HELLO_ANSWER_LENGTH || answer[1] !== PROTOCOL_VERSION) return null;
  const view = new DataView(answer.buffer, answer.byteOffset, answer.byteLength);
  const memory = MEMORY_STATES[answer[7]!];
  if (!memory) return null;
  const good = memory === 'good';
  return {
    firmware: `${answer[2]}.${answer[3]}.${answer[4]}`,
    formatMajor: answer[5]!,
    formatMinor: answer[6]!,
    memory,
    loadBegun: answer[8] === 1,
    calibration: good ? { seal: SEALS[answer[9]!] ?? 'none', crc: view.getUint32(10) } : null,
    loaded:
      good || memory === 'half-loaded'
        ? { title: decodeText(answer.subarray(22, 38)) ?? '', writtenAt: view.getUint32(38) }
        : null,
  };
}
