import { BuildCapabilityTrait, type BuildCapabilityTrait as Trait } from '@core/models/traits.ts';
import { egressKindForFormatId, type EgressKind } from '@core/models/egressPath.ts';

/** One compatible CPS / Web Serial pathway for a radio target. */
export interface CompatibleEgress {
  formatId: string;
  profileId: string;
  kind: EgressKind;
  /** Short label for egress switcher. */
  label: string;
}

export interface RadioTarget {
  id: string;
  label: string;
  /** Hardware model id — key into `RADIO_MODELS`. */
  modelId: string;
  /** Firmware variant id on that model — one of `RADIO_MODELS[modelId].firmware[].id`. */
  firmwareId: string;
  traits: readonly Trait[];
  compatibleEgress: readonly CompatibleEgress[];
}

function egress(formatId: string, profileId: string, label: string): CompatibleEgress {
  return {
    formatId,
    profileId,
    kind: egressKindForFormatId(formatId),
    label,
  };
}

const flatAnalog: readonly Trait[] = [
  BuildCapabilityTrait.FlatMemoryList,
  BuildCapabilityTrait.PerChannelScanFlag,
];

const dm32Traits: readonly Trait[] = [
  BuildCapabilityTrait.ZoneGrouping,
  BuildCapabilityTrait.ScanLists,
  BuildCapabilityTrait.MxNChannelExpansion,
];

const opengd77Traits: readonly Trait[] = [
  BuildCapabilityTrait.ZoneGrouping,
  BuildCapabilityTrait.ZoneAsScanList,
  BuildCapabilityTrait.MultiTalkGroupPerChannel,
  BuildCapabilityTrait.TalkGroupTimeslotClones,
];

const anytoneTraits: readonly Trait[] = [
  BuildCapabilityTrait.ZoneGrouping,
  BuildCapabilityTrait.DedicatedScanLists,
  BuildCapabilityTrait.MxNChannelExpansion,
  BuildCapabilityTrait.SeparateDigitalIdList,
  BuildCapabilityTrait.IdDatabaseFieldChoice,
];

/** Zone is the scan, one channel per repeater, separate digital IDs. Shared by the DM-32UV MM9PDY target. */
const dm32Mm9pdyTraits: readonly Trait[] = [
  BuildCapabilityTrait.ZoneGrouping,
  BuildCapabilityTrait.ZoneAsScanList,
  BuildCapabilityTrait.MultiTalkGroupPerChannel,
  BuildCapabilityTrait.SeparateDigitalIdList,
];

/** RadioFoundry on every board: zone is the scan, one channel per repeater, separate digital IDs. */
const radioFoundryTraits: readonly Trait[] = [
  BuildCapabilityTrait.ZoneGrouping,
  BuildCapabilityTrait.ZoneAsScanList,
  BuildCapabilityTrait.MultiTalkGroupPerChannel,
  BuildCapabilityTrait.TalkGroupTimeslotClones,
  BuildCapabilityTrait.SeparateDigitalIdList,
];

const anytoneMm9pdyTraits: readonly Trait[] = [
  BuildCapabilityTrait.ZoneGrouping,
  BuildCapabilityTrait.ZoneAsScanList,
  BuildCapabilityTrait.MultiTalkGroupPerChannel,
  BuildCapabilityTrait.SeparateDigitalIdList,
  BuildCapabilityTrait.IdDatabaseFieldChoice,
];

