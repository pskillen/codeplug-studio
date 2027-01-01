import {
  skippedContacts,
  type ContactListOutcome,
  type ContactSkipReason,
} from '@core/domain/contactListOutcome.ts';
import {
  writeSourceIncludesDirectory,
  type DigitalContactsWriteSource,
} from '@core/domain/digitalIdDirectoryProjection.ts';
import type { RadioWriteOrganisation } from '@integrations/radio-io/radioWriteProjection.ts';
import type {
  ContactListKind,
  ContactStoreKind,
} from '../../../services/egress/writeShellOptions.ts';
import type { WriteParts } from './writeParts.ts';

/** What the Digital contacts part puts on the radio; null for a full replacement with the codeplug. */
export type ContactsSent =
  | 'address-book'
  | 'id-directory'
  /** The ID directory, sent with a codeplug that has the contacts itself or keeps the radio's own. */
  | 'id-directory-with-codeplug'
  | 'contact-list'
  | 'contact-list-and-directory'
  | null;

export function contactsSent(
  organisation: RadioWriteOrganisation,
  store: ContactStoreKind | undefined,
  source: DigitalContactsWriteSource,
): ContactsSent {
  if (source === 'none') return null;
  if (organisation.contactStoreOnly) {
    return store === 'shared-address-book' ? 'address-book' : 'id-directory';
  }
  if (organisation.contactTable === 'fit') return 'id-directory-with-codeplug';
  if (organisation.contactTable === 'merge') {
    return source === 'both' ? 'contact-list-and-directory' : 'contact-list';
  }
  if (store === 'separate-lookup-database' && organisation.digitalContacts) {
    return 'id-directory-with-codeplug';
  }
  return null;
}

const KEPT = 'Channels, zones and talk groups stay as they are on the radio.';
const LIST_REPLACED =
  "Replaces the radio's contact list with this build's talk groups and contacts.";
/** The AT-D890UV sends no contact list when the build has nothing to put in it. NXDN has its own list. */
const LIST_STAYS =
  "This build has no DMR talk groups or contacts, so the radio's contact list stays as it is.";
const NOT_REMOVED = 'Contacts already on the radio are not removed.';
const DIRECTORY_KEPT =
  "The ID directory on the radio stays as it is. For an ID in both, the radio shows the directory's name.";

const contacts = (n: number) => `${n} ${n === 1 ? 'contact' : 'contacts'}`;
const ownContacts = (n: number) =>
  n === 1 ? "1 of the radio's own contacts" : `${n} of the radio's own contacts`;
const SKIPPED_BECAUSE: Record<ContactSkipReason, (n: number) => string> = {
  'same-number': (n) =>
    n === 1
      ? 'another contact in your library has the same number'
      : 'other contacts in your library have the same numbers',
  'all-call': (n) => (n === 1 ? 'its number calls everyone' : 'their number calls everyone'),
  'no-m17-contacts': () => "this radio's firmware does not store M17 contacts",
};
const directoryEntries = (organisation: RadioWriteOrganisation) => {
  const n = (organisation.userDatabaseContacts ?? organisation.digitalContacts)?.length ?? 0;
  return `${n} ID directory ${n === 1 ? 'entry' : 'entries'} will be written.`;
};

/** Review's Contacts section: what happens to contacts, and what the user has to agree to. */
export interface ContactsReview {
  notes: string[];
  /** Something is lost or left behind. */
  warnings: string[];
  /** Why the user has to see the counts before anything is sent. */
  reasons: (
    | 'contacts-removed'
    | 'contacts-left-out'
    | 'contacts-only'
    | 'contacts-other-names'
    | 'talk-groups-reordered'
    | 'nothing-to-write'
  )[];
  /** Some library contacts are left out for a reason other than room. */
  skipped?: true;
  /** The contacts part would send nothing. */
  nothing: boolean;
}

/** Why a Write of contacts alone has nothing to send; undefined when it has something. */
export function nothingToWrite(
  review: ContactsReview | undefined,
): 'already-there' | 'list-full' | 'left-out' | undefined {
  if (!review?.reasons.includes('nothing-to-write')) return undefined;
  if (review.reasons.includes('contacts-left-out')) return 'list-full';
  return review.skipped ? 'left-out' : 'already-there';
}

