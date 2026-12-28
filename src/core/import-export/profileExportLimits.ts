/**
 * Export-boundary limits projection — the source of truth for per-format/profile
 * cardinality and name-length caps. UI (Radio characteristics, etc.) is one consumer;
 * `resolveWireNames` (`@core/services/resolveWireNames.ts`) is another.
 * Maps per-format `profiles.ts` fields — does not invent caps.
 * `null` = applies but not yet modelled (blank in UI, unmodelled/pass-through for wire
 * name resolution); `'not_used'` = N/A for this profile (the entity kind does not exist
 * on this target).
 */

import type { FormatId } from './types.ts';
import type { PowerLadderEntry } from './profileLadder.ts';
import { OPENGD77_FAMILY_LIMITS } from '@core/radios/opengd77/limits.ts';
import { AT_D890UV_LIMITS } from '@core/radios/anytone/at-d890uv/limits.ts';
import { DM32UV_LIMITS } from '@core/radios/baofeng/dm-32uv/limits.ts';
import { getAnytoneProfile } from './formats/anytone/profiles.ts';
import { getChirpProfile } from './formats/chirp/profiles.ts';
import { getDm32Profile } from './formats/dm32/profiles.ts';
import { getOpenGd77Profile } from './formats/opengd77/profiles.ts';
import { getNeonplugProfile, isNeonplugDm32uvProfile } from './formats/neonplug/profiles.ts';
import { getRadioFoundryProfile } from './formats/radiofoundry/profiles.ts';
import {
  getRadioIoProfile,
  isMm9pdyRt95RadioIoProfileId,
  isMm9pdyUv5rMiniProfileId,
  isRadioIoAtD890uvProfile,
  isRadioIoKtWp12Mm9pdyProfile,
  type RadioIoRt95Profile,
  type RadioIoUv5rMiniProfile,
  isRadioIoDm32uvProfile,
  isRadioIoRadioFoundryProfile,
  isRadioIoOpenGd771701Profile,
  isRadioIoOpenGd77Md9600Profile,
} from './formats/radio-io/profiles.ts';

/** Known number, unknown blank, or not applicable to this radio workflow. */
export type ExportLimitValue = number | null | 'not_used';

export interface SiblingLadder {
  /** Operator-facing label (e.g. "Squelch"). */
  label: string;
  entries: readonly PowerLadderEntry[];
}

export interface ProfileExportLimits {
  formatId: FormatId;
  profileId: string;
  profileLabel: string;

  maxChannels: ExportLimitValue;
  maxZones: ExportLimitValue;
  maxScanLists: ExportLimitValue;
  maxRxGroupLists: ExportLimitValue;
  /** The codeplug's own contact list (written with the codeplug). */
  maxContacts: ExportLimitValue;
  /**
   * The caller-ID lookup bank, written as its own image: the most directory rows a Write sends.
   * Separate from `maxContacts`. `'not_used'` where the target has no such bank.
   */
  maxDigitalIdDatabase: ExportLimitValue;
  maxTalkGroups: ExportLimitValue;
  maxRadioIds: ExportLimitValue;

  zoneMembers: ExportLimitValue;
  scanListMembers: ExportLimitValue;
  rxGroupListMembers: ExportLimitValue;

  nameLengthChannel: ExportLimitValue;
  nameLengthZone: ExportLimitValue;
  nameLengthContact: ExportLimitValue;
  nameLengthTalkGroup: ExportLimitValue;
  nameLengthScanList: ExportLimitValue;
  nameLengthRxGroupList: ExportLimitValue;

  powerLadder: readonly PowerLadderEntry[];
  siblingLadders: readonly SiblingLadder[];
}

/** Wire-name-bearing entity kinds carried by {@link ProfileExportLimits}. */
export type ProfileNameLimitKind =
  'channel' | 'zone' | 'contact' | 'talkGroup' | 'scanList' | 'rxGroupList';

const NAME_LIMIT_FIELD: Record<ProfileNameLimitKind, keyof ProfileExportLimits> = {
  channel: 'nameLengthChannel',
  zone: 'nameLengthZone',
  contact: 'nameLengthContact',
  talkGroup: 'nameLengthTalkGroup',
  scanList: 'nameLengthScanList',
  rxGroupList: 'nameLengthRxGroupList',
};

