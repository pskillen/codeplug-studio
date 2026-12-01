/**
 * Contact records that are not numeric contacts (RadioFoundry docs/spec/m17-codeplug.md 5).
 * A record whose type byte has bit 7 set is "a contact of kind k": the kind is in bits 0-6 and
 * six address octets sit in the bytes a numeric contact uses for its ID, tone and ring. Kind 6
 * is an M17 contact, whose address is the callsign in base 40. Any other kind is opaque here.
 */

import { normalizeM17ContactCallsign } from '@core/domain/m17Address.ts';
import { CONTACT_RECORD_SIZE } from './layout.ts';
import { encodeM17Destination } from './m17.ts';

/** Type byte bit 7: the record is a mode's contact. */
export const CONTACT_OF_KIND = 0x80;
/** `CONTACT_OF_KIND | 6`. */
export const M17_CONTACT_TYPE = 0x86;
/** The VERSION `features=` token of a firmware that stores M17 contacts. */
export const RADIOFOUNDRY_M17_CONTACTS_FEATURE = 'M17_CONTACTS';

const TYPE_OFFSET = 0x14;
/** Largest 9-character base-40 address; the reserved range starts one above. */
const M17_ADDRESS_MAX = 0xee6b27ffffff;
const BASE40 = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-/.';

/**
 * Bytes 0x10-0x17 of an M17 contact: address octets 0-3, the type, octets 4-5, then 0x01 (no
 * timeslot override in the plain layout). Null when the text is not a contact callsign.
 */
export function encodeM17ContactAddress(callsign: string): Uint8Array | null {
  const canonical = normalizeM17ContactCallsign(callsign);
  if (canonical == null) return null;
  const address = encodeM17Destination(canonical);
  if (!address) return null;
  const out = new Uint8Array(8);
  out.set(address.subarray(0, 4), 0);
  out[4] = M17_CONTACT_TYPE;
  out.set(address.subarray(4, 6), 5);
  out[7] = 0x01;
  return out;
}

/**
 * The callsign of an M17 contact record, from its bytes 0x10-0x17. Null when the type is not
 * 0x86 or the address is 0, has a leading space, or is in the broadcast or reserved range: the
 * radio keeps such a record but never lists it.
 */
export function decodeM17ContactAddress(tail: Uint8Array): string | null {
  if (tail.length < 8 || tail[4] !== M17_CONTACT_TYPE) return null;
  let value = 0;
  for (const byte of [tail[0]!, tail[1]!, tail[2]!, tail[3]!, tail[5]!, tail[6]!]) {
    value = value * 256 + byte;
  }
  if (value === 0 || value > M17_ADDRESS_MAX || value % 40 === 0) return null;
  let text = '';
  for (let n = value; n > 0; n = Math.floor(n / 40)) text += BASE40[n % 40]!;
  return text;
}

/** True for a slot holding a contact of some kind: a name, and a type with bit 7 that is not 0x80 or 0xFF (both read as empty). */
export function isKindContactRecord(record: Uint8Array): boolean {
  const type = record[TYPE_OFFSET] ?? 0xff;
  return (
    record[0] !== 0xff &&
    (type & CONTACT_OF_KIND) !== 0 &&
    type !== CONTACT_OF_KIND &&
    type !== 0xff
  );
}

export interface ContactTableMerge {
  /** The table to write: `ours`, with the radio's kept records put in slots this write leaves empty. */
  table: Uint8Array;
  /** Radio records kept in their own slot. */
  kept: number;
  /** Radio records moved to a free slot because this write fills theirs. */
  moved: number;
  /** Radio records lost: no free slot was left. */
  lost: number;
}

/**
 * Keep the contacts on the radio that this write neither holds nor understands.
 *
 * `ours` is the table this write would store and `owned` says, per slot, whether the write
 * owns it (an unowned slot keeps the radio's bytes whatever they are). The radio's kind
 * contacts (type bit 7) survive byte for byte: in their own slot when the write leaves it
 * empty, otherwise in the first empty slot after it. Nothing points at a kind contact by slot,
 * so moving one is safe.
 *
 * M17 contacts are the exception when this write stores M17 contacts of its own: then the
 * codeplug is the list, and the radio's M17 records are replaced, so one deleted in the
 * library does not come back on every write. With no M17 contact in the write, the radio's are
 * kept like any other kind.
 */
export function mergeRadioKindContacts(
  ours: Uint8Array,
  owned: readonly boolean[],
  radio: Uint8Array,
): ContactTableMerge {
  const slots = Math.floor(ours.length / CONTACT_RECORD_SIZE);
  const table = ours.slice();
  const at = (bytes: Uint8Array, slot: number) =>
    bytes.subarray(slot * CONTACT_RECORD_SIZE, (slot + 1) * CONTACT_RECORD_SIZE);

  let writesM17 = false;
  for (let slot = 0; slot < slots && !writesM17; slot += 1) {
    const record = at(ours, slot);
    writesM17 =
      owned[slot] === true &&
      isKindContactRecord(record) &&
      record[TYPE_OFFSET] === M17_CONTACT_TYPE;
  }

  const free: number[] = [];
  const stay: number[] = [];
  const displaced: number[] = [];
  for (let slot = 0; slot < slots; slot += 1) {
    const mine = at(ours, slot);
    const emptyHere = owned[slot] === true && mine[0] === 0xff;
    const theirs = at(radio, slot);
    const keep =
      isKindContactRecord(theirs) && !(writesM17 && theirs[TYPE_OFFSET] === M17_CONTACT_TYPE);
    if (!owned[slot]) continue;
    if (keep && emptyHere) stay.push(slot);
    else if (keep) displaced.push(slot);
    else if (emptyHere) free.push(slot);
  }
  for (const slot of stay) at(table, slot).set(at(radio, slot));
  let moved = 0;
  for (const slot of displaced) {
    // The first free slot after its own, so a later write that shrinks leaves it where it is.
    const index = free.findIndex((candidate) => candidate > slot);
    const target = index >= 0 ? free.splice(index, 1)[0] : free.shift();
    if (target == null) break;
    at(table, target).set(at(radio, slot));
    moved += 1;
  }
  return { table, kept: stay.length, moved, lost: displaced.length - moved };
}