/** Authoritative radio-target catalog (#654). */
export const RADIO_TARGETS: Record<string, RadioTarget> = {
  'baofeng-uv5r-mini': {
    id: 'baofeng-uv5r-mini',
    label: 'Baofeng UV-5R Mini',
    modelId: 'baofeng-uv5r-mini',
    firmwareId: 'stock',
    traits: flatAnalog,
    compatibleEgress: [
      egress('radio-io', 'radio-io-uv5r-mini', 'Web Serial'),
      egress('neonplug', 'neonplug-uv5rmini', 'NeonPlug'),
      egress('chirp', 'chirp-uv5r', 'CHIRP CSV'),
    ],
  },
  'baofeng-uv5r-mini-mm9pdy': {
    id: 'baofeng-uv5r-mini-mm9pdy',
    label: 'Baofeng UV-5R Mini (MM9PDY modded firmware)',
    modelId: 'baofeng-uv5r-mini',
    firmwareId: 'mm9pdy',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.PerChannelScanFlag,
      BuildCapabilityTrait.ZoneScanSet,
    ],
    compatibleEgress: [egress('radio-io', 'radio-io-uv5r-mini-mm9pdy', 'Web Serial')],
  },
  'baofeng-uv21': {
    id: 'baofeng-uv21',
    label: 'Baofeng UV-21Pro V2',
    modelId: 'baofeng-uv21',
    firmwareId: 'stock',
    traits: flatAnalog,
    compatibleEgress: [
      egress('radio-io', 'radio-io-uv21', 'Web Serial'),
      egress('chirp', 'chirp-uv21', 'CHIRP CSV'),
    ],
  },
  'retevis-rt90-radiofoundry': {
    id: 'retevis-rt90-radiofoundry',
    label: 'Retevis RT90 (RadioFoundry)',
    modelId: 'retevis-rt90',
    firmwareId: 'radiofoundry',
    traits: radioFoundryTraits,
    compatibleEgress: [
      egress('radiofoundry', 'radiofoundry-rt90', 'RadioFoundry codeplug'),
      egress('radio-io', 'radio-io-rt90-radiofoundry', 'Web Serial'),
    ],
  },
  'retevis-rt84-radiofoundry': {
    id: 'retevis-rt84-radiofoundry',
    label: 'Retevis RT84 (RadioFoundry)',
    modelId: 'retevis-rt84',
    firmwareId: 'radiofoundry',
    traits: radioFoundryTraits,
    compatibleEgress: [
      egress('radiofoundry', 'radiofoundry-rt84', 'RadioFoundry codeplug'),
      egress('radio-io', 'radio-io-rt84-radiofoundry', 'Web Serial'),
    ],
  },
  'retevis-rt95': {
    id: 'retevis-rt95',
    label: 'Retevis RT95 VOX',
    modelId: 'retevis-rt95',
    firmwareId: 'stock',
    traits: flatAnalog,
    compatibleEgress: [
      egress('radio-io', 'radio-io-rt95', 'Web Serial'),
      egress('chirp', 'chirp-rt95', 'CHIRP CSV'),
    ],
  },
  'qyt-kt-wp12': {
    id: 'qyt-kt-wp12',
    label: 'QYT KT-WP12 / Anysecu WP-9900',
    modelId: 'qyt-kt-wp12',
    firmwareId: 'stock',
    traits: flatAnalog,
    compatibleEgress: [
      egress('radio-io', 'radio-io-kt-wp12', 'Web Serial'),
      egress('chirp', 'chirp-kt-wp12', 'CHIRP CSV'),
    ],
  },
  'qyt-kt-wp12-mm9pdy': {
    id: 'qyt-kt-wp12-mm9pdy',
    label: 'QYT KT-WP12 (MM9PDY firmware)',
    modelId: 'qyt-kt-wp12',
    firmwareId: 'mm9pdy',
    // No ZoneScanSet: a channel has one scan flag, shared by all its zones.
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.PerChannelScanFlag,
    ],
    compatibleEgress: [egress('radio-io', 'radio-io-kt-wp12-mm9pdy', 'Web Serial')],
  },
  'retevis-rt95-mm9pdy': {
    id: 'retevis-rt95-mm9pdy',
    label: 'Retevis RT95 VOX (MM9PDY modded firmware)',
    modelId: 'retevis-rt95',
    firmwareId: 'mm9pdy',
    traits: [
      BuildCapabilityTrait.ZoneGrouping,
      BuildCapabilityTrait.ZoneAsScanList,
      BuildCapabilityTrait.PerChannelScanFlag,
      BuildCapabilityTrait.ZoneScanSet,
    ],
    compatibleEgress: [egress('radio-io', 'radio-io-rt95-mm9pdy', 'Web Serial')],
  },
  'baofeng-dm32uv': {
    id: 'baofeng-dm32uv',
    label: 'Baofeng DM-32UV',
    modelId: 'baofeng-dm32uv',
    firmwareId: 'stock',
    traits: dm32Traits,
    compatibleEgress: [
      egress('radio-io', 'radio-io-dm32uv', 'Web Serial'),
      egress('neonplug', 'neonplug-dm32uv', 'NeonPlug'),
      egress('dm32', 'dm32-baofeng-dm32uv', 'DM32 CSV'),
    ],
  },
  'baofeng-dm32uv-mm9pdy': {
    id: 'baofeng-dm32uv-mm9pdy',
    label: 'Baofeng DM-32UV (MM9PDY modded firmware)',
    modelId: 'baofeng-dm32uv',
    firmwareId: 'mm9pdy',
    traits: dm32Mm9pdyTraits,
    compatibleEgress: [egress('radio-io', 'radio-io-dm32uv-mm9pdy', 'Web Serial')],
  },
  'baofeng-dm32uv-radiofoundry': {
    id: 'baofeng-dm32uv-radiofoundry',
    label: 'Baofeng DM-32UV (RadioFoundry)',
    modelId: 'baofeng-dm32uv',
    firmwareId: 'radiofoundry',
    traits: radioFoundryTraits,
    compatibleEgress: [
      egress('radiofoundry', 'radiofoundry-dm32uv', 'RadioFoundry codeplug'),
      egress('radio-io', 'radio-io-dm32uv-radiofoundry', 'Web Serial'),
    ],
  },
  'baofeng-dm1701': {
    id: 'baofeng-dm1701',
    label: 'Baofeng DM-1701 / RT-84 (OpenGD77)',
    modelId: 'baofeng-dm1701',
    firmwareId: 'opengd77',
    traits: opengd77Traits,
    compatibleEgress: [
      egress('radio-io', 'radio-io-opengd77-1701', 'Web Serial'),
      egress('opengd77', 'opengd77-1701', 'OpenGD77 CSV'),
    ],
  },
  'baofeng-dm1701-radiofoundry': {
    id: 'baofeng-dm1701-radiofoundry',
    label: 'Baofeng DM-1701 (RadioFoundry)',
    modelId: 'baofeng-dm1701',
    firmwareId: 'radiofoundry',
    traits: radioFoundryTraits,
    compatibleEgress: [
      egress('radiofoundry', 'radiofoundry-dm1701', 'RadioFoundry codeplug'),
      egress('radio-io', 'radio-io-dm1701-radiofoundry', 'Web Serial'),
    ],
  },
  'tyt-md9600': {
    id: 'tyt-md9600',
    label: 'TYT MD-9600 / RT-90 (OpenGD77)',
    modelId: 'tyt-md9600',
    firmwareId: 'opengd77',
    traits: opengd77Traits,
    compatibleEgress: [
      egress('radio-io', 'radio-io-opengd77-md9600', 'Web Serial'),
      egress('opengd77', 'opengd77-md9600', 'OpenGD77 CSV'),
    ],
  },
  'tyt-md9600-radiofoundry': {
    id: 'tyt-md9600-radiofoundry',
    label: 'TYT MD-9600 (RadioFoundry)',
    modelId: 'tyt-md9600',
    firmwareId: 'radiofoundry',
    traits: radioFoundryTraits,
    compatibleEgress: [
      egress('radiofoundry', 'radiofoundry-md9600', 'RadioFoundry codeplug'),
      egress('radio-io', 'radio-io-md9600-radiofoundry', 'Web Serial'),
    ],
  },
  'anytone-at-d890uv': {
    id: 'anytone-at-d890uv',
    label: 'Anytone AT-D890UV',
    modelId: 'anytone-at-d890uv',
    firmwareId: 'stock',
    traits: anytoneTraits,
    compatibleEgress: [
      egress('radio-io', 'radio-io-at-d890uv', 'Web Serial'),
      egress('anytone', 'anytone-at-d890uv', 'Anytone CSV'),
    ],
  },
  'anytone-at-d890uv-mm9pdy': {
    id: 'anytone-at-d890uv-mm9pdy',
    label: 'Anytone AT-D890UV (MM9PDY modded firmware)',
    modelId: 'anytone-at-d890uv',
    firmwareId: 'mm9pdy',
    traits: anytoneMm9pdyTraits,
    compatibleEgress: [egress('radio-io', 'radio-io-at-d890uv-mm9pdy', 'Web Serial')],
  },
  /** Write only: the single radio-io egress means no file export (the codec profile serves the cable encoder). */
  'anytone-at-d890uv-radiofoundry': {
    id: 'anytone-at-d890uv-radiofoundry',
    label: 'Anytone AT-D890UV (RadioFoundry)',
    modelId: 'anytone-at-d890uv',
    firmwareId: 'radiofoundry',
    traits: radioFoundryTraits,
    compatibleEgress: [egress('radio-io', 'radio-io-at-d890uv-radiofoundry', 'Web Serial')],
  },
};

