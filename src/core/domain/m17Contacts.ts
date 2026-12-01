import type { DigitalContact } from '../models/library.ts';
import type { DigitalChannelMode } from '../models/libraryTypes.ts';
import { normalizeM17ContactCallsign } from './m17Address.ts';

/**
 * An M17 contact is a digital contact with mode M17. Its callsign is its address; it has no
 * numeric ID (`digitalId` is stored as 0).
 */
export function isM17Contact(entity: { mode?: DigitalChannelMode | null }): boolean {
  return entity.mode === 'm17';
}

/** The M17 contacts of a library or build, in the order given. */
export function m17Contacts<T extends { mode?: DigitalChannelMode | null }>(
  contacts: readonly T[],
): T[] {
  return contacts.filter(isM17Contact);
}

/** What identifies the contact on air: the callsign for M17, the numeric ID for every other mode. */
export function digitalContactAddressLabel(
  contact: Pick<DigitalContact, 'mode' | 'digitalId' | 'callsign'>,
): string {
  if (isM17Contact(contact)) return contact.callsign.trim() || '—';
  return String(contact.digitalId);
}

/**
 * Another M17 contact with the same callsign, if any. Two contacts for one station are allowed
 * (the editor only warns), since a radio shows the first.
 */
export function findM17ContactWithCallsign<
  T extends Pick<DigitalContact, 'id' | 'mode' | 'callsign'>,
>(contacts: readonly T[], callsign: string, exceptId?: string): T | undefined {
  const wanted = normalizeM17ContactCallsign(callsign);
  if (wanted == null) return undefined;
  return contacts.find(
    (row) =>
      row.id !== exceptId &&
      isM17Contact(row) &&
      normalizeM17ContactCallsign(row.callsign) === wanted,
  );
}
