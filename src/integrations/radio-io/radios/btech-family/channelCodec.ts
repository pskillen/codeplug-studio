/**
 * KT-WP12 channel and name records. Cite: CHIRP btech.py `COLOR9900_MEM_FORMAT` l. 5576, `get_memory` / `set_memory`
 * (name trim l. 814, empty slot l. 992). Layout table: docs/reference/radios/qyt/kt-wp12/channel-record.md.
 */
import type { MemoryMap } from '../../types.ts';
import type { RadioChannelDto, RadioTone } from '../../radioChannelDto.ts';
import type { BtechLayout } from './layout.ts';
import { decodeBtechTone, encodeBtechTone } from './dcsTable.ts';

export const BTECH_WIDE_BIT = 0x40;
export const BTECH_ADD_BIT = 0x04;
export const BTECH_POWER_MASK = 0x03;

const EMPTY_BYTE = 0xff;
/** Power percent at or above this encodes as High. */
const HIGH_POWER_FROM = 60;

function bytesOf(image: MemoryMap | Uint8Array): Uint8Array {
  return image instanceof Uint8Array ? image : image.bytes;
}

/** 10 Hz units as 8 BCD digits, least-significant digit pair first. */
export function encodeBtechFreq(hz: number): Uint8Array {
  const units = Math.round(hz / 10);
  if (!Number.isFinite(units) || units < 0 || units > 99_999_999) {
    throw new RangeError(`Frequency ${hz} Hz does not fit the KT-WP12 record`);
  }
  const digits = String(units).padStart(8, '0');
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    const pair = digits.slice(6 - 2 * i, 8 - 2 * i);
    out[i] = (Number(pair[0]) << 4) | Number(pair[1]);
  }
  return out;
}

export function isBtechFreqReadable(bytes: Uint8Array): boolean {
  for (let i = 0; i < 4; i++) {
    if (bytes[i] >> 4 > 9 || (bytes[i] & 0x0f) > 9) return false;
  }
  return true;
}

export function decodeBtechFreq(bytes: Uint8Array): number {
  let units = 0;
  for (let i = 3; i >= 0; i--) units = units * 100 + (bytes[i] >> 4) * 10 + (bytes[i] & 0x0f);
  return units * 10;
}

function isTxInhibit(record: Uint8Array): boolean {
  return record[4] === 0xff && record[5] === 0xff && record[6] === 0xff && record[7] === 0xff;
}

function isEmptyRecord(record: Uint8Array): boolean {
  return record[0] === EMPTY_BYTE;
}

function emptyDto(slotIndex: number): RadioChannelDto {
  return {
    slotIndex,
    empty: true,
    wireName: '',
    rxHz: 0,
    txHz: 0,
    rxTone: { kind: 'none' },
    txTone: { kind: 'none' },
    powerPercent: null,
    bandwidth: 'FM',
  };
}

function decodeName(layout: BtechLayout, name: Uint8Array): string {
  let end = layout.nameLength;
  while (end > 0 && name[end - 1] === EMPTY_BYTE) end--;
  let out = '';
  for (let i = 0; i < end; i++) {
    out += name[i] === EMPTY_BYTE ? ' ' : String.fromCharCode(name[i]);
  }
  return out.replace(/ +$/, '');
}

function normaliseName(layout: BtechLayout, wireName: string): string {
  let out = '';
  for (const ch of wireName) {
    const code = ch.codePointAt(0) ?? 0x20;
    out += code >= 0x20 && code <= 0x7e ? ch : ' ';
  }
  return out.replace(/ +$/, '').slice(0, layout.nameLength).replace(/ +$/, '');
}

function toneOf(record: Uint8Array, at: number): RadioTone {
  return decodeBtechTone(record[at] | (record[at + 1] << 8));
}

function powerPercentFromBits(layout: BtechLayout, bits: number): number | null {
  return layout.powerLevels[bits]?.percent ?? null;
}

export function decodeBtechChannel(
  layout: BtechLayout,
  record: Uint8Array,
  name: Uint8Array,
  slotIndex: number,
): RadioChannelDto {
  if (isEmptyRecord(record) || !isBtechFreqReadable(record)) return emptyDto(slotIndex);
  const rxHz = decodeBtechFreq(record.subarray(0, 4));
  const rxOnly = isTxInhibit(record);
  const txHz =
    rxOnly || !isBtechFreqReadable(record.subarray(4, 8))
      ? rxHz
      : decodeBtechFreq(record.subarray(4, 8));
  return {
    slotIndex,
    empty: false,
    wireName: decodeName(layout, name),
    rxHz,
    txHz,
    rxTone: toneOf(record, 8),
    txTone: toneOf(record, 10),
    powerPercent: powerPercentFromBits(layout, record[14] & BTECH_POWER_MASK),
    bandwidth: record[15] & BTECH_WIDE_BIT ? 'NFM' : 'FM',
    scanAdd: (record[15] & BTECH_ADD_BIT) !== 0,
    ...(rxOnly ? { rxOnly: true } : {}),
  };
}

