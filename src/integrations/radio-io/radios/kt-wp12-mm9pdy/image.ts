/** Decode a whole 16 KB image of memory format 1.0. Never changes the image it is given. */
import { KT_WP12_MM9PDY_LIMITS as LIMITS } from '@core/radios/qyt/kt-wp12-mm9pdy/limits.ts';
import type { RadioSettings } from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import { crc32Ieee } from '../../kit/checksums.ts';
import {
  decodeHeader,
  decodeJournal,
  decodeRadioPage,
  decodeSettings,
  decodeWorkingState,
  type MemoryHeader,
  type RadioPage,
  type WorkingState,
} from './blocks.ts';
import {
  ADDRESS,
  CHANNEL_SIZE,
  DTMF_SIZE,
  FM_PRESET_SIZE,
  IMAGE_SIZE,
  OWN_AREA,
  TABLE_SPANS,
  ZONE_SIZE,
  isBlank,
} from './layout.ts';
import {
  decodeChannel,
  decodeDtmf,
  decodeFmPreset,
  decodeZone,
  type ChannelRecord,
  type DecodedRecord,
  type DtmfRecord,
  type FmPresetRecord,
  type ZoneRecord,
} from './records.ts';

/** Used records by 1-based number, and the numbers of the damaged ones. */
export interface RecordTable<T> {
  records: Map<number, T>;
  damaged: { number: number; reason: string }[];
}
export interface DecodedMemory {
  header: MemoryHeader;
  channels: RecordTable<ChannelRecord>;
  zones: RecordTable<ZoneRecord>;
  fmPresets: RecordTable<FmPresetRecord>;
  dtmf: RecordTable<DtmfRecord>;
  /** `null`: neither copy is good, so the radio refuses to transmit. */
  settings: RadioSettings | null;
  radioPage: RadioPage | null;
  workingState: WorkingState | null;
  /** An unfinished edit in the journal was applied. */
  journalApplied: boolean;
}

/** The memory isn't a codeplug this Studio reads. `message` says why, in words for the user. */
export class ForeignMemoryError extends Error {
  constructor(
    readonly reason: 'not-ours' | 'half-loaded' | 'other-version',
    message: string,
  ) {
    super(message);
    this.name = 'ForeignMemoryError';
  }
}

export function decodeTable<T>(
  image: Uint8Array,
  start: number,
  size: number,
  count: number,
  decode: (index: number, raw: Uint8Array) => DecodedRecord<T>,
): RecordTable<T> {
  const table: RecordTable<T> = { records: new Map(), damaged: [] };
  for (let i = 0; i < count; i++) {
    const got = decode(i, image.subarray(start + i * size, start + (i + 1) * size));
    if (got.state === 'ok') table.records.set(i + 1, got.value);
    else if (got.state === 'damaged') table.damaged.push({ number: i + 1, reason: got.reason });
  }
  return table;
}

/** The image with an unfinished edit in its journal put in its place: a copy, or the same bytes when there is none. */
export function withJournalApplied(stored: Uint8Array): Uint8Array {
  const journal = decodeJournal(stored);
  if (!journal) return stored;
  const image = stored.slice();
  image.set(journal.page, journal.address);
  return image;
}

/** Throws {@link ForeignMemoryError} when there is no codeplug to decode; a backup of the image is still good. */
export function decodeMemory(stored: Uint8Array): DecodedMemory {
  if (stored.length !== IMAGE_SIZE) {
    throw new RangeError(`Expected ${IMAGE_SIZE} bytes of memory, got ${stored.length}`);
  }
  const head = decodeHeader(stored);
  if (head.state === 'other-version') {
    throw new ForeignMemoryError(
      'other-version',
      'This radio’s memory is in a version of the MM9PDY format that this Studio doesn’t know. Update Studio, then read it again.',
    );
  }
  if (head.state === 'none') {
    throw new ForeignMemoryError(
      'not-ours',
      'This radio has no MM9PDY codeplug yet: its memory is empty, damaged, or still holds the stock firmware’s channels. You can still save a backup of it.',
    );
  }
  if (!head.header.complete) {
    throw new ForeignMemoryError(
      'half-loaded',
      'The last load to this radio stopped before it was finished, so its channels aren’t complete. You can still save a backup of it.',
    );
  }
  const image = withJournalApplied(stored);
  return {
    header: head.header,
    channels: decodeTable(image, ADDRESS.CHANNELS, CHANNEL_SIZE, LIMITS.CHANNEL_MAX, (index, raw) =>
      decodeChannel(index, raw, head.header.nameLength),
    ),
    zones: decodeTable(image, ADDRESS.ZONES, ZONE_SIZE, LIMITS.ZONE_MAX, decodeZone),
    fmPresets: decodeTable(
      image,
      ADDRESS.FM_PRESETS,
      FM_PRESET_SIZE,
      LIMITS.FM_PRESET_MAX,
      decodeFmPreset,
    ),
    dtmf: decodeTable(image, ADDRESS.DTMF, DTMF_SIZE, LIMITS.DTMF_MEMORY_MAX, decodeDtmf),
    settings: decodeSettings(image)?.settings ?? null,
    radioPage: decodeRadioPage(image),
    workingState: decodeWorkingState(image),
    journalApplied: image !== stored,
  };
}

/** What a whole image is to the MM9PDY firmware, by the same header rules as the radio's. */
export function memoryStateOf(
  image: Uint8Array,
): 'good' | 'half-loaded' | 'other-version' | 'blank' | 'unknown' {
  const head = decodeHeader(image);
  if (head.state === 'ok') return head.header.complete ? 'good' : 'half-loaded';
  if (head.state === 'other-version') return 'other-version';
  // What is above belongs to the radio, and is there whatever the codeplug memory holds.
  return isBlank(image.subarray(0, OWN_AREA.start)) ? 'blank' : 'unknown';
}

/** The CRC-32 a COMMIT carries: over the two table spans, one after the other. */
export function tablesCrc(image: Uint8Array): number {
  const total = TABLE_SPANS.reduce((sum, s) => sum + s.end - s.start, 0);
  const joined = new Uint8Array(total);
  let at = 0;
  for (const { start, end } of TABLE_SPANS) {
    joined.set(image.subarray(start, end), at);
    at += end - start;
  }
  return crc32Ieee(joined);
}