export function contactsReview(input: {
  organisation: RadioWriteOrganisation;
  store: ContactStoreKind | undefined;
  source: DigitalContactsWriteSource;
  parts: WriteParts;
  /** What the read found this Write does to the radio's contact list. */
  outcome?: ContactListOutcome;
}): ContactsReview {
  const { organisation, store, source, parts, outcome } = input;
  const sent = contactsSent(organisation, store, source);
  const skipped = outcome ? skippedContacts(outcome) : [];
  const review: ContactsReview = { notes: [], warnings: [], reasons: [], nothing: false };
  if (skipped.length > 0) review.skipped = true;
  const { notes, warnings, reasons } = review;
  if (store === 'separate-lookup-database' && parts.codeplug)
    notes.push(organisation.talkGroups?.length === 0 ? LIST_STAYS : LIST_REPLACED);

  switch (sent) {
    case 'address-book': {
      const n = organisation.digitalContacts?.length ?? 0;
      notes.push(`${contacts(n)} will replace the radio's address book. ${KEPT}`);
      if (source !== 'directory') reasons.push('contacts-only');
      break;
    }
    case 'id-directory':
      notes.push(`${directoryEntries(organisation)} ${KEPT}`);
      break;
    case 'id-directory-with-codeplug':
      notes.push(directoryEntries(organisation));
      break;
    case 'contact-list':
    case 'contact-list-and-directory': {
      const same = outcome && outcome.added + outcome.updated === 0;
      review.nothing = Boolean(same) && sent === 'contact-list';
      reasons.push(
        review.nothing && !parts.settings && !parts.keps ? 'nothing-to-write' : 'contacts-only',
      );
      if (same) {
        if (!outcome.leftOut.length && !review.skipped)
          notes.push('Every contact is already on the radio.');
        // With nothing else to send, the notice at the top of Review says it.
        else if (!review.reasons.includes('nothing-to-write'))
          notes.push('No contact will be added or updated.');
      } else {
        const counts = outcome
          ? `${contacts(outcome.added)} will be added and ${outcome.updated} updated.`
          : 'Contacts will be added and updated.';
        notes.push(`${counts} ${NOT_REMOVED} ${KEPT}`);
      }
      if (sent === 'contact-list-and-directory') {
        notes.push("The radio's ID directory will be replaced.");
      } else if (store === 'separate-lookup-database' && !review.nothing) {
        notes.push(DIRECTORY_KEPT);
      }
      break;
    }
    default:
      if (source !== 'none') {
        notes.push(
          organisation.digitalContacts
            ? `${organisation.digitalContacts.length} digital contacts will be written.`
            : 'Digital contacts will be written from the chosen source.',
        );
      }
  }

  if (!outcome) return review;
  const left = outcome.leftOut.length;
  if (left > 0) {
    reasons.push('contacts-left-out');
    warnings.push(
      nothingToWrite(review)
        ? `${contacts(left)} won't fit and will be left out.`
        : `${contacts(left)} won't fit: the radio's contact list is full. ${left === 1 ? 'It' : 'They'} will be left out.`,
    );
  }
  for (const [reason, n] of skipped) {
    warnings.push(`${contacts(n)} will be left out: ${SKIPPED_BECAUSE[reason](n)}.`);
  }
  const removed = outcome.removed.length;
  if (removed > 0) {
    warnings.push(
      `${ownContacts(removed)} will be removed: its contact list has no room for ${removed === 1 ? 'it' : 'them'} beside this codeplug's talk groups.`,
    );
    reasons.push('contacts-removed');
  }
  if (outcome.kept) {
    const other = outcome.keptOtherNames ?? 0;
    const inLibrary =
      other === 0
        ? ''
        : outcome.kept === 1
          ? ' Your library has another name for it.'
          : ` Your library has another name for ${other} of them.`;
    notes.push(
      outcome.kept === 1
        ? `The radio keeps 1 contact of its own, with the name it has on the radio.${inLibrary}`
        : `The radio keeps ${outcome.kept} contacts of its own, with the names they have on the radio.${inLibrary}`,
    );
    if (other > 0) reasons.push('contacts-other-names');
  }
  if (outcome.reordered) {
    reasons.push('talk-groups-reordered');
    notes.push(
      'Talk groups will be listed in a different order on the radio than in your library. Those already on the radio keep their place.',
    );
  }
  return review;
}

/** Whether a codeplug Write has anything for the radio's contact list. */
export type CodeplugContacts = 'some' | 'none';

