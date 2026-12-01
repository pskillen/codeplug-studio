import type { ChannelModeProfileM17, DigitalContact } from '../models/library.ts';
import {
  contactAddressLabel,
  entityHasMode,
  type DigitalModeCarrier,
} from './digitalContactModes.ts';
import { normalizeM17ContactCallsign } from './m17Address.ts';

/**
 * An M17 contact is a digital contact that has the M17 mode (it may have others). Its callsign
 * is its M17 address; M17 has no numeric ID.
 */
export function isM17Contact(entity: DigitalModeCarrier): boolean {
  return entityHasMode(entity, 'm17');
}

/** The M17 contacts of a library or build, in the order given. */
export function m17Contacts<T extends DigitalModeCarrier>(contacts: readonly T[]): T[] {
  return contacts.filter(isM17Contact);
}

/** What identifies the contact on air: each numeric ID, and the callsign for a callsign mode. */
export function digitalContactAddressLabel(
  contact: Pick<DigitalContact, 'modes' | 'digitalId' | 'p25Id' | 'nxdnId' | 'callsign'>,
): string {
  return contactAddressLabel(contact);
}

/**
 * Another M17 contact with the same callsign, if any. Two contacts for one station are allowed
 * (the editor only warns), since a radio shows the first.
 */
export function findM17ContactWithCallsign<
  T extends Pick<DigitalContact, 'id' | 'modes' | 'callsign'>,
>(contacts: readonly T[], callsign: string, exceptId?: string): T | undefined {
  const wanted = normalizeM17ContactCallsign(callsign);
  if (wanted == null) return undefined;
  return contacts.find(
    (row) =>
      row.id !== exceptId &&
      isM17Contact(row) &&
      normalizeM17ContactCallsign(row.callsign) === wanted,
  );
}

export interface ResolvedM17Destination {
  /** The callsign to call, canonical. Empty for broadcast (ALL). */
  destination: string;
  /** The contact the channel points at, when it resolves. */
  contact: Pick<DigitalContact, 'id' | 'name' | 'callsign'> | null;
  /** True when `destinationRef` names a contact that is gone, has no M17 mode, or has no valid callsign. */
  dangling: boolean;
}

/**
 * Who an M17 channel calls. A picked contact gives its current callsign; a missing one falls
 * back to the text stored on the channel.
 */
export function resolveM17Destination<
  T extends Pick<DigitalContact, 'id' | 'name' | 'callsign' | 'modes'>,
>(
  profile: Pick<ChannelModeProfileM17, 'destination' | 'destinationRef'>,
  contacts: readonly T[],
): ResolvedM17Destination {
  const stored = profile.destination ?? '';
  const ref = profile.destinationRef;
  if (ref == null) return { destination: stored, contact: null, dangling: false };
  const contact =
    ref.kind === 'digitalContact' ? contacts.find((row) => row.id === ref.id) : undefined;
  const callsign =
    contact && isM17Contact(contact) ? normalizeM17ContactCallsign(contact.callsign) : null;
  if (!contact || callsign == null) return { destination: stored, contact: null, dangling: true };
  return { destination: callsign, contact, dangling: false };
}

/** How a channel's destination reads: the contact's name with its callsign, a callsign, or ALL. */
export function m17DestinationLabel<
  T extends Pick<DigitalContact, 'id' | 'name' | 'callsign' | 'modes'>,
>(
  profile: Pick<ChannelModeProfileM17, 'destination' | 'destinationRef'>,
  contacts: readonly T[],
): string {
  const resolved = resolveM17Destination(profile, contacts);
  const callsign = resolved.destination || 'ALL';
  const name = resolved.contact?.name.trim();
  return name && name !== callsign ? `${name} (${callsign})` : callsign;
}
