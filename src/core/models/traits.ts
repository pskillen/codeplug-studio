export const BuildCapabilityTrait = {
  ZoneGrouping: 'zoneGrouping',
  FlatMemoryList: 'flatMemoryList',
  PerChannelScanFlag: 'perChannelScanFlag',
  /** Zone-derived scan list synthesis (e.g. DM32 Scan.csv from zone members + default scan inclusion). */
  ScanLists: 'scanLists',
  /** First-class library scan lists + per-channel scan list FK (e.g. Anytone ScanList.CSV). */
  DedicatedScanLists: 'dedicatedScanLists',
  ZoneAsScanList: 'zoneAsScanList',
  /**
   * Each zone carries its own scan set (which members scan in that zone), separate from the
   * per-channel scan flag that applies in All channels. Zones over a flat channel list on
   * MM9PDY firmware (RT95, UV-5R Mini). Gates the Zones page's "Scan in this zone" control.
   */
  ZoneScanSet: 'zoneScanSet',
  MultiTalkGroupPerChannel: 'multiTalkGroupPerChannel',
  /**
   * Contact bank carries per-slot talk-group clones (Force TS1/TS2) because RX-group
   * members cannot store timeslot override on the wire (OpenGD77-class firmware).
   */
  TalkGroupTimeslotClones: 'talkGroupTimeslotClones',
  MxNChannelExpansion: 'mxnChannelExpansion',
  /**
   * Firmware has a selectable contact list separate from an incoming-call ID lookup store.
   * Gates the dual-bank Write / CPS directory UX.
   */
  SeparateDigitalIdList: 'separateDigitalIdList',
  /**
   * The incoming-call ID database Write can include fewer fields per record (a smaller, faster
   * Write). Gates the build's "ID database fields" setting; the library keeps every field.
   */
  IdDatabaseFieldChoice: 'idDatabaseFieldChoice',
} as const;

export type BuildCapabilityTrait = (typeof BuildCapabilityTrait)[keyof typeof BuildCapabilityTrait];

export interface TraitProfile {
  profileId: string;
  formatId: string;
  label: string;
  traits: readonly BuildCapabilityTrait[];
}

/** RadioFoundry on every board: zone is the scan, multi-talk-group channels, separate digital IDs. */
function radioFoundryTraitProfile(
  profileId: string,
  formatId: 'radio-io' | 'radiofoundry',
  label: string,
): TraitProfile {
  return {
    profileId,
    formatId,
    label,
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.MultiTalkGroupPerChannel,
      BuildCapabilityTrait.TalkGroupTimeslotClones,
      BuildCapabilityTrait.SeparateDigitalIdList,
    ],
  };
}