export function listRadioTargets(): RadioTarget[] {
  return Object.values(RADIO_TARGETS);
}

export function radioTargetFor(radioTargetId: string): RadioTarget | undefined {
  return RADIO_TARGETS[radioTargetId];
}

/** Traits for a radio target — drives build nav / layout capability. */
export function traitsForRadioTarget(radioTargetId: string): readonly Trait[] {
  return radioTargetFor(radioTargetId)?.traits ?? [];
}

export function radioTargetHasTrait(radioTargetId: string, trait: Trait): boolean {
  return traitsForRadioTarget(radioTargetId).includes(trait);
}

/** Whether any compatible egress for this radio uses the given format id. */
export function radioTargetHasCompatibleFormat(radioTargetId: string, formatId: string): boolean {
  return (
    radioTargetFor(radioTargetId)?.compatibleEgress.some((e) => e.formatId === formatId) ?? false
  );
}

export function hasDedicatedScanLists(radioTargetId: string): boolean {
  return radioTargetHasTrait(radioTargetId, BuildCapabilityTrait.DedicatedScanLists);
}

/** Zones carry their own scan set ("Scan in this zone"), apart from the per-channel flag. */
export function hasZoneScanSet(radioTargetId: string): boolean {
  return radioTargetHasTrait(radioTargetId, BuildCapabilityTrait.ZoneScanSet);
}

