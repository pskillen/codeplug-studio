import { describe, expect, it } from 'vitest';
import type { ContactListOutcome } from '@core/domain/contactListOutcome.ts';
import type {
  RadioDigitalContactDto,
  RadioWriteOrganisation,
} from '@integrations/radio-io/radioWriteProjection.ts';
import {
  contactsReview,
  contactsSent,
  contactsStepNotes,
  contactsWrittenLines,
  nothingToWrite,
} from './contactsText.ts';

const rows = (n: number) =>
  Array.from({ length: n }, () => ({})) as unknown as RadioDigitalContactDto[];

const CONTACTS = { codeplug: false, contacts: true, settings: false, keps: false };
const CODEPLUG = { codeplug: true, contacts: false, settings: false, keps: false };
const MERGE: RadioWriteOrganisation = { contactTable: 'merge' };
const FIT: RadioWriteOrganisation = { contactTable: 'fit' };
const KEPT = 'Channels, zones and talk groups stay as they are on the radio.';
const LIST_REPLACED =
  "Replaces the radio's contact list with this build's talk groups and contacts.";
const LIST_STAYS =
  "This build has no DMR talk groups or contacts, so the radio's contact list stays as it is.";
const DIRECTORY_KEPT =
  "The ID directory on the radio stays as it is. For an ID in both, the radio shows the directory's name.";

const outcome = (over: Partial<ContactListOutcome> = {}): ContactListOutcome => ({
  added: 0,
  updated: 0,
  leftOut: [],
  removed: [],
  ...over,
});
const merge = (over: Partial<ContactListOutcome>, extra = {}) =>
  contactsReview({
    organisation: MERGE,
    store: 'shared-contact-bank',
    source: 'library',
    parts: CONTACTS,
    outcome: outcome(over),
    ...extra,
  });
const fit = (over: Partial<ContactListOutcome>, extra = {}) =>
  contactsReview({
    organisation: FIT,
    store: 'shared-contact-bank',
    source: 'none',
    parts: CODEPLUG,
    outcome: outcome(over),
    ...extra,
  });

