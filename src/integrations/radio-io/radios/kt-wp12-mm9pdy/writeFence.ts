/**
 * Hard interlock on what Studio may send to a KT-WP12 with the MM9PDY firmware. Every frame passes here, in the one
 * function that writes to the pipe. It does not rely on the radio refusing anything.
 */
import { RadioInterlockError, adviseRadioError } from '../../kit/errors.ts';
import { crc32Ieee } from '../../kit/checksums.ts';
import { COMMAND } from './commands.ts';
import {
  FORMAT_MAJOR,
  IMAGE_SIZE,
  OWN_AREA,
  PAGE_SIZE,
  SETTINGS_SIZE,
  TABLE_PAGE_ADDRESSES,
  u32,
} from './layout.ts';

export const WRITE_FENCE_KEY = 'kt-wp12-mm9pdy-write-fence';
const TABLE_PAGES: ReadonlySet<number> = new Set(TABLE_PAGE_ADDRESSES);

function refuse(why: string): never {
  throw adviseRadioError(
    new RadioInterlockError(
      `Studio refused to send this to the KT-WP12: ${why}. It was not sent.`,
      WRITE_FENCE_KEY,
    ),
    { retry: 'none' },
  );
}

/** Throws unless `type` is one of the commands Studio uses and `payload` is one it may carry. */
export function assertCommandAllowed(type: number, payload: Uint8Array): void {
  const hasLength = (n: number) => {
    if (payload.length !== n) refuse(`command ${type.toString(16)} must carry ${n} bytes`);
  };
  switch (type) {
    case COMMAND.HELLO:
    case COMMAND.END:
      return hasLength(0);
    case COMMAND.READ: {
      hasLength(3);
      const at = (payload[0]! << 8) | payload[1]!;
      const length = payload[2]!;
      if (length < 1 || length > PAGE_SIZE || at + length > IMAGE_SIZE) {
        refuse('that read is outside the memory');
      }
      return;
    }
    case COMMAND.BEGIN:
      hasLength(1);
      if (payload[0]! > 1) refuse('that load has unknown flags');
      return;
    case COMMAND.WRITE: {
      hasLength(2 + PAGE_SIZE);
      const at = (payload[0]! << 8) | payload[1]!;
      if (!TABLE_PAGES.has(at)) {
        refuse(
          `0x${at.toString(16).toUpperCase().padStart(4, '0')} is not a page of the channel, zone, FM or DTMF tables. ` +
            'Calibration, identity and factory data are never written',
        );
      }
      return;
    }
    case COMMAND.SETTINGS:
      hasLength(SETTINGS_SIZE);
      if (
        payload[0] !== 'S'.charCodeAt(0) ||
        payload[1] !== FORMAT_MAJOR ||
        payload[2] !== 0 ||
        payload[3] !== 0 ||
        crc32Ieee(payload.subarray(0, SETTINGS_SIZE - 4)) !== u32(payload, SETTINGS_SIZE - 4)
      ) {
        refuse('that is not a good settings block');
      }
      return;
    case COMMAND.COMMIT:
      return hasLength(24);
    case COMMAND.RESTORE: {
      hasLength(2 + PAGE_SIZE);
      const at = (payload[0]! << 8) | payload[1]!;
      if (at % PAGE_SIZE !== 0 || at + PAGE_SIZE > OWN_AREA.start) {
        refuse(
          `0x${at.toString(16).toUpperCase().padStart(4, '0')} is not a page a restore may write. ` +
            'Calibration, identity and factory data are never written',
        );
      }
      return;
    }
    case COMMAND.SEAL:
      return hasLength(4);
    default:
      refuse(`command ${type.toString(16)} is not one Studio uses`);
  }
}
