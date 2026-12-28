/**
 * Hard interlock on RESTORE and SEAL: a saved backup goes only to the radio it came from. The radio has no serial
 * number, but the memory from 3100 up belongs to it alone, so all of that is read in the session at hand and compared
 * with the file's. The function that sends the frame checks it (`link.ts`).
 */
import { RadioInterlockError, adviseRadioError } from '../../kit/errors.ts';
import { CALIBRATION, OWN_AREA, isOneValue, sameBytes } from './layout.ts';
import { assertMayReplace } from './safetyBackup.ts';
import { SavedBackup } from './savedBackup.ts';

export const OWN_RADIO_INTERLOCK_KEY = 'kt-wp12-mm9pdy-own-radio';

function refuse(why: string): never {
  throw adviseRadioError(
    new RadioInterlockError(`${why} Studio sent nothing.`, OWN_RADIO_INTERLOCK_KEY),
    { retry: 'none' },
  );
}

/** What was read from 3100 up since the session was last opened. */
export class OwnAreaRead {
  readonly #bytes = new Uint8Array(OWN_AREA.end - OWN_AREA.start);
  readonly #seen = new Uint8Array(OWN_AREA.end - OWN_AREA.start);

  forget(): void {
    this.#seen.fill(0);
  }

  note(at: number, bytes: Uint8Array): void {
    bytes.forEach((value, i) => {
      const to = at + i - OWN_AREA.start;
      if (to < 0 || to >= this.#bytes.length) return;
      this.#bytes[to] = value;
      this.#seen[to] = 1;
    });
  }

  /** `null` until every byte has been read. */
  get area(): Uint8Array | null {
    return this.#seen.every((v) => v === 1) ? this.#bytes.slice() : null;
  }
}

/** Throws unless `file` is a checked backup and came from the radio that `read` was read from. */
export function assertOwnRadio(file: unknown, read: OwnAreaRead): asserts file is SavedBackup {
  if (!(file instanceof SavedBackup)) refuse('There is no checked backup file to go by.');
  const { area } = read;
  if (!area) {
    refuse('Studio hasn’t read the part of this radio that says which radio it is.');
  }
  const from = CALIBRATION.start - OWN_AREA.start;
  if (
    isOneValue(area) ||
    isOneValue(area.subarray(from, from + CALIBRATION.end - CALIBRATION.start))
  ) {
    refuse(
      'This radio’s calibration is blank, so Studio can’t tell whether the backup is this radio’s.',
    );
  }
  if (file.hasSameOwnArea(area)) return;
  refuse(
    file.hasSameCalibration(area)
      ? 'The identity or factory data in this backup doesn’t match this radio: either the backup came from another radio, or that part of this radio has changed since it was made. Studio won’t restore it here, or allow transmitting on it.'
      : 'This backup doesn’t match this radio: either it came from another radio, or this radio’s calibration has changed since it was made. Studio won’t restore it here, or allow transmitting on it.',
  );
}

/** For the function that sends the frame: one page of `file`, to the radio it came from, over a memory saved first. */
export function assertMayRestore(
  { file, replaces }: { file: unknown; replaces: unknown },
  read: OwnAreaRead,
  connection: object,
  payload: Uint8Array,
): void {
  assertOwnRadio(file, read);
  assertMayReplace(replaces, connection, 'restore');
  if (!sameBytes(payload.subarray(2), file.page((payload[0]! << 8) | payload[1]!))) {
    refuse('That page isn’t what the backup holds.');
  }
}

/** For the function that sends the frame: the checksum has to be the file's own. */
export function assertMaySeal(file: unknown, read: OwnAreaRead, payload: Uint8Array): void {
  assertOwnRadio(file, read);
  if (new DataView(payload.buffer, payload.byteOffset).getUint32(0) !== file.calibrationCrc) {
    refuse('That checksum isn’t the one of the calibration in the backup.');
  }
}
