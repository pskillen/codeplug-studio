import { describe, expect, it } from 'vitest';
import { OPENGD77_FAMILY_LIMITS } from '@core/radios/opengd77/limits.ts';
import { contactSourceHint } from './contactSourceHint.ts';

describe('contactSourceHint', () => {
  it('names the contact bank size when known', () => {
    const hint = contactSourceHint('shared-contact-bank', OPENGD77_FAMILY_LIMITS.CONTACTS_MAX);
    expect(hint).toContain(`${OPENGD77_FAMILY_LIMITS.CONTACTS_MAX}-slot DMR contact bank`);
  });

  it('uses generic bank wording when the size is unknown', () => {
    const hint = contactSourceHint('shared-contact-bank');
    expect(hint).toContain("the radio's DMR contact bank");
    expect(hint).not.toMatch(/\d+-slot/);
  });

  it('one table with talk groups: says where the ID directory goes', () => {
    expect(contactSourceHint('shared-contact-bank')).toBe(
      "Talk groups and contacts share the radio's DMR contact bank. The ID directory is a separate list that names incoming calls.",
    );
  });

  it('one address book: every choice replaces it', () => {
    expect(contactSourceHint('shared-address-book')).toBe(
      "Contacts and the ID directory share one address book, and each choice replaces it. For an ID in both, your contact's name is used. Operator radio IDs come from your Digital IDs when the codeplug is written; contacts alone do not rewrite them.",
    );
  });

  it('a separate ID directory: says only what holds with or without the codeplug', () => {
    expect(contactSourceHint('separate-lookup-database', undefined, true)).toBe(
      "Your contacts go to the radio's contact list with the codeplug, whatever you choose here. The choice fills the radio's ID directory, which names incoming calls; for an ID in both, your contact's name is used.",
    );
    expect(contactSourceHint('separate-lookup-database', undefined, false)).toBe(
      "Contacts adds to and updates the radio's contact list; ID directory replaces the directory the radio uses to name incoming calls. Both does both.",
    );
  });
});
