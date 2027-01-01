import { describe, expect, it } from 'vitest';
import type { RadioDigitalContactDto } from '@integrations/radio-io/radioWriteProjection.ts';
import { contactsAlone, contactsReviewNote, contactsWrittenLine } from './contactsText.ts';

const rows = (n: number) =>
  Array.from({ length: n }, () => ({})) as unknown as RadioDigitalContactDto[];

describe('contacts text', () => {
  it('names the address book when it is all a Write sends', () => {
    const org = { contactStoreOnly: true, digitalContacts: rows(1) };
    expect(contactsReviewNote(org, 'shared-address-book')).toBe(
      "1 contact will replace the radio's address book. Channels, zones and talk groups stay as they are on the radio.",
    );
    expect(contactsWrittenLine(contactsAlone(org, 'shared-address-book'))).toBe(
      'Address book written. Channels, zones and talk groups stay as they are on the radio.',
    );
  });

  it('counts the User Database rows, not the contact bank, for the ID directory alone', () => {
    const org = {
      contactStoreOnly: true,
      digitalContacts: rows(9),
      userDatabaseContacts: rows(2),
    };
    expect(contactsReviewNote(org, 'shared-contact-bank')).toBe(
      '2 ID directory entries will be written. Channels, zones and talk groups stay as they are on the radio.',
    );
    expect(contactsWrittenLine(contactsAlone(org, 'shared-contact-bank'))).toBe(
      'ID directory written. Channels, zones and talk groups stay as they are on the radio.',
    );
  });

  it('keeps the plain wording when the codeplug is sent too', () => {
    const org = { digitalContacts: rows(3) };
    expect(contactsReviewNote(org, 'shared-address-book')).toBe(
      '3 digital contacts will be written.',
    );
    expect(contactsWrittenLine(contactsAlone(org, 'shared-address-book'))).toBe(
      'Digital contacts written.',
    );
  });
});
