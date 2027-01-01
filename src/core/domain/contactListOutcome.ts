/** What a Write that keeps the radio's own contacts does to its contact list, for Review and Done. */
export interface ContactListOutcome {
  added: number;
  updated: number;
  /** DMR IDs of the library's contacts that have no room and are left out. */
  leftOut: number[];
  /** DMR IDs of the radio's own contacts that give up their slot. */
  removed: number[];
  /** Codeplug without the library's contacts: how many contacts of the radio's own stay. */
  kept?: number;
  /** Of those kept, how many the library has under another name. */
  keptOtherNames?: number;
  /** Codeplug without the library's contacts: the radio lists the talk groups in another order than the build. */
  reordered?: boolean;
}

/** True when both writes lose and leave out the same contacts and change as many. */
export function sameContactListOutcome(
  a: ContactListOutcome | null,
  b: ContactListOutcome | null,
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** True when somebody has to agree first: a radio contact goes, or a library contact stays behind. */
export function losesContacts(outcome: ContactListOutcome): boolean {
  return outcome.removed.length > 0 || outcome.leftOut.length > 0;
}
