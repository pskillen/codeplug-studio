import type { ContactStoreKind } from '../../../services/egress/writeShellOptions.ts';

function sharedContactBankPhrase(contactBankSlots?: number): string {
  if (contactBankSlots != null) {
    return `the ${contactBankSlots}-slot DMR contact bank`;
  }
  return "the radio's DMR contact bank";
}

/** What the choice of contact source does; `codeplug` is whether Codeplug is ticked too. */
export function contactSourceHint(
  store: ContactStoreKind,
  contactBankSlots?: number,
  codeplug = false,
): string {
  const bank = sharedContactBankPhrase(contactBankSlots);
  switch (store) {
    case 'shared-contact-bank':
      return `Talk groups and contacts share ${bank}. The ID directory is a separate list that names incoming calls.`;
    case 'shared-address-book':
      return "Contacts and the ID directory share one address book, and each choice replaces it. For an ID in both, your contact's name is used. Operator radio IDs come from your Digital IDs when the codeplug is written; contacts alone do not rewrite them.";
    case 'separate-lookup-database':
      return codeplug
        ? "Your contacts go to the radio's contact list with the codeplug, whatever you choose here. The choice fills the radio's ID directory, which names incoming calls; for an ID in both, your contact's name is used."
        : "Contacts adds to and updates the radio's contact list; ID directory replaces the directory the radio uses to name incoming calls. Both does both.";
    default:
      return 'Contacts are the ones you curate and call. The ID directory is bulk lookup-only data. Both: contacts win on duplicate DMR ID.';
  }
}