describe('contacts on Review', () => {
  it('names the address book when it is all a Write sends', () => {
    const organisation = { contactStoreOnly: true, digitalContacts: rows(1) };
    const store = 'shared-address-book';
    expect(
      contactsReview({ organisation, store, source: 'library', parts: CONTACTS }).notes,
    ).toEqual([`1 contact will replace the radio's address book. ${KEPT}`]);
    expect(contactsWrittenLines(true, contactsSent(organisation, store, 'library'))).toEqual([
      `Address book written. ${KEPT}`,
    ]);
  });

  it('counts the User Database rows, not the contact bank, for the ID directory alone', () => {
    const organisation = {
      contactStoreOnly: true,
      digitalContacts: rows(9),
      userDatabaseContacts: rows(2),
    };
    const store = 'shared-contact-bank';
    expect(
      contactsReview({ organisation, store, source: 'directory', parts: CONTACTS }).notes,
    ).toEqual([`2 ID directory entries will be written. ${KEPT}`]);
    expect(contactsWrittenLines(true, contactsSent(organisation, store, 'directory'))).toEqual([
      `ID directory written. ${KEPT}`,
    ]);
  });

  it('keeps the plain wording when the codeplug is sent too', () => {
    const organisation = { digitalContacts: rows(3) };
    const store = 'shared-address-book';
    const parts = { ...CONTACTS, codeplug: true };
    expect(contactsReview({ organisation, store, source: 'library', parts }).notes).toEqual([
      '3 digital contacts will be written.',
    ]);
    expect(contactsWrittenLines(true, contactsSent(organisation, store, 'library'))).toEqual([
      'Digital contacts written.',
    ]);
  });

  it('the codeplug replaces the list of a radio with a separate ID directory', () => {
    const store = 'separate-lookup-database';
    const review = contactsReview({ organisation: {}, store, source: 'none', parts: CODEPLUG });
    expect(review.notes).toEqual([LIST_REPLACED]);
    expect(review.reasons).toEqual([]);
    expect(merge({ added: 1 }, { store }).notes).not.toContain(LIST_REPLACED);
    expect(fit({}).notes).not.toContain(LIST_REPLACED);
  });

  it('a codeplug with no talk groups and no contacts leaves that list', () => {
    const store = 'separate-lookup-database';
    const notes = (talkGroups: unknown[], parts = CODEPLUG) =>
      contactsReview({
        organisation: { talkGroups } as RadioWriteOrganisation,
        store,
        source: 'none',
        parts,
      }).notes;
    expect(notes([])).toEqual([LIST_STAYS]);
    expect(notes([{}])).toEqual([LIST_REPLACED]);
    expect(notes([], { ...CODEPLUG, codeplug: false, settings: true })).toEqual([]);
  });

  it('a separate ID directory beside the codeplug is called that', () => {
    const organisation = { digitalContacts: rows(3) };
    const store = 'separate-lookup-database';
    const parts = { ...CONTACTS, codeplug: true };
    expect(contactsReview({ organisation, store, source: 'library', parts }).notes).toContain(
      '3 ID directory entries will be written.',
    );
    expect(contactsWrittenLines(true, contactsSent(organisation, store, 'library'))).toEqual([
      'ID directory written.',
    ]);
  });

  it('library contacts alone: counts them and says old ones are not removed', () => {
    expect(merge({ added: 12, updated: 5 })).toEqual({
      notes: [
        `12 contacts will be added and 5 updated. Contacts already on the radio are not removed. ${KEPT}`,
      ],
      warnings: [],
      reasons: ['contacts-only'],
      nothing: false,
    });
  });

  it('library contacts that don’t fit stop Review', () => {
    const many = merge({ added: 1, leftOut: Array.from({ length: 40 }, (_, i) => i) });
    expect(many.warnings).toEqual([
      "40 contacts won't fit: the radio's contact list is full. They will be left out.",
    ]);
    expect(many.reasons).toEqual(['contacts-only', 'contacts-left-out']);
    expect(merge({ added: 1, leftOut: [1] }).warnings).toEqual([
      "1 contact won't fit: the radio's contact list is full. It will be left out.",
    ]);
  });

  it('says when there is nothing to write, unless something else is ticked', () => {
    expect(merge({})).toMatchObject({
      notes: ['Every contact is already on the radio.'],
      reasons: ['nothing-to-write'],
      nothing: true,
    });
    expect(merge({ leftOut: [1] })).toMatchObject({
      notes: [],
      warnings: ["1 contact won't fit and will be left out."],
      reasons: ['nothing-to-write', 'contacts-left-out'],
    });
    expect(merge({ leftOut: [1, 2] }, { parts: { ...CONTACTS, keps: true } })).toMatchObject({
      notes: ['No contact will be added or updated.'],
      warnings: ["2 contacts won't fit: the radio's contact list is full. They will be left out."],
    });
    expect(merge({}, { parts: { ...CONTACTS, keps: true } })).toMatchObject({
      notes: ['Every contact is already on the radio.'],
      reasons: ['contacts-only'],
    });
    expect(merge({}, { source: 'both' })).toMatchObject({
      reasons: ['contacts-only'],
      nothing: false,
    });
  });

  it('a radio with a separate ID directory: says it stays and whose name shows', () => {
    const store = 'separate-lookup-database';
    expect(merge({ added: 1 }, { store }).notes).toContain(DIRECTORY_KEPT);
    expect(merge({ added: 1 }, { store, source: 'both' }).notes).not.toContain(DIRECTORY_KEPT);
    expect(merge({ added: 1 }).notes).not.toContain(DIRECTORY_KEPT);
  });

  it('codeplug alone, table full: counts the radio’s own contacts that go, and stops', () => {
    const six = fit({ removed: [1, 2, 3, 4, 5, 6], kept: 0, reordered: false });
    expect(six.warnings).toEqual([
      "6 of the radio's own contacts will be removed: its contact list has no room for them beside this codeplug's talk groups.",
    ]);
    expect(six.reasons).toEqual(['contacts-removed']);
  });

  it('codeplug alone: the order and the kept contacts are named only when they apply', () => {
    expect(fit({ kept: 0, reordered: false })).toMatchObject({ notes: [], reasons: [] });
    expect(fit({ kept: 12, reordered: true })).toMatchObject({
      notes: [
        'The radio keeps 12 contacts of its own, with the names they have on the radio.',
        'Talk groups will be listed in a different order on the radio than in your library. Those already on the radio keep their place.',
      ],
      reasons: ['talk-groups-reordered'],
    });
    expect(fit({ kept: 12, keptOtherNames: 0, reordered: false }).reasons).toEqual([]);
    expect(fit({ kept: 1 }).notes).toEqual([
      'The radio keeps 1 contact of its own, with the name it has on the radio.',
    ]);
  });

  it('codeplug alone: kept contacts with another name in the library are counted, and stop', () => {
    expect(fit({ kept: 12, keptOtherNames: 3 })).toMatchObject({
      notes: [
        'The radio keeps 12 contacts of its own, with the names they have on the radio. Your library has another name for 3 of them.',
      ],
      warnings: [],
      reasons: ['contacts-other-names'],
    });
    expect(fit({ kept: 1, keptOtherNames: 1 }).notes).toEqual([
      'The radio keeps 1 contact of its own, with the name it has on the radio. Your library has another name for it.',
    ]);
  });

  it('the address book alone stops for the library’s contacts, not for the ID directory’s', () => {
    const organisation = { contactStoreOnly: true, digitalContacts: rows(2) };
    const reasons = (source: 'library' | 'both' | 'directory', parts = CONTACTS) =>
      contactsReview({ organisation, store: 'shared-address-book', source, parts }).reasons;
    expect(reasons('library')).toEqual(['contacts-only']);
    expect(reasons('both')).toEqual(['contacts-only']);
    expect(reasons('directory')).toEqual([]);
  });

  it('codeplug with the ID directory: the directory rows and what the radio keeps', () => {
    const organisation = { ...FIT, digitalContacts: [], userDatabaseContacts: rows(2) };
    const parts = { ...CONTACTS, codeplug: true };
    expect(fit({ kept: 3 }, { organisation, source: 'directory', parts }).notes).toEqual([
      '2 ID directory entries will be written.',
      'The radio keeps 3 contacts of its own, with the names they have on the radio.',
    ]);
  });
});

