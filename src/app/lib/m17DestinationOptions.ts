import type { ChannelModeProfileM17, DigitalContact, EntityRef } from '@core/models/library.ts';
import { M17_FIXED_DESTINATIONS, normalizeM17Destination } from '@core/domain/m17Address.ts';
import { m17Contacts, resolveM17Destination } from '@core/domain/m17Contacts.ts';

/** UI wording for the M17 destination picker, in one place. */
export const M17_DESTINATION_LABEL = 'Destination';
export const M17_DESTINATION_HINT =
  'Pick ALL, a gateway command or one of your M17 contacts, or type a callsign (e.g. M17-M17 A).';
export const M17_DESTINATION_GROUPS = {
  fixed: 'Fixed',
  contacts: 'Contacts',
  typed: 'Typed',
} as const;

const FIXED = 'fixed:';
const CONTACT = 'contact:';
const TYPED = 'typed:';

export interface M17DestinationOption {
  value: string;
  label: string;
}

export interface M17DestinationGroup {
  group: string;
  items: M17DestinationOption[];
}

type DestinationFields = Pick<ChannelModeProfileM17, 'destination' | 'destinationRef'>;
type ContactFields = Pick<DigitalContact, 'id' | 'name' | 'callsign' | 'modes'>;

function isFixed(callsign: string): boolean {
  return (M17_FIXED_DESTINATIONS as readonly string[]).includes(callsign);
}

/** Canonical typed callsign, or null when the text is blank, a fixed entry or not an address. */
function typedCallsign(text: string): string | null {
  const callsign = normalizeM17Destination(text);
  if (callsign == null || callsign === '' || isFixed(callsign)) return null;
  return callsign;
}

/** The select value for a profile. Blank and ALL are the fixed ALL row. */
export function m17DestinationValue(
  profile: DestinationFields,
  contacts: readonly ContactFields[],
): string {
  const resolved = resolveM17Destination(profile, contacts);
  if (resolved.contact) return `${CONTACT}${resolved.contact.id}`;
  const callsign = normalizeM17Destination(profile.destination ?? '');
  if (callsign === '') return `${FIXED}ALL`;
  if (callsign != null && isFixed(callsign)) return `${FIXED}${callsign}`;
  // Text that is not an address is kept as typed, so the field can show it with its error.
  return `${TYPED}${callsign ?? profile.destination}`;
}

/**
 * Three groups: the fixed rows, the library's M17 contacts, then a typed callsign. The typed
 * group holds the channel's own typed destination and whatever valid callsign is in the search
 * box, so typing one and pressing Enter picks it.
 */
export function m17DestinationOptions(
  profile: DestinationFields,
  contacts: readonly ContactFields[],
  search = '',
): M17DestinationGroup[] {
  const groups: M17DestinationGroup[] = [
    {
      group: M17_DESTINATION_GROUPS.fixed,
      items: M17_FIXED_DESTINATIONS.map((callsign) => ({
        value: `${FIXED}${callsign}`,
        label: callsign,
      })),
    },
  ];
  const contactItems = m17Contacts(contacts).map((contact) => ({
    value: `${CONTACT}${contact.id}`,
    label: contact.name.trim() ? `${contact.name} (${contact.callsign})` : contact.callsign,
  }));
  if (contactItems.length > 0) {
    groups.push({ group: M17_DESTINATION_GROUPS.contacts, items: contactItems });
  }
  const typed = new Map<string, M17DestinationOption>();
  const current = m17DestinationValue(profile, contacts);
  if (current.startsWith(TYPED)) {
    typed.set(current, { value: current, label: current.slice(TYPED.length) });
  }
  const searched = typedCallsign(search);
  if (searched != null) {
    typed.set(`${TYPED}${searched}`, { value: `${TYPED}${searched}`, label: searched });
  }
  if (typed.size > 0) {
    groups.push({ group: M17_DESTINATION_GROUPS.typed, items: [...typed.values()] });
  }
  return groups;
}

/**
 * The profile fields for a picked value. A contact sets the ref and keeps its callsign as the
 * stored text; a fixed row or typed callsign sets the text and clears the ref (undefined, so the
 * field is not stored). Null (cleared) is ALL.
 */
export function m17DestinationPatch(
  value: string | null,
  contacts: readonly ContactFields[],
): { destination: string; destinationRef: EntityRef | undefined } {
  if (value?.startsWith(CONTACT)) {
    const id = value.slice(CONTACT.length);
    const contact = contacts.find((row) => row.id === id);
    if (contact) {
      return {
        destination: normalizeM17Destination(contact.callsign) ?? contact.callsign,
        destinationRef: { kind: 'digitalContact', id },
      };
    }
  }
  if (value?.startsWith(TYPED)) {
    const text = value.slice(TYPED.length);
    return { destination: normalizeM17Destination(text) ?? text, destinationRef: undefined };
  }
  if (value?.startsWith(FIXED)) {
    const callsign = value.slice(FIXED.length);
    return { destination: callsign === 'ALL' ? '' : callsign, destinationRef: undefined };
  }
  return { destination: '', destinationRef: undefined };
}
