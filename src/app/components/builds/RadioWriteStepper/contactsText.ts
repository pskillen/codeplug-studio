import type { RadioWriteOrganisation } from '@integrations/radio-io/radioWriteProjection.ts';
import type { ContactStoreKind } from '../../../services/egress/writeShellOptions.ts';

/** Where the contacts go when they are all a Write sends; null when it also sends the codeplug. */
export type ContactsAlone = 'address-book' | 'id-directory' | null;

export function contactsAlone(
  organisation: RadioWriteOrganisation,
  store: ContactStoreKind | undefined,
): ContactsAlone {
  if (!organisation.contactStoreOnly) return null;
  return store === 'shared-address-book' ? 'address-book' : 'id-directory';
}

const KEPT = 'Channels, zones and talk groups stay as they are on the radio.';

/** Review's Contacts line. */
export function contactsReviewNote(
  organisation: RadioWriteOrganisation,
  store: ContactStoreKind | undefined,
): string {
  const alone = contactsAlone(organisation, store);
  if (alone === 'address-book') {
    const n = organisation.digitalContacts?.length ?? 0;
    return `${n} ${n === 1 ? 'contact' : 'contacts'} will replace the radio's address book. ${KEPT}`;
  }
  if (alone === 'id-directory') {
    const n = (organisation.userDatabaseContacts ?? organisation.digitalContacts)?.length ?? 0;
    return `${n} ID directory ${n === 1 ? 'entry' : 'entries'} will be written. ${KEPT}`;
  }
  return organisation.digitalContacts
    ? `${organisation.digitalContacts.length} digital contacts will be written.`
    : 'Digital contacts will be written from the chosen source.';
}

/** Done's line for the Digital contacts part. */
export function contactsWrittenLine(alone: ContactsAlone): string {
  if (alone === 'address-book') return `Address book written. ${KEPT}`;
  if (alone === 'id-directory') return `ID directory written. ${KEPT}`;
  return 'Digital contacts written.';
}