/** Name-length limit for one entity kind, without a `'not_used'` literal at every call site. */
export function profileNameLimit(
  limits: ProfileExportLimits,
  kind: ProfileNameLimitKind,
): ExportLimitValue {
  return limits[NAME_LIMIT_FIELD[kind]] as ExportLimitValue;
}

function blankDigitalOrganisation(partial: {
  formatId: FormatId;
  profileId: string;
  profileLabel: string;
  maxChannels: number;
  nameLengthChannel: number;
  powerLadder: readonly PowerLadderEntry[];
  siblingLadders?: readonly SiblingLadder[];
  maxZones?: ExportLimitValue;
  maxScanLists?: ExportLimitValue;
  maxRxGroupLists?: ExportLimitValue;
  maxContacts?: ExportLimitValue;
  maxDigitalIdDatabase?: ExportLimitValue;
  maxTalkGroups?: ExportLimitValue;
  maxRadioIds?: ExportLimitValue;
  zoneMembers?: ExportLimitValue;
  scanListMembers?: ExportLimitValue;
  rxGroupListMembers?: ExportLimitValue;
  nameLengthZone?: ExportLimitValue;
  nameLengthContact?: ExportLimitValue;
  nameLengthTalkGroup?: ExportLimitValue;
  nameLengthScanList?: ExportLimitValue;
  nameLengthRxGroupList?: ExportLimitValue;
}): ProfileExportLimits {
  return {
    formatId: partial.formatId,
    profileId: partial.profileId,
    profileLabel: partial.profileLabel,
    maxChannels: partial.maxChannels,
    maxZones: partial.maxZones ?? null,
    maxScanLists: partial.maxScanLists ?? null,
    maxRxGroupLists: partial.maxRxGroupLists ?? null,
    maxContacts: partial.maxContacts ?? null,
    maxDigitalIdDatabase: partial.maxDigitalIdDatabase ?? null,
    maxTalkGroups: partial.maxTalkGroups ?? null,
    maxRadioIds: partial.maxRadioIds ?? null,
    zoneMembers: partial.zoneMembers ?? null,
    scanListMembers: partial.scanListMembers ?? null,
    rxGroupListMembers: partial.rxGroupListMembers ?? null,
    nameLengthChannel: partial.nameLengthChannel,
    nameLengthZone: partial.nameLengthZone ?? null,
    nameLengthContact: partial.nameLengthContact ?? null,
    nameLengthTalkGroup: partial.nameLengthTalkGroup ?? null,
    nameLengthScanList: partial.nameLengthScanList ?? null,
    nameLengthRxGroupList: partial.nameLengthRxGroupList ?? null,
    powerLadder: partial.powerLadder,
    siblingLadders: partial.siblingLadders ?? [],
  };
}

/**
 * The most rows a Write or export puts in a profile's digital ID database, from the
 * profile's `maxDigitalIdDatabase` limit. `undefined` when the profile has no numeric cap
 * (unknown profile, `not_used`, or unspecified). One resolver for every caller, so the
 * Build characteristics page and the directory Write cannot disagree.
 */
export function digitalIdDatabaseCap(formatId: FormatId, profileId: string): number | undefined {
  const cap = getProfileExportLimits(formatId, profileId)?.maxDigitalIdDatabase;
  return typeof cap === 'number' ? cap : undefined;
}

