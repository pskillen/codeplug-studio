import type { FormatId } from './types.ts';
import {
  CHIRP_PROFILES,
  getChirpProfile,
  resolveChirpExportProfileId,
  type ChirpRadioProfile,
} from './formats/chirp/profiles.ts';
import { DM32_PROFILES, getDm32Profile, type Dm32RadioProfile } from './formats/dm32/profiles.ts';
import {
  OPENGD77_PROFILES,
  getOpenGd77Profile,
  type OpenGd77RadioProfile,
} from './formats/opengd77/profiles.ts';
import {
  ANYTONE_PROFILES,
  getAnytoneProfile,
  type AnytoneRadioProfile,
} from './formats/anytone/profiles.ts';
import {
  NEONPLUG_PROFILES,
  getNeonplugProfile,
  isNeonplugDm32uvProfile,
  type NeonplugRadioProfile,
} from './formats/neonplug/profiles.ts';
import {
  RADIOFOUNDRY_PROFILES,
  getRadioFoundryProfile,
  isRadioFoundryRadioIoProfileId,
  type RadioFoundryRadioProfile,
} from './formats/radiofoundry/profiles.ts';
import {
  RADIO_IO_PROFILES,
  getRadioIoProfile,
  isAtD890RadioIoProfileId,
  isDm32RadioIoProfileId,
  isMm9pdyAtD890RadioIoProfileId,
  isMm9pdyDm32RadioIoProfileId,
  isMm9pdyRt95RadioIoProfileId,
  isMm9pdyUv5rMiniProfileId,
  isRt95RadioIoProfileId,
  isFlatMemoryStockRadioIoProfileId,
  isOpenUv5rMiniProfileId,
  isUv5rMiniRadioIoProfileId,
  radioIoChannelDescriptionLimit,
  uv5rMiniProfileWritesZoneTable,
  isRadioIoAtD890uvProfile,
  isRadioIoDm32uvProfile,
  isRadioIoRadioFoundryProfile,
  isRadioIoOpenGd771701Profile,
  type RadioIoRadioProfile,
} from './formats/radio-io/profiles.ts';

export interface FormatProfileOption {
  profileId: string;
  label: string;
  formatId: FormatId;
  /** Wire limits summary for UI hints — export boundary only. */
  nameLimit?: number;
  maxChannels?: number;
}

/** Radio variant profiles for a CPS format — UI and export adapters. */
export function getFormatProfiles(formatId: 'opengd77'): FormatProfileOption[];
export function getFormatProfiles(formatId: 'dm32'): FormatProfileOption[];
export function getFormatProfiles(formatId: 'chirp'): FormatProfileOption[];
export function getFormatProfiles(formatId: 'anytone'): FormatProfileOption[];
export function getFormatProfiles(formatId: 'neonplug'): FormatProfileOption[];
export function getFormatProfiles(formatId: 'radiofoundry'): FormatProfileOption[];
export function getFormatProfiles(formatId: 'radio-io'): FormatProfileOption[];
export function getFormatProfiles(formatId: FormatId): FormatProfileOption[];
export function getFormatProfiles(formatId: FormatId): FormatProfileOption[] {
  if (formatId === 'opengd77') {
    return OPENGD77_PROFILES.map(openGd77ProfileToOption);
  }
  if (formatId === 'dm32') {
    return DM32_PROFILES.map(dm32ProfileToOption);
  }
  if (formatId === 'chirp') {
    return CHIRP_PROFILES.map(chirpProfileToOption);
  }
  if (formatId === 'anytone') {
    return ANYTONE_PROFILES.map(anytoneProfileToOption);
  }
  if (formatId === 'neonplug') {
    return NEONPLUG_PROFILES.map(neonplugProfileToOption);
  }
  if (formatId === 'radiofoundry') {
    return RADIOFOUNDRY_PROFILES.map(radioFoundryProfileToOption);
  }
  if (formatId === 'radio-io') {
    return RADIO_IO_PROFILES.map(radioIoProfileToOption);
  }
  return [];
}

function openGd77ProfileToOption(profile: OpenGd77RadioProfile): FormatProfileOption {
  return {
    profileId: profile.id,
    label: profile.label,
    formatId: 'opengd77',
    nameLimit: profile.nameLimit,
    maxChannels: profile.maxChannels,
  };
}

function dm32ProfileToOption(profile: Dm32RadioProfile): FormatProfileOption {
  return {
    profileId: profile.id,
    label: profile.label,
    formatId: 'dm32',
    nameLimit: profile.nameLimit,
    maxChannels: profile.maxChannels,
  };
}

function chirpProfileToOption(profile: ChirpRadioProfile): FormatProfileOption {
  return {
    profileId: profile.id,
    label: profile.label,
    formatId: 'chirp',
    nameLimit: profile.nameLimit,
    maxChannels: profile.maxMemorySlots,
  };
}

function anytoneProfileToOption(profile: AnytoneRadioProfile): FormatProfileOption {
  return {
    profileId: profile.id,
    label: profile.label,
    formatId: 'anytone',
    nameLimit: profile.nameLimit,
    maxChannels: profile.maxChannels,
  };
}

function neonplugProfileToOption(profile: NeonplugRadioProfile): FormatProfileOption {
  if (isNeonplugDm32uvProfile(profile)) {
    return {
      profileId: profile.id,
      label: profile.label,
      formatId: 'neonplug',
      nameLimit: profile.nameLimit,
      maxChannels: profile.maxChannels,
    };
  }
  return {
    profileId: profile.id,
    label: profile.label,
    formatId: 'neonplug',
    nameLimit: profile.nameLimit,
    maxChannels: profile.maxMemorySlots,
  };
}

