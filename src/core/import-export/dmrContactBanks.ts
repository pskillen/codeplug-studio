import { libraryDigitalIdSet } from '@core/domain/digitalIdDirectoryProjection.ts';
import type { DigitalChannelMode } from '@core/models/libraryTypes.ts';
import {
  contactAsMode,
  contactIdForMode,
  entityHasMode,
  entityModes,
  type DigitalModeCarrier,
} from '@core/domain/digitalContactModes.ts';
import type { AssembledBuild } from '@core/services/assemble.ts';
import { pushGeneralInfoWarning, pushGeneralWarning, type ExportWarning } from './exportWarning.ts';

/**
 * A talk group carries one digital `mode`, a contact one or more `modes`; the factories default
 * to `'dmr'`. A row with neither (older data) is treated as DMR.
 */
export function isDmrDigitalEntity(entity: DigitalModeCarrier): boolean {
  return entityHasMode(entity, 'dmr');
}

/** True when the entity has `mode` (a contact may have several); a row with no mode counts as DMR. */
export function isDigitalEntityOfMode(
  entity: DigitalModeCarrier,
  mode: DigitalChannelMode,
): boolean {
  return entityHasMode(entity, mode);
}

/**
 * DMR IDs of the build's DMR contacts: the set an ID-database directory row is skipped against.
 * Non-DMR contacts are not written, so a directory row sharing one's ID must still be written.
 */
export function dmrContactDigitalIdSet(
  contacts: readonly {
    entity: DigitalModeCarrier & {
      digitalId: number;
      p25Id?: number | null;
      nxdnId?: number | null;
    };
  }[],
): Set<number> {
  return libraryDigitalIdSet(
    contacts
      .filter((row) => isDmrDigitalEntity(row.entity))
      .map((row) => ({ digitalId: contactIdForMode(row.entity, 'dmr') })),
  );
}

/**
 * Keep only the talk groups and contacts of one digital `mode`, for a radio whose talk-group and
 * contact banks are per mode (the AT-D890: a DMR bank and an NXDN bank). A contact with several
 * modes is kept as its one-mode view (`contactAsMode`): the same id, `digitalId` holding that
 * mode's ID, so the writer sees an ordinary one-mode contact. RX group lists lose their members
 * without the mode, and channel TX contacts that point at a skipped entry no longer resolve (no
 * contact).
 *
 * DMR (the default bank): pushes one warning when anything is skipped. With `quiet`, nothing is
 * pushed: the NXDN caller reports what it drops from the lists it actually writes, since a DMR
 * talk group is not an NXDN problem.
 */
export function keepDigitalModeTalkGroupsAndContacts(
  assembled: AssembledBuild,
  mode: DigitalChannelMode,
  warnings: ExportWarning[],
  options?: { quiet?: boolean },
): AssembledBuild {
  const talkGroups = assembled.talkGroups.filter((row) => isDigitalEntityOfMode(row.entity, mode));
  const digitalContacts = assembled.digitalContacts
    .filter((row) => isDigitalEntityOfMode(row.entity, mode))
    .map((row) => ({ ...row, entity: contactAsMode(row.entity, mode) }));
  const skippedTalkGroups = assembled.talkGroups.length - talkGroups.length;
  const skippedContacts = assembled.digitalContacts.length - digitalContacts.length;
  if (skippedTalkGroups === 0 && skippedContacts === 0) {
    return { ...assembled, digitalContacts };
  }

  const skippedIds = new Set<string>();
  for (const row of assembled.talkGroups) {
    if (!isDigitalEntityOfMode(row.entity, mode)) skippedIds.add(row.entity.id);
  }
  for (const row of assembled.digitalContacts) {
    if (!isDigitalEntityOfMode(row.entity, mode)) skippedIds.add(row.entity.id);
  }
  if (options?.quiet !== true) {
    let channelsWithoutContact = 0;
    for (const row of assembled.channels) {
      const callsSkipped = row.entity.modeProfiles.some(
        (profile) =>
          profile.mode === 'dmr' &&
          profile.contactRef != null &&
          skippedIds.has(profile.contactRef.id),
      );
      if (callsSkipped) channelsWithoutContact++;
    }

    const channelNote =
      channelsWithoutContact > 0
        ? `; ${channelsWithoutContact} DMR channel(s) that call one are written with no TX contact`
        : '';
    pushGeneralWarning(
      warnings,
      `${skippedTalkGroups} talk group(s) and ${skippedContacts} contact(s) are not DMR (e.g. NXDN) and were left out of the radio's DMR contact lists and RX group lists${channelNote}`,
      'Contacts and directories',
    );
  }

  // RX group lists drive both the radio's RX lists and the per-member channel fan-out, so drop
  // other-mode members here rather than in each consumer.
  const rxGroupLists = assembled.rxGroupLists.map((row) => {
    const members = row.entity.members.filter((member) => !skippedIds.has(member.ref.id));
    return members.length === row.entity.members.length
      ? row
      : { ...row, entity: { ...row.entity, members } };
  });

  return { ...assembled, talkGroups, digitalContacts, rxGroupLists };
}

