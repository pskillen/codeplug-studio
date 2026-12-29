/**
 * A contact's scope: the modes a numeric record is for, or the one system (RadioFoundry
 * docs/spec/codeplug-native.md 2.1). Byte 0x15 is the scope and byte 0x16 ties it to the record.
 * It chooses names and filters lists on the radio and never changes who a call goes to. Call
 * types 0-2 only: an M17 record keeps its address in the two bytes.
 */

import { NXDN_ALL_CALL_ID, NXDN_ID_MAX } from '@core/domain/validation.ts';
import { ALL_CALL_DMR_ID } from './layout.ts';
import {
  crc32,
  firstSettingsEntry,
  readRadioFoundrySettingsArea,
  type SettingsArea,
} from './settingsArea.ts';

/** Scope bits, one per mode. */
export const CONTACT_SCOPE_BITS = { dmr: 0x01, p25: 0x02, nxdn: 0x04 } as const;
export type ContactScopeMode = keyof typeof CONTACT_SCOPE_BITS;

/** ID ranges the radio accepts as a talk target (nxdn-codeplug.md 2, p25-codeplug.md 2). */
export const RADIOFOUNDRY_TALK_TARGET_RANGE = {
  nxdn: { label: 'NXDN', group: NXDN_ALL_CALL_ID, unit: NXDN_ID_MAX },
  p25: { label: 'P25', group: 0xffff, unit: 0xfffffe },
} as const;

/**
 * Whether a record of this mode can hold the number. The writer drops a row that cannot, so the
 * reader takes a mode from a scope only when it can.
 */
export function contactNumberFits(mode: ContactScopeMode, isGroup: boolean, id: number): boolean {
  if (!Number.isInteger(id)) return false;
  if (mode === 'dmr') return id >= 0 && id <= ALL_CALL_DMR_ID;
  const range = RADIOFOUNDRY_TALK_TARGET_RANGE[mode];
  return id >= 1 && id <= (isGroup ? range.group : range.unit);
}

/** A talk group's number in one mode: P25 and NXDN call everyone with 65535, not the DMR all call. */
export function contactGroupNumber(mode: ContactScopeMode, id: number): number {
  return mode !== 'dmr' && id === ALL_CALL_DMR_ID ? 0xffff : id;
}

/** Every mode. It means the same as no scope, so a writer stores 0. */
const SCOPE_ALL = 0x07;
/** `SCOPE_SYSTEM + n` is system n. */
const SCOPE_SYSTEM = 0x40;
const SCOPE_SYSTEM_LAST = 0xf7;
const SYSTEM_KEY = 0x0100;
const SYSTEM_HEADER_SIZE = 28;

const TYPE_OFFSET = 0x14;
const SCOPE_OFFSET = 0x15;
const CHECK_OFFSET = 0x16;
const CALL_TYPE_MAX = 2;

/** The type of system n, or null when there is no such system. */
export type SystemTypeLookup = (system: number) => number | null;

/** The low byte of zlib's CRC-32 over the ID, the call type and the scope, as stored. */
function scopeCheck(record: Uint8Array): number {
  return crc32(record.subarray(0x10, CHECK_OFFSET)) & 0xff;
}

/** Stamp a numeric record with the modes it is for. No mode, or all three, is stored as none. */
export function writeContactScope(record: Uint8Array, modes: Iterable<ContactScopeMode>): void {
  if ((record[TYPE_OFFSET] ?? 0xff) > CALL_TYPE_MAX) return;
  let scope = 0;
  for (const mode of modes) scope |= CONTACT_SCOPE_BITS[mode];
  if (scope === SCOPE_ALL) scope = 0;
  record[SCOPE_OFFSET] = scope;
  record[CHECK_OFFSET] = scope === 0 ? 0 : scopeCheck(record);
}

/** The systems in a settings area. An area that is not valid has none. */
export function settingsSystemTypes(sector: Uint8Array): SystemTypeLookup {
  const area: SettingsArea = readRadioFoundrySettingsArea(sector);
  return (system) => {
    const value = firstSettingsEntry(area, SYSTEM_KEY + system)?.value;
    if (!value || value.length < SYSTEM_HEADER_SIZE) return null;
    const type = value[0]!;
    return type === 0 || type === 0xff ? null : type;
  };
}

/**
 * The scope byte of a record that counts, else 0: none stored, a reserved value, a check that
 * does not match, or a system that does not exist.
 */
export function readContactScope(record: Uint8Array, systemType: SystemTypeLookup): number {
  if ((record[TYPE_OFFSET] ?? 0xff) > CALL_TYPE_MAX) return 0;
  const scope = record[SCOPE_OFFSET]!;
  const isModes = scope >= 1 && scope <= SCOPE_ALL;
  const isSystem = scope >= SCOPE_SYSTEM && scope <= SCOPE_SYSTEM_LAST;
  if ((!isModes && !isSystem) || record[CHECK_OFFSET] !== scopeCheck(record)) return 0;
  if (isSystem && systemType(scope - SCOPE_SYSTEM) == null) return 0;
  return scope;
}

export function isSystemScope(scope: number): boolean {
  return scope >= SCOPE_SYSTEM && scope <= SCOPE_SYSTEM_LAST;
}

/**
 * The modes a scope is for, a system scope its system's. Empty means every mode: no scope, all
 * three bits, or a system of a type whose mode is not known.
 */
export function contactScopeModes(scope: number, systemType: SystemTypeLookup): ContactScopeMode[] {
  if (isSystemScope(scope)) {
    const type = systemType(scope - SCOPE_SYSTEM);
    if (type === 1 || type === 5) return ['dmr'];
    if (type === 3) return ['p25'];
    if (type === 4) return ['nxdn'];
    return [];
  }
  if (scope === SCOPE_ALL) return [];
  return (['dmr', 'p25', 'nxdn'] as const).filter((mode) => scope & CONTACT_SCOPE_BITS[mode]);
}
