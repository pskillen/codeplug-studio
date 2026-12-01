import type { DigitalContact } from '../models/library.ts';
import type { DigitalChannelMode } from '../models/libraryTypes.ts';
import { normalizeM17ContactCallsign, M17_CONTACT_CALLSIGN_ERROR } from './m17Address.ts';

/**
 * A digital contact is one station that can be called in one or more modes. Each numeric mode
 * has its own ID field (the registries differ); the callsign modes share `callsign`.
 *
 * | Mode             | Identity                    | Field       |
 * | ---------------- | --------------------------- | ----------- |
 * | DMR              | 24-bit ID                   | `digitalId` |
 * | P25              | unit ID 1-16777214          | `p25Id`     |
 * | NXDN             | unit ID 1-65519             | `nxdnId`    |
 * | M17, D-STAR, YSF | callsign                    | `callsign`  |
 * | TETRA            | number (no writer reads it) | `digitalId` |
 *
 * Everything that asks "is this contact of mode X" or "what is its ID in mode X" goes through
 * this module. A talk group still has one `mode`, so the predicates take either shape.
 */

/** The order `modes` is kept in, and the order chips and pills are shown in. */
export const DIGITAL_CONTACT_MODE_ORDER: readonly DigitalChannelMode[] = [
  'dmr',
  'dstar',
  'ysf',
  'p25',
  'nxdn',
  'm17',
  'tetra',
];

export const DMR_CONTACT_ID_MAX = 0xffffff;
export const P25_UNIT_ID_MAX = 0xfffffe;
export const NXDN_UNIT_ID_MAX = 65519;

/** A contact (`modes`), a talk group (`mode`), or a row written before either was set. */
export interface DigitalModeCarrier {
  mode?: DigitalChannelMode | null;
  modes?: readonly DigitalChannelMode[] | null;
}

type ContactIds = Pick<DigitalContact, 'digitalId' | 'p25Id' | 'nxdnId'>;

/** The modes of a contact or talk group. A row with neither field (older data) counts as DMR. */
export function entityModes(entity: DigitalModeCarrier): readonly DigitalChannelMode[] {
  if (entity.modes != null && entity.modes.length > 0) return entity.modes;
  return [entity.mode ?? 'dmr'];
}

export function entityHasMode(entity: DigitalModeCarrier, mode: DigitalChannelMode): boolean {
  return entityModes(entity).includes(mode);
}

export const contactModes: (contact: DigitalModeCarrier) => readonly DigitalChannelMode[] =
  entityModes;
export const contactHasMode: (contact: DigitalModeCarrier, mode: DigitalChannelMode) => boolean =
  entityHasMode;

/** No repeats, in `DIGITAL_CONTACT_MODE_ORDER`. */
export function normalizeContactModes(modes: readonly DigitalChannelMode[]): DigitalChannelMode[] {
  return DIGITAL_CONTACT_MODE_ORDER.filter((mode) => modes.includes(mode));
}

function modeUsesCallsign(mode: DigitalChannelMode): boolean {
  return mode === 'm17' || mode === 'dstar' || mode === 'ysf';
}

/** The contact's numeric ID in `mode`; 0 for a callsign mode or when the ID is not set. */
export function contactIdForMode(contact: ContactIds, mode: DigitalChannelMode): number {
  if (mode === 'p25') return contact.p25Id ?? 0;
  if (mode === 'nxdn') return contact.nxdnId ?? 0;
  if (modeUsesCallsign(mode)) return 0;
  return contact.digitalId;
}

/** The ID fields of a contact that has only `mode`, with `id` as that mode's ID. */
export function contactIdFieldsForMode(
  mode: DigitalChannelMode,
  id: number,
): Pick<DigitalContact, 'modes' | 'digitalId' | 'p25Id' | 'nxdnId'> {
  if (mode === 'p25') return { modes: [mode], digitalId: 0, p25Id: id };
  if (mode === 'nxdn') return { modes: [mode], digitalId: 0, nxdnId: id };
  if (modeUsesCallsign(mode)) return { modes: [mode], digitalId: 0 };
  return { modes: [mode], digitalId: id };
}

/**
 * A contact as one mode sees it, for a writer whose bank holds one mode: the same `id`, `mode`
 * set, `modes` cut to it and `digitalId` holding **that mode's** ID. Only for the export
 * boundary; never stored.
 */
export type DigitalContactModeView<T> = T & { mode: DigitalChannelMode };

export function contactAsMode<T extends ContactIds & DigitalModeCarrier>(
  contact: T,
  mode: DigitalChannelMode,
): DigitalContactModeView<T> {
  return { ...contact, mode, modes: [mode], digitalId: contactIdForMode(contact, mode) };
}

/**
 * Add a mode to a contact, with its numeric ID where the mode has one. The other modes and
 * their IDs are kept.
 */