/**
 * Keep only DMR talk groups and contacts for a radio whose talk-group and contact banks are
 * DMR-only. Pushes one warning when anything is skipped.
 */
export function keepDmrTalkGroupsAndContacts(
  assembled: AssembledBuild,
  warnings: ExportWarning[],
): AssembledBuild {
  return keepDigitalModeTalkGroupsAndContacts(assembled, 'dmr', warnings);
}

/** File formats whose talk-group and contact lists hold DMR only. */
const FORMATS_WITH_DMR_ONLY_BANKS: ReadonlySet<string> = new Set([
  'anytone',
  'dm32',
  'opengd77',
  'neonplug',
]);

/** Cable profiles whose talk-group and contact lists hold DMR only, by profile id prefix. */
const RADIO_IO_PROFILES_WITH_DMR_ONLY_BANKS: readonly string[] = [
  'radio-io-at-d890uv',
  'radio-io-dm32uv',
  'radio-io-opengd77',
];

/**
 * True when the format (or, for a cable write, the profile) writes talk groups and contacts as
 * DMR and nothing else, so everything it writes must first go through
 * `keepDmrTalkGroupsAndContacts`. Without that cut an NXDN-only or P25-only contact would be
 * written as a DMR contact with ID 0.
 */
export function hasDmrOnlyContactBanks(formatId: string, profileId?: string | null): boolean {
  if (FORMATS_WITH_DMR_ONLY_BANKS.has(formatId)) return true;
  return (
    profileId != null &&
    RADIO_IO_PROFILES_WITH_DMR_ONLY_BANKS.some((prefix) => profileId.startsWith(prefix))
  );
}

/** Formats whose contact list can hold an M17 contact (a callsign, no numeric ID). */
const FORMATS_WITH_M17_CONTACTS: ReadonlySet<string> = new Set(['radiofoundry']);

export function formatWritesM17Contacts(formatId: string): boolean {
  return FORMATS_WITH_M17_CONTACTS.has(formatId);
}

export function m17ContactsLeftOutNote(count: number): string {
  return count === 1
    ? '1 M17 contact was left out: this format has no M17 contacts.'
    : `${count} M17 contacts were left out: this format has no M17 contacts.`;
}

/** A contact whose only mode is M17: nothing a format without callsign contacts can write. */
export function isM17OnlyContact(entity: DigitalModeCarrier): boolean {
  return entityModes(entity).every((mode) => mode === 'm17');
}

/**
 * Drop M17-only contacts for a format that has nowhere to put a callsign contact, with one info
 * note. They have no numeric ID, so writing one as a DMR contact would give a contact with ID 0.
 * RX group lists lose those members too. A contact that has M17 and another mode stays: the
 * format's own mode cut decides whether it is written.
 */
export function leaveOutM17Contacts(
  assembled: AssembledBuild,
  warnings: ExportWarning[],
): AssembledBuild {
  const skippedIds = new Set<string>();
  for (const row of assembled.digitalContacts) {
    if (isM17OnlyContact(row.entity)) skippedIds.add(row.entity.id);
  }
  if (skippedIds.size === 0) return assembled;
  pushGeneralInfoWarning(
    warnings,
    m17ContactsLeftOutNote(skippedIds.size),
    'Contacts and directories',
  );
  const rxGroupLists = assembled.rxGroupLists.map((row) => {
    const members = row.entity.members.filter((member) => !skippedIds.has(member.ref.id));
    return members.length === row.entity.members.length
      ? row
      : { ...row, entity: { ...row.entity, members } };
  });
  return {
    ...assembled,
    digitalContacts: assembled.digitalContacts.filter((row) => !skippedIds.has(row.entity.id)),
    rxGroupLists,
  };
}