export function hasMxNChannelExpansion(radioTargetId: string): boolean {
  return radioTargetHasTrait(radioTargetId, BuildCapabilityTrait.MxNChannelExpansion);
}

export function hasTalkGroupTimeslotClones(radioTargetId: string): boolean {
  return radioTargetHasTrait(radioTargetId, BuildCapabilityTrait.TalkGroupTimeslotClones);
}

/** Whether Export should show default scan inclusion (not dedicated scan-list radios). */
export function showsDefaultScanInclusion(radioTargetId: string): boolean {
  return !hasDedicatedScanLists(radioTargetId);
}

/**
 * Radios with a per-channel scan flag get a dedicated **Scan list** build page: flat-memory radios (CHIRP UV-5R,
 * NeonPlug UV5R-Mini, …), and radios whose zones are the scan lists. On zone scan set builds the flag covers All
 * channels only, so the page is "Scan in All channels".
 */
export function showsPerChannelScanListNav(radioTargetId: string): boolean {
  if (!radioTargetHasTrait(radioTargetId, BuildCapabilityTrait.PerChannelScanFlag)) return false;
  return (
    radioTargetHasTrait(radioTargetId, BuildCapabilityTrait.FlatMemoryList) ||
    radioTargetHasTrait(radioTargetId, BuildCapabilityTrait.ZoneAsScanList)
  );
}

/**
 * Resolve which radio target owns a legacy / egress profile id.
 * Used when seeding egress from profile or mapping old test helpers.
 */
export function radioTargetIdForProfile(profileId: string): string | undefined {
  for (const target of listRadioTargets()) {
    if (target.compatibleEgress.some((e) => e.profileId === profileId)) {
      return target.id;
    }
  }
  return undefined;
}

export function compatibleEgressForProfile(
  radioTargetId: string,
  profileId: string,
): CompatibleEgress | undefined {
  return radioTargetFor(radioTargetId)?.compatibleEgress.find((e) => e.profileId === profileId);
}

export function defaultCompatibleEgress(radioTargetId: string): CompatibleEgress | undefined {
  return radioTargetFor(radioTargetId)?.compatibleEgress[0];
}

/** Resolve the build's default pathway — denormalised ids win over catalog first egress. */
export function resolveBuildDefaultEgress(build: {
  radioTargetId: string;
  defaultEgressFormatId?: string;
  defaultEgressProfileId?: string;
}): CompatibleEgress | undefined {
  if (build.defaultEgressFormatId && build.defaultEgressProfileId) {
    const target = radioTargetFor(build.radioTargetId);
    const fromCatalog = target?.compatibleEgress.find(
      (entry) =>
        entry.formatId === build.defaultEgressFormatId &&
        entry.profileId === build.defaultEgressProfileId,
    );
    if (fromCatalog) return fromCatalog;
    return {
      formatId: build.defaultEgressFormatId,
      profileId: build.defaultEgressProfileId,
      kind: egressKindForFormatId(build.defaultEgressFormatId),
      label: build.defaultEgressProfileId,
    };
  }
  return defaultCompatibleEgress(build.radioTargetId);
}

/**
 * Sort persisted egress rows into catalog preference order (first = default /
 * easiest pathway, e.g. Web Serial for UV-5R Mini). IndexedDB list order is
 * not guaranteed.
 */
export function orderEgressPathsByCatalog<T extends { formatId: string; profileId: string }>(
  radioTargetId: string,
  paths: readonly T[],
): T[] {
  const target = radioTargetFor(radioTargetId);
  if (!target) return [...paths];
  const rank = new Map(
    target.compatibleEgress.map((entry, index) => [`${entry.formatId}:${entry.profileId}`, index]),
  );
  return [...paths].sort((a, b) => {
    const ra = rank.get(`${a.formatId}:${a.profileId}`) ?? Number.MAX_SAFE_INTEGER;
    const rb = rank.get(`${b.formatId}:${b.profileId}`) ?? Number.MAX_SAFE_INTEGER;
    return ra - rb || a.profileId.localeCompare(b.profileId);
  });
}
