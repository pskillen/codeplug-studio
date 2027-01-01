import {
  sameContactListOutcome,
  type ContactListOutcome,
} from '@core/domain/contactListOutcome.ts';
import { ContactTableRefusal } from '@core/import-export/formats/radiofoundry/contactTableMerge.ts';
import { adviseRadioError, RadioInterlockError } from './errors.ts';

export const CONTACTS_CHANGED_SINCE_REVIEW_MESSAGE =
  "The radio's contacts changed after Studio read them. Nothing was sent. Start the Write again to see what it will change now.";

/**
 * A radio read again between Review and the upload may hold other contacts by then. Stop rather
 * than remove or leave out one the user was not shown. `reviewed` is null when nothing was counted.
 */
export function assertContactsAsReviewed(
  reviewed: ContactListOutcome | null,
  now: ContactListOutcome | null,
): void {
  if (!reviewed || sameContactListOutcome(reviewed, now)) return;
  throw adviseRadioError(new RadioInterlockError(CONTACTS_CHANGED_SINCE_REVIEW_MESSAGE), {
    retry: 'rewrite',
    sent: 'nothing-sent',
  });
}

/** Run a fit against the radio's tables; a build that has no room stops with nothing sent. */
export function refuseUnsent<T>(fit: () => T): T {
  try {
    return fit();
  } catch (err) {
    if (!(err instanceof ContactTableRefusal)) throw err;
    throw adviseRadioError(new RadioInterlockError(err.message), {
      retry: 'none',
      sent: 'nothing-sent',
    });
  }
}
