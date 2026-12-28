/**
 * A backup file that may go back on the radio it came from. Only an archive that proves itself whole becomes one: a
 * full read of 16 KB that Studio made over a cable, every byte once, each part matching its checksum in the file.
 * Which radio it came from is settled against the radio itself (`restoreInterlock.ts`).
 */
import { crc32Ieee } from '../../kit/checksums.ts';
import { RadioBackupError } from '../../backup/types.ts';
import { parseRadioBackupZip, type ParsedRadioBackupZip } from '../../backup/parse.ts';
import { zipMemberChecksums } from '../../backup/zipChecksums.ts';
import { KT_WP12_MODEL_IDS } from '../btech-family/layout.ts';
import { memoryStateOf } from './image.ts';
import {
  CALIBRATION,
  IMAGE_SIZE,
  KT_WP12_MM9PDY_MODEL_ID,
  OWN_AREA,
  PAGE_SIZE,
  isOneValue,
  sameBytes,
} from './layout.ts';

/** The same hardware with either firmware. The stock type's backup is all 16 KB too. */
const FROM: ReadonlySet<string> = new Set([KT_WP12_MM9PDY_MODEL_ID, ...KT_WP12_MODEL_IDS]);
const BY_CABLE: ReadonlySet<string> = new Set(['web-serial', 'android-usb-serial']);

function unfit(why: string): never {
  throw new RadioBackupError(`Studio can’t use this file: ${why}`);
}

function wholeImage({ manifest, regions }: ParsedRadioBackupZip): Uint8Array {
  if (!FROM.has(manifest.radioModelId)) {
    unfit(`it is a backup of another kind of radio (${manifest.descriptorLabel}).`);
  }
  if (!BY_CABLE.has(manifest.capturedVia)) unfit('it wasn’t read from a radio over a cable.');
  if (manifest.coverage !== 'full-clone' || manifest.imageByteLength !== IMAGE_SIZE) {
    unfit('it doesn’t hold the radio’s whole memory.');
  }
  const image = new Uint8Array(IMAGE_SIZE);
  let next = 0;
  for (const region of [...manifest.regions].sort((a, b) => a.address - b.address)) {
    if (region.address !== next || next + region.byteLength > IMAGE_SIZE) {
      unfit('its parts don’t cover the radio’s memory exactly once.');
    }
    image.set(regions[region.id]!, next);
    next += region.byteLength;
  }
  if (next !== IMAGE_SIZE) unfit('its parts don’t cover the radio’s memory exactly once.');
  return image;
}

export class SavedBackup {
  readonly #image: Uint8Array;
  readonly capturedAt: string;
  /** Made with the stock KT-WP12 type, so the radio ran the stock firmware or something like it. */
  readonly fromStockType: boolean;

  /** Throws a {@link RadioBackupError} the user can read when the file doesn't qualify. */
  constructor(
    readonly fileName: string,
    zipBytes: Uint8Array,
  ) {
    const parsed = parseRadioBackupZip(zipBytes);
    const checksums = zipMemberChecksums(zipBytes);
    for (const { id, path } of parsed.manifest.regions) {
      if (!checksums || checksums.get(path) !== crc32Ieee(parsed.regions[id]!)) {
        unfit('it is damaged: a part of it doesn’t match its checksum.');
      }
    }
    const image = wholeImage(parsed);
    if (isOneValue(image.subarray(OWN_AREA.start, OWN_AREA.end))) {
      unfit(
        'the part that belongs to one radio is blank, so nothing says which radio it came from.',
      );
    }
    if (isOneValue(image.subarray(CALIBRATION.start, CALIBRATION.end))) {
      unfit('the calibration in it is blank.');
    }
    this.#image = image;
    this.capturedAt = parsed.manifest.capturedAt;
    this.fromStockType = parsed.manifest.radioModelId !== KT_WP12_MM9PDY_MODEL_ID;
  }

  /** A copy of all 16 KB. */
  get image(): Uint8Array {
    return this.#image.slice();
  }

  /** What its codeplug memory is to the MM9PDY firmware, whichever radio type made the backup. */
  get memory(): ReturnType<typeof memoryStateOf> {
    return memoryStateOf(this.#image);
  }

  /** What the radio is asked to approve: over the calibration in this file, never what a radio reports. */
  get calibrationCrc(): number {
    return crc32Ieee(this.#image.subarray(CALIBRATION.start, CALIBRATION.end));
  }

  page(at: number): Uint8Array {
    return this.#image.slice(at, at + PAGE_SIZE);
  }

  /** Whether `area` is byte for byte what this file has from 3100 up. */
  hasSameOwnArea(area: Uint8Array): boolean {
    return sameBytes(area, this.#image.subarray(OWN_AREA.start, OWN_AREA.end));
  }

  hasSameCalibration(area: Uint8Array): boolean {
    const from = CALIBRATION.start - OWN_AREA.start;
    return sameBytes(
      area.subarray(from, from + CALIBRATION.end - CALIBRATION.start),
      this.#image.subarray(CALIBRATION.start, CALIBRATION.end),
    );
  }
}