/** Export limits + ladders for a format profile — export boundary only. */
export function getProfileExportLimits(
  formatId: FormatId,
  profileId: string,
): ProfileExportLimits | null {
  try {
    if (formatId === 'radiofoundry') {
      const profile = getRadioFoundryProfile(profileId);
      return blankDigitalOrganisation({
        formatId,
        profileId: profile.id,
        profileLabel: profile.label,
        maxChannels: profile.maxChannels,
        nameLengthChannel: profile.nameLimit,
        powerLadder: profile.powerLadder,
        maxZones: profile.maxZones,
        maxScanLists: 'not_used',
        maxRxGroupLists: profile.maxRxGroupLists,
        maxContacts: profile.maxContacts,
        maxDigitalIdDatabase: 'not_used', // RadioFoundry file carries no ID database
        maxTalkGroups: 'not_used',
        maxRadioIds: profile.maxRadioIds,
        zoneMembers: profile.zoneMembers,
        scanListMembers: 'not_used',
        rxGroupListMembers: profile.rxGroupListMembers,
        nameLengthZone: profile.nameLimit,
        nameLengthContact: profile.nameLimit,
        nameLengthTalkGroup: profile.nameLimit,
        nameLengthRxGroupList: profile.nameLimit,
        nameLengthScanList: 'not_used',
      });
    }

    if (formatId === 'opengd77') {
      const profile = getOpenGd77Profile(profileId);
      return blankDigitalOrganisation({
        formatId,
        profileId: profile.id,
        profileLabel: profile.label,
        maxChannels: profile.maxChannels,
        nameLengthChannel: profile.nameLimit,
        powerLadder: profile.powerLadder,
        maxZones: profile.maxZones,
        maxScanLists: 'not_used',
        maxRxGroupLists: profile.maxRxGroupLists,
        maxContacts: profile.maxContacts,
        maxDigitalIdDatabase: 'not_used', // the CPS zip has no User Database file
        maxTalkGroups: 'not_used',
        zoneMembers: profile.zoneMembers,
        scanListMembers: 'not_used',
        rxGroupListMembers: profile.tgListMembers,
        nameLengthZone: profile.nameLimit,
        nameLengthContact: profile.nameLimit,
        nameLengthTalkGroup: profile.nameLimit,
        nameLengthRxGroupList: profile.rxGroupListNameLimit,
        nameLengthScanList: 'not_used',
      });
    }

    if (formatId === 'dm32') {
      const profile = getDm32Profile(profileId);
      return blankDigitalOrganisation({
        formatId,
        profileId: profile.id,
        profileLabel: profile.label,
        maxChannels: profile.maxChannels,
        nameLengthChannel: profile.nameLimit,
        powerLadder: profile.powerLadder,
        siblingLadders: [{ label: 'Squelch', entries: profile.squelchLadder }],
        maxZones: profile.maxZones,
        maxScanLists: profile.maxScanLists,
        maxRxGroupLists: profile.maxRxGroupLists,
        maxContacts: profile.maxContacts,
        maxDigitalIdDatabase: 'not_used', // the DM32 CSV set has no directory file
        maxTalkGroups: profile.maxTalkGroups,
        maxRadioIds: profile.maxRadioIds,
        zoneMembers: profile.zoneMembers,
        scanListMembers: profile.scanListMembers,
        rxGroupListMembers: profile.rxGroupListMembers,
        nameLengthZone: profile.nameLimit,
        nameLengthContact: profile.nameLimit,
        nameLengthTalkGroup: profile.nameLimit,
        nameLengthScanList: profile.scanListNameLimit,
        nameLengthRxGroupList: profile.rxGroupListNameLimit,
      });
    }

    if (formatId === 'anytone') {
      const profile = getAnytoneProfile(profileId);
      return blankDigitalOrganisation({
        formatId,
        profileId: profile.id,
        profileLabel: profile.label,
        maxChannels: profile.maxChannels,
        nameLengthChannel: profile.nameLimit,
        powerLadder: profile.powerLadder,
        maxZones: profile.maxZones,
        maxScanLists: profile.maxScanLists,
        maxRxGroupLists: profile.maxRxGroupLists,
        // The Contacts list is the talk-group list: one list, shared with talk groups.
        maxContacts: profile.maxTalkGroups,
        maxDigitalIdDatabase: profile.maxDigitalContacts,
        maxRadioIds: AT_D890UV_LIMITS.RADIO_IDS_MAX,
        maxTalkGroups: profile.maxTalkGroups,
        zoneMembers: profile.zoneMembers,
        scanListMembers: profile.scanListMembers,
        rxGroupListMembers: profile.rxGroupListMembers,
        // Anytone profiles carry one field-width `nameLimit` shared by every wire-name
        // column (matches the legacy `resolveMaxNameLength` prefix fallback these preview
        // rows used before `resolveWireNames` existed) — not a per-kind cap to invent.
        nameLengthZone: profile.nameLimit,
        nameLengthContact: profile.nameLimit,
        nameLengthTalkGroup: profile.nameLimit,
        nameLengthScanList: profile.nameLimit,
        nameLengthRxGroupList: profile.nameLimit,
      });
    }

    if (formatId === 'chirp') {
      const profile = getChirpProfile(profileId);
      return {
        formatId,
        profileId: profile.id,
        profileLabel: profile.label,
        maxChannels: profile.maxMemorySlots,
        maxZones: 'not_used',
        maxScanLists: 'not_used',
        maxRxGroupLists: 'not_used',
        maxContacts: 'not_used',
        maxDigitalIdDatabase: 'not_used',
        maxTalkGroups: 'not_used',
        maxRadioIds: 'not_used',
        zoneMembers: 'not_used',
        scanListMembers: 'not_used',
        rxGroupListMembers: 'not_used',
        nameLengthChannel: profile.nameLimit,
        nameLengthZone: 'not_used',
        nameLengthContact: 'not_used',
        nameLengthTalkGroup: 'not_used',
        nameLengthScanList: 'not_used',
        nameLengthRxGroupList: 'not_used',
        powerLadder: profile.powerLadder,
        siblingLadders: [],
      };
    }

    if (formatId === 'neonplug') {
      const profile = getNeonplugProfile(profileId);
      if (isNeonplugDm32uvProfile(profile)) {
        return blankDigitalOrganisation({
          formatId,
          profileId: profile.id,
          profileLabel: profile.label,
          maxChannels: profile.maxChannels,
          nameLengthChannel: profile.nameLimit,
          powerLadder: profile.powerLadder,
          siblingLadders: [{ label: 'Squelch', entries: profile.squelchLadder }],
          maxZones: profile.maxZones,
          maxScanLists: profile.maxScanLists,
          maxRxGroupLists: profile.maxRxGroupLists,
          maxContacts: profile.maxContacts,
          maxDigitalIdDatabase: 'not_used', // NeonPlug exports no directory
          maxTalkGroups: profile.maxTalkGroups,
          maxRadioIds: profile.maxRadioIds,
          zoneMembers: profile.zoneMembers,
          scanListMembers: profile.scanListMembers,
          rxGroupListMembers: profile.rxGroupListMembers,
          nameLengthZone: profile.nameLimit,
          nameLengthContact: profile.nameLimit,
          nameLengthTalkGroup: profile.nameLimit,
          nameLengthScanList: profile.scanListNameLimit,
          nameLengthRxGroupList: profile.rxGroupListNameLimit,
        });
      }
      return {
        formatId,
        profileId: profile.id,
        profileLabel: profile.label,
        maxChannels: profile.maxMemorySlots,
        maxZones: 'not_used',
        maxScanLists: 'not_used',
        maxRxGroupLists: 'not_used',
        maxContacts: 'not_used',
        maxDigitalIdDatabase: 'not_used',
        maxTalkGroups: 'not_used',
        maxRadioIds: 'not_used',
        zoneMembers: 'not_used',
        scanListMembers: 'not_used',
        rxGroupListMembers: 'not_used',
        nameLengthChannel: profile.nameLimit,
        nameLengthZone: 'not_used',
        nameLengthContact: 'not_used',
        nameLengthTalkGroup: 'not_used',
        nameLengthScanList: 'not_used',
        nameLengthRxGroupList: 'not_used',
        powerLadder: profile.powerLadder,
        siblingLadders: [],
      };
    }

    if (formatId === 'radio-io') {
      const profile = getRadioIoProfile(profileId);
      if (isRadioIoRadioFoundryProfile(profile)) {
        return blankDigitalOrganisation({
          formatId,
          profileId: profile.id,
          profileLabel: profile.label,
          maxChannels: profile.maxMemorySlots,
          nameLengthChannel: profile.nameLimit,
          powerLadder: profile.powerLadder,
          maxZones: profile.maxZones,
          maxScanLists: 'not_used',
          maxRxGroupLists: profile.maxRxGroupLists,
          maxContacts: profile.maxContacts,
          maxDigitalIdDatabase: profile.maxDigitalIdDatabase,
          maxTalkGroups: 'not_used',
          maxRadioIds: profile.maxRadioIds,
          zoneMembers: profile.zoneMembers,
          scanListMembers: 'not_used',
          rxGroupListMembers: profile.rxGroupListMembers,
          nameLengthZone: profile.nameLimit,
          nameLengthContact: profile.nameLimit,
          nameLengthTalkGroup: profile.nameLimit,
          nameLengthRxGroupList: profile.nameLimit,
          nameLengthScanList: 'not_used',
        });
      }
      if (isRadioIoDm32uvProfile(profile)) {
        return {
          formatId,
          profileId: profile.id,
          profileLabel: profile.label,
          maxChannels: profile.maxMemorySlots,
          maxZones: profile.maxZones,
          maxScanLists: profile.maxScanLists,
          maxRxGroupLists: profile.maxRxGroupLists,
          maxContacts: profile.maxContacts,
          maxDigitalIdDatabase: DM32UV_LIMITS.ADDRESS_BOOK_WRITE_MAX,
          maxTalkGroups: profile.maxTalkGroups,
          maxRadioIds: profile.maxRadioIds,
          zoneMembers: profile.zoneMembers,
          scanListMembers: profile.scanListMembers,
          rxGroupListMembers: profile.rxGroupListMembers,
          nameLengthChannel: profile.nameLimit,
          nameLengthZone: profile.nameLimit,
          nameLengthContact: profile.nameLimit,
          nameLengthTalkGroup: profile.nameLimit,
          nameLengthScanList:
            profile.maxScanLists === 'not_used' ? 'not_used' : profile.scanListNameLimit,
          nameLengthRxGroupList: profile.rxGroupListNameLimit,
          powerLadder: profile.powerLadder,
          siblingLadders: [],
        };
      }
      if (isRadioIoAtD890uvProfile(profile)) {
        return {
          formatId,
          profileId: profile.id,
          profileLabel: profile.label,
          maxChannels: profile.maxMemorySlots,
          maxZones: profile.maxZones,
          maxScanLists: profile.maxScanLists,
          maxRxGroupLists: profile.maxRxGroupLists,
          // The Contacts list is the talk-group list: one list, shared with talk groups.
          maxContacts: profile.maxTalkGroups,
          maxDigitalIdDatabase: profile.maxDigitalIdDatabase,
          maxTalkGroups: profile.maxTalkGroups,
          maxRadioIds: AT_D890UV_LIMITS.RADIO_IDS_MAX,
          zoneMembers: profile.zoneMembers,
          scanListMembers: profile.scanListMembers,
          rxGroupListMembers: profile.rxGroupListMembers,
          nameLengthChannel: profile.nameLimit,
          nameLengthZone: profile.nameLimit,
          nameLengthContact: profile.nameLimit,
          nameLengthTalkGroup: profile.nameLimit,
          nameLengthScanList: profile.maxScanLists === 'not_used' ? 'not_used' : profile.nameLimit,
          nameLengthRxGroupList: profile.nameLimit,
          powerLadder: profile.powerLadder,
          siblingLadders: [],
        };
      }
      if (isRadioIoOpenGd771701Profile(profile) || isRadioIoOpenGd77Md9600Profile(profile)) {
        return {
          formatId,
          profileId: profile.id,
          profileLabel: profile.label,
          maxChannels: profile.maxMemorySlots,
          maxZones: profile.maxZones,
          maxScanLists: profile.maxScanLists,
          maxRxGroupLists: profile.maxRxGroupLists,
          maxContacts: OPENGD77_FAMILY_LIMITS.CONTACTS_MAX,
          maxDigitalIdDatabase: OPENGD77_FAMILY_LIMITS.USER_DATABASE_MAX,
          // Each talk group is a contact row: no separate talk-group table.
          maxTalkGroups: 'not_used',
          maxRadioIds: null,
          zoneMembers: profile.zoneMembers,
          scanListMembers: profile.scanListMembers,
          rxGroupListMembers: profile.rxGroupListMembers,
          nameLengthChannel: profile.nameLimit,
          nameLengthZone: profile.nameLimit,
          nameLengthContact: profile.nameLimit,
          nameLengthTalkGroup: profile.nameLimit,
          nameLengthScanList: 'not_used',
          nameLengthRxGroupList: OPENGD77_FAMILY_LIMITS.RX_GROUP_NAME_LEN,
          powerLadder: profile.powerLadder,
          siblingLadders: [],
        };
      }
      if (isRadioIoKtWp12Mm9pdyProfile(profile)) {
        return {
          formatId,
          profileId: profile.id,
          profileLabel: profile.label,
          maxChannels: profile.maxMemorySlots,
          maxZones: profile.maxZones,
          maxScanLists: 'not_used',
          maxRxGroupLists: 'not_used',
          maxContacts: 'not_used',
          maxDigitalIdDatabase: 'not_used',
          maxTalkGroups: 'not_used',
          maxRadioIds: 'not_used',
          zoneMembers: profile.zoneMembers,
          scanListMembers: 'not_used',
          rxGroupListMembers: 'not_used',
          nameLengthChannel: profile.nameLimit,
          nameLengthZone: profile.zoneNameLimit,
          nameLengthContact: 'not_used',
          nameLengthTalkGroup: 'not_used',
          nameLengthScanList: 'not_used',
          nameLengthRxGroupList: 'not_used',
          powerLadder: profile.powerLadder,
          siblingLadders: [],
        };
      }
      if (isMm9pdyUv5rMiniProfileId(profile.id)) {
        const mini = profile as RadioIoUv5rMiniProfile;
        return {
          formatId,
          profileId: profile.id,
          profileLabel: profile.label,
          maxChannels: profile.maxMemorySlots,
          maxZones: mini.maxZones ?? 'not_used',
          maxScanLists: 'not_used',
          maxRxGroupLists: 'not_used',
          maxContacts: 'not_used',
          maxDigitalIdDatabase: 'not_used',
          maxTalkGroups: 'not_used',
          maxRadioIds: 'not_used',
          // A zone may hold any of the radio's channels.
          zoneMembers: profile.maxMemorySlots,
          scanListMembers: 'not_used',
          rxGroupListMembers: 'not_used',
          nameLengthChannel: profile.nameLimit,
          nameLengthZone: mini.zoneNameLimit ?? 'not_used',
          nameLengthContact: 'not_used',
          nameLengthTalkGroup: 'not_used',
          nameLengthScanList: 'not_used',
          nameLengthRxGroupList: 'not_used',
          powerLadder: profile.powerLadder,
          siblingLadders: [],
        };
      }
      if (isMm9pdyRt95RadioIoProfileId(profile.id)) {
        const rt95 = profile as RadioIoRt95Profile;
        return {
          formatId,
          profileId: profile.id,
          profileLabel: profile.label,
          maxChannels: profile.maxMemorySlots,
          maxZones: rt95.maxZones ?? 'not_used',
          maxScanLists: 'not_used',
          maxRxGroupLists: 'not_used',
          maxContacts: 'not_used',
          maxDigitalIdDatabase: 'not_used',
          maxTalkGroups: 'not_used',
          maxRadioIds: 'not_used',
          zoneMembers: rt95.zoneMembers ?? 'not_used',
          scanListMembers: 'not_used',
          rxGroupListMembers: 'not_used',
          nameLengthChannel: profile.nameLimit,
          nameLengthZone: rt95.zoneNameLimit ?? 'not_used',
          nameLengthContact: 'not_used',
          nameLengthTalkGroup: 'not_used',
          nameLengthScanList: 'not_used',
          nameLengthRxGroupList: 'not_used',
          powerLadder: profile.powerLadder,
          siblingLadders: [],
        };
      }
      return {
        formatId,
        profileId: profile.id,
        profileLabel: profile.label,
        maxChannels: profile.maxMemorySlots,
        maxZones: 'not_used',
        maxScanLists: 'not_used',
        maxRxGroupLists: 'not_used',
        maxContacts: 'not_used',
        maxDigitalIdDatabase: 'not_used',
        maxTalkGroups: 'not_used',
        maxRadioIds: 'not_used',
        zoneMembers: 'not_used',
        scanListMembers: 'not_used',
        rxGroupListMembers: 'not_used',
        nameLengthChannel: profile.nameLimit,
        nameLengthZone: 'not_used',
        nameLengthContact: 'not_used',
        nameLengthTalkGroup: 'not_used',
        nameLengthScanList: 'not_used',
        nameLengthRxGroupList: 'not_used',
        powerLadder: profile.powerLadder,
        siblingLadders: [],
      };
    }
  } catch {
    return null;
  }

  return null;
}