describe('contacts on step 1', () => {
  const CODEPLUG_NOTE =
    "Contacts your channels and RX lists use are sent with the codeplug. The radio keeps its own contacts, with the names they have on the radio. Talk groups already on the radio keep their place, so the radio's list may be in a different order than your library.";
  const MERGE_NOTE = `Contacts are added and updated. Contacts already on the radio are not removed. ${KEPT}`;
  const bank = 'shared-contact-bank';
  const lookup = 'separate-lookup-database';

  it.each([
    ['codeplug alone', CODEPLUG, 'library', CODEPLUG_NOTE, null],
    [
      'codeplug and directory',
      { codeplug: true, contacts: true },
      'directory',
      CODEPLUG_NOTE,
      null,
    ],
    ['codeplug and contacts', { codeplug: true, contacts: true }, 'library', null, null],
    ['contacts alone', CONTACTS, 'library', null, MERGE_NOTE],
    ['contacts and directory', CONTACTS, 'both', null, MERGE_NOTE],
    ['directory alone', CONTACTS, 'directory', null, null],
  ] as const)('one table with talk groups, %s', (_, parts, source, codeplug, contacts) => {
    expect(contactsStepNotes(bank, 'with-talk-groups', parts, source, undefined)).toMatchObject({
      codeplug,
      contacts,
    });
  });

  it.each([
    ['some', LIST_REPLACED],
    ['none', LIST_STAYS],
    [undefined, null],
  ] as const)('a separate ID directory, the codeplug has contacts: %s', (has, note) => {
    const notes = (parts: typeof CODEPLUG) =>
      contactsStepNotes(lookup, 'with-id-directory', parts, 'library', has).codeplug;
    expect(notes(CODEPLUG)).toBe(note);
    expect(notes({ ...CODEPLUG, contacts: true })).toBe(note);
    expect(notes(CONTACTS)).toBeNull();
  });

  it('a separate ID directory: says it stays for Contacts only', () => {
    const notes = (parts: typeof CONTACTS, source: 'library' | 'both') =>
      contactsStepNotes(lookup, 'with-id-directory', parts, source, 'some');
    expect(notes(CONTACTS, 'library').contacts).toBe(`${MERGE_NOTE} ${DIRECTORY_KEPT}`);
    expect(notes(CONTACTS, 'both').contacts).toBe(MERGE_NOTE);
    expect(notes(CODEPLUG, 'library')).toMatchObject({ codeplug: LIST_REPLACED, contacts: null });
    expect(notes({ ...CODEPLUG, contacts: true }, 'both')).toMatchObject({
      codeplug: LIST_REPLACED,
      contacts: null,
    });
    expect(notes(CONTACTS, 'library').codeplug).toBeNull();
  });

  it.each([
    [bank, 'with-talk-groups', true, 'library', "Replaces the radio's contact list"],
    [bank, 'with-talk-groups', true, 'both', "Replaces the radio's contact list and ID directory"],
    [bank, 'with-talk-groups', false, 'library', 'Adds and updates contacts'],
    [
      bank,
      'with-talk-groups',
      false,
      'both',
      'Adds and updates contacts, and replaces the ID directory',
    ],
    [bank, 'with-talk-groups', true, 'directory', "Replaces the radio's ID directory"],
    [lookup, 'with-id-directory', true, 'library', "Replaces the radio's ID directory"],
    [lookup, 'with-id-directory', false, 'library', 'Adds and updates contacts'],
    ['shared-address-book', undefined, false, 'both', "Replaces the radio's address book"],
  ] as const)('the row for %s %s, codeplug %s, %s', (store, list, codeplug, source, summary) => {
    const parts = { codeplug, contacts: true };
    expect(contactsStepNotes(store, list, parts, source, 'some').summary).toBe(summary);
  });
});

