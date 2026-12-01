import { contactHasMode, contactWithMode } from '@core/domain/digitalContactModes.ts';
import type { DigitalIdDirectoryEntry } from '@core/models/digitalIdDirectory.ts';
import type { DigitalContact } from '@core/models/library.ts';
import { findDigitalContactByDigitalId } from '@integrations/radioid/index.ts';
import { mapDirectoryEntryToDigitalContact } from '@integrations/radioid/mapDirectoryEntryToDigitalContact.ts';

export type CopyDirectoryDuplicateResult = {
  kind: 'duplicate';
  existingContactId: string;
};

export type CopyDirectorySuccessResult = {
  kind: 'success';
  contact: DigitalContact;
};

export type CopyDirectoryResult = CopyDirectoryDuplicateResult | CopyDirectorySuccessResult;

/** Map a directory row to a library contact, blocking when `digitalId` already exists. */
export function prepareCopyDirectoryEntryToLibrary(
  entry: DigitalIdDirectoryEntry,
  libraryContacts: DigitalContact[],
): CopyDirectoryResult {
  const existing = findDigitalContactByDigitalId(libraryContacts, entry.digitalId);
  if (existing) {
    return { kind: 'duplicate', existingContactId: existing.id };
  }
  return { kind: 'success', contact: mapDirectoryEntryToDigitalContact(entry) };
}

/**
 * A contact for the same station that has no DMR mode yet (say an M17 contact with that
 * callsign): the directory row's DMR ID can be added to it instead of making a second contact.
 * Matched on a non-empty callsign, ignoring case. Never applied without the user choosing it.
 */
export function findContactToGainDmrId(
  entry: Pick<DigitalIdDirectoryEntry, 'callsign' | 'digitalId'>,
  libraryContacts: readonly DigitalContact[],
): DigitalContact | null {
  const callsign = entry.callsign.trim().toUpperCase();
  if (!callsign) return null;
  if (findDigitalContactByDigitalId(libraryContacts, entry.digitalId)) return null;
  return (
    libraryContacts.find(
      (row) => row.callsign.trim().toUpperCase() === callsign && !contactHasMode(row, 'dmr'),
    ) ?? null
  );
}

/** `contact` with the DMR mode and the directory row's ID; blank location fields are filled in. */
export function contactWithDirectoryDmrId(
  contact: DigitalContact,
  entry: DigitalIdDirectoryEntry,
): DigitalContact {
  return {
    ...contactWithMode(contact, 'dmr', entry.digitalId),
    city: contact.city || entry.city,
    state: contact.state || entry.state,
    country: contact.country || entry.country,
  };
}

export type AddDirectoryEntryResult =
  CopyDirectoryDuplicateResult | { kind: 'added'; contactId: string } | { kind: 'error' };

type PutDigitalContact = (
  row: DigitalContact,
  expectedRevision: number | null,
) => Promise<{ ok: boolean }>;

/**
 * Add a directory row to contacts: block on duplicate `digitalId`, otherwise persist a new
 * library contact. Shared by the ID directory table row action and the detail modal.
 */
export async function addDirectoryEntryToContacts(
  entry: DigitalIdDirectoryEntry,
  libraryContacts: DigitalContact[],
  putDigitalContact: PutDigitalContact,
): Promise<AddDirectoryEntryResult> {
  const prepared = prepareCopyDirectoryEntryToLibrary(entry, libraryContacts);
  if (prepared.kind === 'duplicate') return prepared;
  try {
    const result = await putDigitalContact(prepared.contact, null);
    if (!result.ok) return { kind: 'error' };
    return { kind: 'added', contactId: prepared.contact.id };
  } catch {
    return { kind: 'error' };
  }
}

/** Add the directory row's DMR ID to an existing contact (see `findContactToGainDmrId`). */
export async function addDirectoryDmrIdToContact(
  entry: DigitalIdDirectoryEntry,
  contact: DigitalContact,
  putDigitalContact: PutDigitalContact,
): Promise<AddDirectoryEntryResult> {
  try {
    const result = await putDigitalContact(
      contactWithDirectoryDmrId(contact, entry),
      contact.revision,
    );
    if (!result.ok) return { kind: 'error' };
    return { kind: 'added', contactId: contact.id };
  } catch {
    return { kind: 'error' };
  }
}