export function encodeBtechChannelFresh(
  layout: BtechLayout,
  dto: RadioChannelDto,
): { record: Uint8Array; name: Uint8Array } {
  const record = new Uint8Array(layout.channelRecordSize);
  record.set(encodeBtechFreq(dto.rxHz), 0);
  if (dto.rxOnly) record.set([0xff, 0xff, 0xff, 0xff], 4);
  else record.set(encodeBtechFreq(dto.txHz > 0 ? dto.txHz : dto.rxHz), 4);
  const rx = encodeBtechTone(dto.rxTone);
  const tx = encodeBtechTone(dto.txTone);
  record[8] = rx & 0xff;
  record[9] = rx >> 8;
  record[10] = tx & 0xff;
  record[11] = tx >> 8;
  record[14] = dto.powerPercent !== null && dto.powerPercent < HIGH_POWER_FROM ? 1 : 0;
  record[15] = (dto.bandwidth === 'NFM' ? BTECH_WIDE_BIT : 0) | (dto.scanAdd ? BTECH_ADD_BIT : 0);

  const name = new Uint8Array(layout.nameStride).fill(EMPTY_BYTE);
  const text = normaliseName(layout, dto.wireName);
  for (let i = 0; i < text.length; i++) name[i] = text.charCodeAt(i);
  return { record, name };
}

/** Slot N is record N (CHIRP memory N). Record 0 is outside Studio's slots and is never read or written here. */
function recordAt(layout: BtechLayout, bytes: Uint8Array, i: number): Uint8Array {
  const o = i * layout.channelRecordSize;
  return bytes.subarray(o, o + layout.channelRecordSize);
}
function nameAt(layout: BtechLayout, bytes: Uint8Array, i: number): Uint8Array {
  const o = layout.namesOffset + i * layout.nameStride;
  return bytes.subarray(o, o + layout.nameStride);
}

export function decodeBtechChannels(
  layout: BtechLayout,
  image: MemoryMap | Uint8Array,
): RadioChannelDto[] {
  const bytes = bytesOf(image);
  const out: RadioChannelDto[] = [];
  for (let slot = 1; slot <= layout.channelCount; slot++) {
    out.push(
      decodeBtechChannel(layout, recordAt(layout, bytes, slot), nameAt(layout, bytes, slot), slot),
    );
  }
  return out;
}

/** Slots (slot N = record N) that hold a live record whose frequency digits cannot be read. */
export function listUnreadableBtechSlots(
  layout: BtechLayout,
  image: MemoryMap | Uint8Array,
): number[] {
  const bytes = bytesOf(image);
  const out: number[] = [];
  for (let slot = 1; slot <= layout.channelCount; slot++) {
    const rec = recordAt(layout, bytes, slot);
    if (!isEmptyRecord(rec) && !isBtechFreqReadable(rec)) out.push(slot);
  }
  return out;
}

function sameTone(a: RadioTone, b: RadioTone): boolean {
  return encodeSafe(a) === encodeSafe(b);
}
function encodeSafe(t: RadioTone): number {
  try {
    return encodeBtechTone(t);
  } catch {
    return -1;
  }
}

/** True when every modelled field of `dto` decodes the same as the prior record. */
function sameModelled(layout: BtechLayout, prior: RadioChannelDto, dto: RadioChannelDto): boolean {
  if (prior.empty) return false;
  const rxOnly = dto.rxOnly === true;
  const power = dto.powerPercent === null ? null : dto.powerPercent >= HIGH_POWER_FROM ? 100 : 20;
  return (
    Math.round(prior.rxHz / 10) === Math.round(dto.rxHz / 10) &&
    (prior.rxOnly === true) === rxOnly &&
    (rxOnly ||
      Math.round(prior.txHz / 10) === Math.round((dto.txHz > 0 ? dto.txHz : dto.rxHz) / 10)) &&
    sameTone(prior.rxTone, dto.rxTone) &&
    sameTone(prior.txTone, dto.txTone) &&
    prior.powerPercent === power &&
    prior.bandwidth === dto.bandwidth &&
    (prior.scanAdd === true) === (dto.scanAdd === true) &&
    prior.wireName === normaliseName(layout, dto.wireName)
  );
}

/**
 * Write the channels into the image (mutates). Record 0 is left exactly as read. Every slot 1..channelCount is rewritten: an unlisted slot becomes empty unless it
 * already was; a listed slot that decodes the same as the prior keeps both records exactly as read; any other listed
 * slot gets a fresh record and name. Only the record and name areas change.
 */
export function encodeBtechChannelsIntoImage(
  layout: BtechLayout,
  image: MemoryMap | Uint8Array,
  channels: readonly RadioChannelDto[],
): void {
  const bytes = bytesOf(image);
  const bySlot = new Map<number, RadioChannelDto>();
  for (const ch of channels) {
    if (!Number.isInteger(ch.slotIndex) || ch.slotIndex < 1 || ch.slotIndex > layout.channelCount) {
      throw new RangeError(`Slot ${ch.slotIndex} is outside 1-${layout.channelCount}`);
    }
    if (!ch.empty) bySlot.set(ch.slotIndex, ch);
  }
  for (let slot = 1; slot <= layout.channelCount; slot++) {
    const rec = recordAt(layout, bytes, slot);
    const nm = nameAt(layout, bytes, slot);
    const dto = bySlot.get(slot);
    if (!dto) {
      if (!isEmptyRecord(rec)) {
        rec.fill(EMPTY_BYTE);
        nm.fill(EMPTY_BYTE);
      }
      continue;
    }
    const prior = decodeBtechChannel(layout, rec, nm, slot);
    if (sameModelled(layout, prior, dto)) continue;
    const fresh = encodeBtechChannelFresh(layout, dto);
    rec.set(fresh.record);
    nm.set(fresh.name);
  }
}