export const TRAIT_PROFILES: Record<string, TraitProfile> = {
  'opengd77-1701': {
    profileId: 'opengd77-1701',
    formatId: 'opengd77',
    label: 'OpenGD77 (1701)',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.MultiTalkGroupPerChannel,
      BuildCapabilityTrait.TalkGroupTimeslotClones,
      BuildCapabilityTrait.SeparateDigitalIdList,
    ],
  },
  'opengd77-md9600': {
    profileId: 'opengd77-md9600',
    formatId: 'opengd77',
    label: 'OpenGD77 (MD9600)',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.MultiTalkGroupPerChannel,
      BuildCapabilityTrait.TalkGroupTimeslotClones,
      BuildCapabilityTrait.SeparateDigitalIdList,
    ],
  },
  'dm32-baofeng-dm32uv': {
    profileId: 'dm32-baofeng-dm32uv',
    formatId: 'dm32',
    label: 'Baofeng DM-32UV',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ScanLists,
      BuildCapabilityTrait.MxNChannelExpansion,
      BuildCapabilityTrait.SeparateDigitalIdList,
    ],
  },
  'chirp-uv5r': {
    profileId: 'chirp-uv5r',
    formatId: 'chirp',
    label: 'Baofeng UV-5R Mini',
    traits: [BuildCapabilityTrait.FlatMemoryList, BuildCapabilityTrait.PerChannelScanFlag],
  },
  'chirp-rt95': {
    profileId: 'chirp-rt95',
    formatId: 'chirp',
    label: 'Retevis RT95 VOX',
    traits: [BuildCapabilityTrait.FlatMemoryList, BuildCapabilityTrait.PerChannelScanFlag],
  },
  'chirp-kt-wp12': {
    profileId: 'chirp-kt-wp12',
    formatId: 'chirp',
    label: 'QYT KT-WP12',
    traits: [BuildCapabilityTrait.FlatMemoryList, BuildCapabilityTrait.PerChannelScanFlag],
  },
  'chirp-uv21': {
    profileId: 'chirp-uv21',
    formatId: 'chirp',
    label: 'Baofeng UV-21Pro V2',
    traits: [BuildCapabilityTrait.FlatMemoryList, BuildCapabilityTrait.PerChannelScanFlag],
  },
  'anytone-at-d890uv': {
    profileId: 'anytone-at-d890uv',
    formatId: 'anytone',
    label: 'Anytone AT-D890UV',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.DedicatedScanLists,
      BuildCapabilityTrait.MxNChannelExpansion,
      BuildCapabilityTrait.SeparateDigitalIdList,
    ],
  },
  'neonplug-dm32uv': {
    profileId: 'neonplug-dm32uv',
    formatId: 'neonplug',
    label: 'Baofeng DM-32UV (NeonPlug)',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ScanLists,
      BuildCapabilityTrait.MxNChannelExpansion,
      BuildCapabilityTrait.SeparateDigitalIdList,
    ],
  },
  'neonplug-uv5rmini': {
    profileId: 'neonplug-uv5rmini',
    formatId: 'neonplug',
    label: 'Baofeng UV-5R Mini (NeonPlug)',
    traits: [BuildCapabilityTrait.FlatMemoryList, BuildCapabilityTrait.PerChannelScanFlag],
  },
  /** Web Serial direct-write — not a CPS file pathway. */
  'radio-io-uv5r-mini': {
    profileId: 'radio-io-uv5r-mini',
    formatId: 'radio-io',
    label: 'Baofeng UV-5R Mini',
    traits: [BuildCapabilityTrait.FlatMemoryList, BuildCapabilityTrait.PerChannelScanFlag],
  },
  /** Web Serial — UV-5R Mini MM9PDY modded firmware: zones (MMZ1) over the flat 999-channel list. */
  'radio-io-uv5r-mini-mm9pdy': {
    profileId: 'radio-io-uv5r-mini-mm9pdy',
    formatId: 'radio-io',
    label: 'Baofeng UV-5R Mini (MM9PDY modded firmware)',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.PerChannelScanFlag,
      BuildCapabilityTrait.ZoneScanSet,
    ],
  },
  /** Web Serial direct-write — Retevis RT95 VOX PROGRAM→QX. */
  'radio-io-rt95': {
    profileId: 'radio-io-rt95',
    formatId: 'radio-io',
    label: 'Retevis RT95 VOX',
    traits: [BuildCapabilityTrait.FlatMemoryList, BuildCapabilityTrait.PerChannelScanFlag],
  },
  /** Web Serial direct-write — QYT KT-WP12 / Anysecu WP-9900 (BTech clone protocol). */
  'radio-io-kt-wp12': {
    profileId: 'radio-io-kt-wp12',
    formatId: 'radio-io',
    label: 'QYT KT-WP12',
    traits: [BuildCapabilityTrait.FlatMemoryList, BuildCapabilityTrait.PerChannelScanFlag],
  },
  /** Web Serial: KT-WP12 with the MM9PDY firmware. A zone is the scan list; one scan flag per channel. */
  'radio-io-kt-wp12-mm9pdy': {
    profileId: 'radio-io-kt-wp12-mm9pdy',
    formatId: 'radio-io',
    label: 'QYT KT-WP12 (MM9PDY firmware)',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.PerChannelScanFlag,
    ],
  },
  /** Web Serial — RT95 MM9PDY modded firmware: zones (MMD1) over the flat 200-channel list. */
  'radio-io-rt95-mm9pdy': {
    profileId: 'radio-io-rt95-mm9pdy',
    formatId: 'radio-io',
    label: 'Retevis RT95 VOX (MM9PDY modded firmware)',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.PerChannelScanFlag,
      BuildCapabilityTrait.ZoneScanSet,
    ],
  },
  /** Web Serial direct-write — UV-17Pro family (UV-21Pro V2). */
  'radio-io-uv21': {
    profileId: 'radio-io-uv21',
    formatId: 'radio-io',
    label: 'Baofeng UV-21Pro V2',
    traits: [BuildCapabilityTrait.FlatMemoryList, BuildCapabilityTrait.PerChannelScanFlag],
  },
  /** Web Serial direct-write — DM-32UV V-frame / 4KB blocks. */
  'radio-io-dm32uv': {
    profileId: 'radio-io-dm32uv',
    formatId: 'radio-io',
    label: 'Baofeng DM-32UV',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ScanLists,
      BuildCapabilityTrait.MxNChannelExpansion,
      BuildCapabilityTrait.SeparateDigitalIdList,
    ],
  },
  /** Web Serial — DM-32UV MM9PDY modded firmware. Same codec, no m×n or scan lists. */
  'radio-io-dm32uv-mm9pdy': {
    profileId: 'radio-io-dm32uv-mm9pdy',
    formatId: 'radio-io',
    label: 'Baofeng DM-32UV (MM9PDY modded firmware)',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.MultiTalkGroupPerChannel,
      BuildCapabilityTrait.SeparateDigitalIdList,
    ],
  },
  /** Web Serial direct-write — Anytone AT-D890UV sparse D890_MAP. */
  'radio-io-at-d890uv': {
    profileId: 'radio-io-at-d890uv',
    formatId: 'radio-io',
    label: 'Anytone AT-D890UV',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.DedicatedScanLists,
      BuildCapabilityTrait.MxNChannelExpansion,
      BuildCapabilityTrait.SeparateDigitalIdList,
      BuildCapabilityTrait.IdDatabaseFieldChoice,
    ],
  },
  /** Web Serial — AT-D890UV MM9PDY modded firmware. Same codec, no m×n or scan lists. */
  'radio-io-at-d890uv-mm9pdy': {
    profileId: 'radio-io-at-d890uv-mm9pdy',
    formatId: 'radio-io',
    label: 'Anytone AT-D890UV (MM9PDY modded firmware)',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.MultiTalkGroupPerChannel,
      BuildCapabilityTrait.SeparateDigitalIdList,
      BuildCapabilityTrait.IdDatabaseFieldChoice,
    ],
  },
  /** Web Serial direct-write — OpenGD77 / OpenUV380 (DM-1701). */
  'radio-io-opengd77-1701': {
    profileId: 'radio-io-opengd77-1701',
    formatId: 'radio-io',
    label: 'Baofeng DM-1701 / RT-84 (OpenGD77)',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.MultiTalkGroupPerChannel,
      BuildCapabilityTrait.TalkGroupTimeslotClones,
      BuildCapabilityTrait.SeparateDigitalIdList,
    ],
  },
  /** Web Serial — DM-32UV RadioFoundry. Same traits as the codeplug file. */
  'radio-io-dm32uv-radiofoundry': radioFoundryTraitProfile(
    'radio-io-dm32uv-radiofoundry',
    'radio-io',
    'Baofeng DM-32UV (RadioFoundry)',
  ),
  /** Open-firmware codeplug image for the DM-32UV on RadioFoundry. */
  'radiofoundry-dm32uv': radioFoundryTraitProfile(
    'radiofoundry-dm32uv',
    'radiofoundry',
    'RadioFoundry codeplug',
  ),
  'radio-io-dm1701-radiofoundry': radioFoundryTraitProfile(
    'radio-io-dm1701-radiofoundry',
    'radio-io',
    'Baofeng DM-1701 (RadioFoundry)',
  ),
  'radiofoundry-dm1701': radioFoundryTraitProfile(
    'radiofoundry-dm1701',
    'radiofoundry',
    'RadioFoundry codeplug',
  ),
  'radio-io-rt84-radiofoundry': radioFoundryTraitProfile(
    'radio-io-rt84-radiofoundry',
    'radio-io',
    'Retevis RT84 (RadioFoundry)',
  ),
  'radiofoundry-rt84': radioFoundryTraitProfile(
    'radiofoundry-rt84',
    'radiofoundry',
    'RadioFoundry codeplug',
  ),
  'radio-io-md9600-radiofoundry': radioFoundryTraitProfile(
    'radio-io-md9600-radiofoundry',
    'radio-io',
    'TYT MD-9600 (RadioFoundry)',
  ),
  'radiofoundry-md9600': radioFoundryTraitProfile(
    'radiofoundry-md9600',
    'radiofoundry',
    'RadioFoundry codeplug',
  ),
  'radio-io-rt90-radiofoundry': radioFoundryTraitProfile(
    'radio-io-rt90-radiofoundry',
    'radio-io',
    'Retevis RT90 (RadioFoundry)',
  ),
  'radiofoundry-rt90': radioFoundryTraitProfile(
    'radiofoundry-rt90',
    'radiofoundry',
    'RadioFoundry codeplug',
  ),
  'radio-io-at-d890uv-radiofoundry': radioFoundryTraitProfile(
    'radio-io-at-d890uv-radiofoundry',
    'radio-io',
    'Anytone AT-D890UV (RadioFoundry)',
  ),
  'radiofoundry-at-d890uv': radioFoundryTraitProfile(
    'radiofoundry-at-d890uv',
    'radiofoundry',
    'RadioFoundry codeplug',
  ),
  /** Web Serial direct-write — OpenGD77 / OpenUV380 (MD-9600 / RT-90). */
  'radio-io-opengd77-md9600': {
    profileId: 'radio-io-opengd77-md9600',
    formatId: 'radio-io',
    label: 'TYT MD-9600 / RT-90 (OpenGD77)',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.MultiTalkGroupPerChannel,
      BuildCapabilityTrait.TalkGroupTimeslotClones,
      BuildCapabilityTrait.SeparateDigitalIdList,
    ],
  },
};

export function traitProfileFor(profileId: string): TraitProfile | undefined {
  return TRAIT_PROFILES[profileId];
}

/** Radio-target trait gates live in `@core/radio-targets` (keyed by `radioTargetId`). */