export function contactWithMode<T extends ContactIds & { modes: DigitalChannelMode[] }>(
  contact: T,
  mode: DigitalChannelMode,
  id?: number,
): T {
  const next = { ...contact, modes: normalizeContactModes([...contact.modes, mode]) };
  if (id == null) return next;
  if (mode === 'p25') next.p25Id = id;
  else if (mode === 'nxdn') next.nxdnId = id;
  else if (!modeUsesCallsign(mode)) next.digitalId = id;
  return next;
}

/**
 * Clear the ID fields of modes the contact does not have, so a stale number is never written.
 * `digitalId` is shared by DMR and TETRA.
 */
export function clearUnusedContactIds<T extends ContactIds & { modes: DigitalChannelMode[] }>(
  contact: T,
): T {
  const next = { ...contact };
  if (!contact.modes.includes('dmr') && !contact.modes.includes('tetra')) next.digitalId = 0;
  if (!contact.modes.includes('p25')) delete next.p25Id;
  if (!contact.modes.includes('nxdn')) delete next.nxdnId;
  return next;
}

/**
 * One number to show for a contact where there is room for one (an RX list row): the DMR ID
 * when it has DMR, else the ID of its first numeric mode, else 0.
 */
export function contactPrimaryId(contact: ContactIds & DigitalModeCarrier): number {
  for (const mode of entityModes(contact)) {
    if (!modeUsesCallsign(mode)) return contactIdForMode(contact, mode);
  }
  return 0;
}

function inRange(id: number, max: number): boolean {
  return Number.isInteger(id) && id >= 1 && id <= max;
}

/** Range check for a contact's ID in one mode; `null` when it is fine or the mode has no number. */
export function validateContactIdForMode(mode: DigitalChannelMode, id: number): string | null {
  if (mode === 'dmr') {
    return inRange(id, DMR_CONTACT_ID_MAX) ? null : `DMR IDs are 1–${DMR_CONTACT_ID_MAX}`;
  }
  if (mode === 'p25') {
    return inRange(id, P25_UNIT_ID_MAX) ? null : `P25 unit IDs are 1–${P25_UNIT_ID_MAX}`;
  }
  if (mode === 'nxdn') {
    return inRange(id, NXDN_UNIT_ID_MAX) ? null : `NXDN IDs are 1–${NXDN_UNIT_ID_MAX}`;
  }
  return null;
}

/**
 * Every problem with a contact's modes and their identities: no mode, an ID out of range for a
 * mode it has, or an M17 contact whose callsign is not an M17 address.
 */
export function validateContactModes(
  contact: ContactIds & { modes: readonly DigitalChannelMode[]; callsign: string },
): string[] {
  if (contact.modes.length === 0) return ['A contact needs at least one mode'];
  const errors: string[] = [];
  for (const mode of contact.modes) {
    const error = validateContactIdForMode(mode, contactIdForMode(contact, mode));
    if (error) errors.push(error);
  }
  if (contact.modes.includes('m17') && normalizeM17ContactCallsign(contact.callsign) == null) {
    errors.push(M17_CONTACT_CALLSIGN_ERROR);
  }
  return errors;
}

const NUMERIC_ID_LABEL: Partial<Record<DigitalChannelMode, string>> = {
  p25: 'P25',
  nxdn: 'NXDN',
  tetra: 'TETRA',
};

/**
 * What identifies the contact on air, one part per identity: the DMR ID bare, other numeric IDs
 * with their mode, and the callsign when a callsign mode is on ("2340001 · NXDN 1234 · MM9PDY").
 */
export function contactAddressLabel(
  contact: ContactIds & DigitalModeCarrier & { callsign: string },
): string {
  const modes = entityModes(contact);
  const parts: string[] = [];
  for (const mode of modes) {
    if (modeUsesCallsign(mode)) continue;
    const id = contactIdForMode(contact, mode);
    const label = NUMERIC_ID_LABEL[mode];
    parts.push(label && modes.length > 1 ? `${label} ${id}` : String(id));
  }
  if (modes.some(modeUsesCallsign)) parts.push(contact.callsign.trim() || '—');
  return parts.join(' · ');
}

/**
 * Bring a contact written before schema 32 (one `mode`, its ID in `digitalId`) to `modes` and
 * per-mode ID fields. One row in, one row out: same id, name and revision. A row that already
 * has `modes` is returned as it is.
 */
export function migrateLegacyDigitalContact<T extends object>(
  row: T,
): Omit<T, 'mode'> & Pick<DigitalContact, 'modes' | 'digitalId' | 'p25Id' | 'nxdnId'> {
  const legacy = row as T & DigitalModeCarrier & Partial<ContactIds>;
  if (Array.isArray(legacy.modes) && legacy.modes.length > 0) {
    return legacy as never;
  }
  const { mode, ...rest } = legacy;
  const id = typeof legacy.digitalId === 'number' ? legacy.digitalId : 0;
  return { ...rest, ...contactIdFieldsForMode(mode ?? 'dmr', id) } as never;
}