/** What step 1 says under Codeplug and under Digital contacts, before Studio has read the radio. */
export interface ContactsStepNotes {
  codeplug: string | null;
  contacts: string | null;
  /** The Digital contacts row's one-line summary. */
  summary: string;
}

/**
 * What a Write does to the radio's contacts, said before the user starts it. Review adds the counts
 * only a read can give; it doesn't open for what a codeplug alone does to them unless the user has to
 * agree to something.
 *
 * `codeplugContacts` is undefined until the build has been looked at: nothing is then said about
 * replacing the list, as it may not happen.
 */
export function contactsStepNotes(
  store: ContactStoreKind,
  list: ContactListKind | undefined,
  parts: Pick<WriteParts, 'codeplug' | 'contacts'>,
  source: Exclude<DigitalContactsWriteSource, 'none'>,
  codeplugContacts: CodeplugContacts | undefined,
): ContactsStepNotes {
  const library = source !== 'directory';
  const fits = list === 'with-talk-groups' && parts.codeplug && !(parts.contacts && library);
  const merges = list != null && !parts.codeplug && parts.contacts && library;
  return {
    codeplug: fits
      ? "Contacts your channels and RX lists use are sent with the codeplug. The radio keeps its own contacts, with the names they have on the radio. Talk groups already on the radio keep their place, so the radio's list may be in a different order than your library."
      : list === 'with-id-directory' && parts.codeplug && codeplugContacts
        ? codeplugContacts === 'none'
          ? LIST_STAYS
          : LIST_REPLACED
        : null,
    contacts: merges
      ? [
          `Contacts are added and updated. ${NOT_REMOVED} ${KEPT}`,
          ...(list === 'with-id-directory' && !writeSourceIncludesDirectory(source)
            ? [DIRECTORY_KEPT]
            : []),
        ].join(' ')
      : null,
    summary: contactsRowSummary(store, list, parts.codeplug, source),
  };
}

function contactsRowSummary(
  store: ContactStoreKind,
  list: ContactListKind | undefined,
  codeplug: boolean,
  source: Exclude<DigitalContactsWriteSource, 'none'>,
): string {
  if (store === 'shared-address-book') return "Replaces the radio's address book";
  if (!list) return "Replaces the radio's contact list";
  // The AT-D890UV's contact list goes with the codeplug; the part is then its ID directory.
  if (source === 'directory' || (codeplug && list === 'with-id-directory')) {
    return "Replaces the radio's ID directory";
  }
  if (source === 'both') {
    return codeplug
      ? "Replaces the radio's contact list and ID directory"
      : 'Adds and updates contacts, and replaces the ID directory';
  }
  return codeplug ? "Replaces the radio's contact list" : 'Adds and updates contacts';
}

/** Done's lines for contacts, the codeplug's effect on the radio's own included. */
export function contactsWrittenLines(
  written: boolean,
  sent: ContactsSent,
  outcome?: ContactListOutcome | null,
): string[] {
  const lines: string[] = [];
  if (written) {
    switch (sent) {
      case 'address-book':
        lines.push(`Address book written. ${KEPT}`);
        break;
      case 'id-directory':
        lines.push(`ID directory written. ${KEPT}`);
        break;
      case 'id-directory-with-codeplug':
        lines.push('ID directory written.');
        break;
      case 'contact-list':
      case 'contact-list-and-directory':
        lines.push(
          outcome
            ? `Contacts written: ${outcome.added} added, ${outcome.updated} updated.`
            : 'Contacts written.',
        );
        if (sent === 'contact-list-and-directory') lines.push('ID directory written.');
        break;
      default:
        lines.push('Digital contacts written.');
    }
  }
  const left = outcome?.leftOut.length ?? 0;
  if (left > 0) {
    lines.push(`${contacts(left)} did not fit and ${left === 1 ? 'was' : 'were'} left out.`);
  }
  for (const [reason, n] of outcome ? skippedContacts(outcome) : []) {
    lines.push(
      `${contacts(n)} ${n === 1 ? 'was' : 'were'} left out: ${SKIPPED_BECAUSE[reason](n)}.`,
    );
  }
  const removed = outcome?.removed.length ?? 0;
  if (removed > 0) {
    lines.push(`${ownContacts(removed)} ${removed === 1 ? 'was' : 'were'} removed to make room.`);
  }
  return lines;
}