function radioFoundryProfileToOption(profile: RadioFoundryRadioProfile): FormatProfileOption {
  return {
    profileId: profile.id,
    label: profile.label,
    formatId: 'radiofoundry',
    nameLimit: profile.nameLimit,
    maxChannels: profile.maxChannels,
  };
}

function radioIoProfileToOption(profile: RadioIoRadioProfile): FormatProfileOption {
  return {
    profileId: profile.id,
    label: profile.label,
    formatId: 'radio-io',
    nameLimit: profile.nameLimit,
    maxChannels: profile.maxMemorySlots,
  };
}

/** Scan list member cap for zone-derived scan UI — export boundary only. */
export function scanListMemberCapForProfile(formatId: FormatId, profileId: string): number {
  if (formatId === 'dm32') {
    return getDm32Profile(profileId).scanListMembers;
  }
  if (formatId === 'anytone') {
    return getAnytoneProfile(profileId).scanListMembers;
  }
  if (formatId === 'neonplug') {
    const profile = getNeonplugProfile(profileId);
    if (isNeonplugDm32uvProfile(profile)) return profile.scanListMembers;
  }
  if (formatId === 'radio-io') {
    try {
      const profile = getRadioIoProfile(profileId);
      if (isRadioIoDm32uvProfile(profile)) {
        return typeof profile.scanListMembers === 'number' ? profile.scanListMembers : 0;
      }
      if (isRadioIoAtD890uvProfile(profile)) {
        return typeof profile.scanListMembers === 'number' ? profile.scanListMembers : 0;
      }
    } catch {
      /* fall through */
    }
  }
  return 16;
}

/** Read-only wire-limit summary for build detail UI — export boundary only. */
export function formatProfileWireHint(formatId: FormatId, profileId: string): string | null {
  if (formatId === 'opengd77') {
    try {
      const profile = getOpenGd77Profile(profileId);
      return `${profile.nameLimit}-char wire names · ${profile.maxChannels} channels max · ${profile.zoneMembers} zone members`;
    } catch {
      return null;
    }
  }
  if (formatId === 'dm32') {
    try {
      const profile = getDm32Profile(profileId);
      return `${profile.nameLimit}-char wire names · ${profile.maxChannels} channels max · ${profile.rxGroupListMembers} RX list members · ${profile.scanListMembers} scan members`;
    } catch {
      return null;
    }
  }
  if (formatId === 'chirp') {
    try {
      const profile = getChirpProfile(profileId);
      return `${profile.nameLimit}-char wire names · ${profile.maxMemorySlots} memory slots`;
    } catch {
      return null;
    }
  }
  if (formatId === 'anytone') {
    try {
      const profile = getAnytoneProfile(profileId);
      return `${profile.nameLimit}-char wire names · ${profile.maxChannels} channels max · ${profile.scanListMembers} scan members`;
    } catch {
      return null;
    }
  }
  if (formatId === 'neonplug') {
    try {
      const profile = getNeonplugProfile(profileId);
      if (isNeonplugDm32uvProfile(profile)) {
        return `${profile.nameLimit}-char wire names · ${profile.maxChannels} channels max · ${profile.rxGroupListMembers} RX list members · ${profile.scanListMembers} scan members`;
      }
      return `${profile.nameLimit}-char wire names · ${profile.maxMemorySlots} memory slots`;
    } catch {
      return null;
    }
  }
  if (formatId === 'radio-io') {
    try {
      const profile = getRadioIoProfile(profileId);
      if (isRadioIoDm32uvProfile(profile)) {
        return `${profile.nameLimit}-char wire names · ${profile.maxMemorySlots} channels max · Web Serial`;
      }
      if (isRadioIoAtD890uvProfile(profile)) {
        return `${profile.nameLimit}-char wire names · ${profile.maxMemorySlots} channels max · Web Serial`;
      }
      if (isRadioIoOpenGd771701Profile(profile)) {
        return `${profile.nameLimit}-char wire names · ${profile.maxMemorySlots} channels max · Web Serial`;
      }
      if (isRadioIoRadioFoundryProfile(profile)) {
        return `${profile.nameLimit}-char wire names · ${profile.maxMemorySlots} channels max · Web Serial`;
      }
      return `${profile.nameLimit}-char wire names · ${profile.maxMemorySlots} memory slots · Web Serial only`;
    } catch {
      return null;
    }
  }
  if (formatId === 'radiofoundry') {
    try {
      const profile = getRadioFoundryProfile(profileId);
      return `${profile.nameLimit}-char names · ${profile.maxChannels} channels · codeplug.bin`;
    } catch {
      return null;
    }
  }
  return null;
}

export {
  RADIOFOUNDRY_PROFILES,
  resolveRadioFoundryProfile,
} from './formats/radiofoundry/profiles.ts';
export {
  isAtD890RadioIoProfileId,
  isDm32RadioIoProfileId,
  isRadioFoundryRadioIoProfileId,
  isMm9pdyAtD890RadioIoProfileId,
  isMm9pdyDm32RadioIoProfileId,
  isMm9pdyRt95RadioIoProfileId,
  isMm9pdyUv5rMiniProfileId,
  isOpenUv5rMiniProfileId,
  isRt95RadioIoProfileId,
  isFlatMemoryStockRadioIoProfileId,
  isUv5rMiniRadioIoProfileId,
  radioIoChannelDescriptionLimit,
  resolveChirpExportProfileId,
  uv5rMiniProfileWritesZoneTable,
};
export { rt95Mm9pdyChannelDescription, toRt95Ascii } from './formats/radio-io/rt95Mm9pdyText.ts';