describe('library contacts that no room would help', () => {
  it.each([
    ['same-number', 1, '1 contact', 'another contact in your library has the same number'],
    ['same-number', 2, '2 contacts', 'other contacts in your library have the same numbers'],
    ['all-call', 1, '1 contact', 'its number calls everyone'],
    ['all-call', 2, '2 contacts', 'their number calls everyone'],
    ['no-m17-contacts', 1, '1 contact', "this radio's firmware does not store M17 contacts"],
    ['no-m17-contacts', 3, '3 contacts', "this radio's firmware does not store M17 contacts"],
  ] as const)('%s, %i: Review and Done say why', (reason, n, count, why) => {
    const skipped = { [reason]: n };
    expect(merge({ added: 4, skipped }).warnings).toEqual([`${count} will be left out: ${why}.`]);
    expect(contactsWrittenLines(true, 'contact-list', outcome({ added: 4, skipped }))).toEqual([
      'Contacts written: 4 added, 0 updated.',
      `${count} ${n === 1 ? 'was' : 'were'} left out: ${why}.`,
    ]);
  });

  it('with nothing else to send, Review does not say that every contact is there or the list is full', () => {
    const review = merge({ skipped: { 'same-number': 1 } });
    expect(review.notes.join()).not.toContain('already on the radio');
    expect(nothingToWrite(review)).toBe('left-out');
    const full = merge({ leftOut: [1], skipped: { 'same-number': 1 } });
    expect(nothingToWrite(full)).toBe('list-full');
  });
});

describe('contacts on Done', () => {
  it('counts what was added, updated, left out and removed', () => {
    expect(
      contactsWrittenLines(
        true,
        'contact-list-and-directory',
        outcome({ added: 12, updated: 5, leftOut: [1, 2] }),
      ),
    ).toEqual([
      'Contacts written: 12 added, 5 updated.',
      'ID directory written.',
      '2 contacts did not fit and were left out.',
    ]);
    expect(contactsWrittenLines(false, null, outcome({ removed: [1, 2], kept: 4 }))).toEqual([
      "2 of the radio's own contacts were removed to make room.",
    ]);
    expect(contactsWrittenLines(true, 'id-directory-with-codeplug', outcome())).toEqual([
      'ID directory written.',
    ]);
  });
});
