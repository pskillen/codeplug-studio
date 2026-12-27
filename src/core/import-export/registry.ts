import { nativeYamlExportAdapter, nativeYamlImportAdapter } from './formats/native-yaml/adapter.ts';
import { isRadioFoundryRadioIoProfileId } from './formats/radiofoundry/profiles.ts';
import { opengd77ExportAdapter } from './formats/opengd77/adapter.ts';
import { dm32ExportAdapter } from './formats/dm32/adapter.ts';
import { chirpExportAdapter } from './formats/chirp/adapter.ts';
import { anytoneExportAdapter } from './formats/anytone/adapter.ts';
import { neonplugExportAdapter } from './formats/neonplug/adapter.ts';
import {
  radiofoundryExportAdapter,
  radiofoundryImportAdapter,
} from './formats/radiofoundry/adapter.ts';
import type { ExportAdapter } from './exportAdapter.ts';
import type { ImportAdapter } from './importAdapter.ts';
import { DM32UV_LIMITS } from '@core/radios/baofeng/dm-32uv/limits.ts';
import { UV5R_MINI_LIMITS } from '@core/radios/baofeng/uv-5r-mini/limits.ts';
import type { FormatCatalogEntry, FormatExportDefaults, FormatId } from './types.ts';

export const formatCatalog: readonly FormatCatalogEntry[] = [
  {
    id: 'native-yaml',
    label: 'Native YAML',
    importStatus: 'shipped',
    exportStatus: 'shipped',
  },
  {
    id: 'opengd77',
    label: 'OpenGD77 CSV',
    importStatus: 'planned',
    exportStatus: 'shipped',
  },
  {
    id: 'chirp',
    label: 'CHIRP CSV',
    importStatus: 'planned',
    exportStatus: 'shipped',
  },
  {
    id: 'dm32',
    label: 'DM32 CSV',
    importStatus: 'planned',
    exportStatus: 'shipped',
  },
  {
    id: 'radiofoundry',
    label: 'RadioFoundry codeplug',
    importStatus: 'shipped',
    exportStatus: 'shipped',
    issue: '1483',
  },
  {
    id: 'anytone',
    label: 'Anytone CPS CSV',
    importStatus: 'planned',
    exportStatus: 'shipped',
    issue: '228',
  },
  {
    id: 'qdmr',
    label: 'qDMR YAML',
    importStatus: 'planned',
    exportStatus: 'planned',
  },
  {
    id: 'neonplug',
    label: 'NeonPlug',
    importStatus: 'planned',
    exportStatus: 'shipped',
    issue: '536',
  },
  {
    id: 'radio-io',
    label: 'Direct radio',
    importStatus: 'planned',
    exportStatus: 'planned',
    issue: '618',
  },
];

export const importAdapters: readonly ImportAdapter[] = [
  nativeYamlImportAdapter,
  radiofoundryImportAdapter,
];

export const exportAdapters: readonly ExportAdapter[] = [
  nativeYamlExportAdapter,
  opengd77ExportAdapter,
  dm32ExportAdapter,
  chirpExportAdapter,
  anytoneExportAdapter,
  neonplugExportAdapter,
  radiofoundryExportAdapter,
];

export function getImportAdapter(id: FormatId): ImportAdapter {
  const adapter = importAdapters.find((a) => a.id === id);
  if (!adapter) {
    throw new Error(`No import adapter registered for format: ${id} (status: planned)`);
  }
  return adapter;
}

export function getExportAdapter(id: FormatId): ExportAdapter {
  const adapter = exportAdapters.find((a) => a.id === id);
  if (!adapter) {
    throw new Error(`No export adapter registered for format: ${id} (status: planned)`);
  }
  return adapter;
}

export function formatCatalogEntry(id: FormatId): FormatCatalogEntry | undefined {
  return formatCatalog.find((f) => f.id === id);
}

const CHIRP_EXPORT_DEFAULTS: FormatExportDefaults = {
  defaultScanInclusion: 'skip',
  expandModes: false,
  expandRxGroupLists: false,
};

const RADIO_IO_EXPORT_DEFAULTS: FormatExportDefaults = {
  defaultScanInclusion: 'skip',
  expandModes: false,
  expandRxGroupLists: false,
};

/** DM-32UV Web Serial — same m×n defaults as DM32 CPS / NeonPlug. */
const RADIO_IO_DM32UV_EXPORT_DEFAULTS: FormatExportDefaults = {
  defaultScanInclusion: 'scan',
  expandModes: false,
  expandRxGroupLists: true,
  exportScratchChannels: true,
};

const OPENGD77_EXPORT_DEFAULTS: FormatExportDefaults = {
  defaultScanInclusion: 'scan',
  expandModes: true,
  expandRxGroupLists: false,
};

const DM32_EXPORT_DEFAULTS: FormatExportDefaults = {
  defaultScanInclusion: 'scan',
  expandModes: false,
  expandRxGroupLists: true,
  exportScratchChannels: true,
  exportZoneDerivedScanLists: true,
};

const ANYTONE_EXPORT_DEFAULTS: FormatExportDefaults = {
  defaultScanInclusion: 'scan',
  expandModes: false,
  expandRxGroupLists: true,
  exportScratchChannels: true,
  exportZoneDerivedScanLists: false,
};

/** MM9PDY DM-32UV — one channel per repeater; zone scan is scan-list id 0. */
const RADIO_IO_DM32UV_MM9PDY_EXPORT_DEFAULTS: FormatExportDefaults = {
  defaultScanInclusion: 'scan',
  expandModes: false,
  expandRxGroupLists: false,
  exportScratchChannels: false,
  exportZoneDerivedScanLists: false,
};

/** Anytone AT-D890UV Web Serial — same m×n defaults as Anytone CPS. */
const RADIO_IO_AT_D890UV_EXPORT_DEFAULTS: FormatExportDefaults = {
  defaultScanInclusion: 'scan',
  expandModes: false,
  expandRxGroupLists: true,
  exportScratchChannels: true,
  exportZoneDerivedScanLists: false,
};

/** MM9PDY AT-D890UV — one channel per repeater; the zone is the scan. */
const RADIO_IO_AT_D890UV_MM9PDY_EXPORT_DEFAULTS: FormatExportDefaults = {
  defaultScanInclusion: 'scan',
  expandModes: false,
  expandRxGroupLists: false,
  exportScratchChannels: false,
  exportZoneDerivedScanLists: false,
};

/** RT95 MM9PDY: flat channels with one scan flag each; zones are the MMD1 table. */
const RADIO_IO_RT95_MM9PDY_EXPORT_DEFAULTS: FormatExportDefaults = {
  defaultScanInclusion: 'scan',
  channelWireNameBase: 'callsign-first',
  expandModes: false,
  expandRxGroupLists: false,
  exportScratchChannels: false,
  exportZoneDerivedScanLists: false,
};

/** KT-WP12 MM9PDY firmware: one analogue record per channel, with zones and one scan flag. */
const RADIO_IO_KT_WP12_MM9PDY_EXPORT_DEFAULTS: FormatExportDefaults = {
  defaultScanInclusion: 'scan',
  channelWireNameBase: 'callsign-first',
  expandModes: false,
  expandRxGroupLists: false,
  exportScratchChannels: false,
  exportZoneDerivedScanLists: false,
};

/** UV-5R Mini MM9PDY: the stock Mini's channel defaults; zones are the MMZ1 table. */
const RADIO_IO_UV5R_MINI_MM9PDY_EXPORT_DEFAULTS: FormatExportDefaults = {
  ...RADIO_IO_EXPORT_DEFAULTS,
  exportScratchChannels: false,
  exportZoneDerivedScanLists: false,
};

const FORMAT_EXPORT_DEFAULTS: Partial<Record<FormatId, FormatExportDefaults>> = {
  chirp: CHIRP_EXPORT_DEFAULTS,
  'radio-io': RADIO_IO_EXPORT_DEFAULTS,
  opengd77: OPENGD77_EXPORT_DEFAULTS,
  dm32: DM32_EXPORT_DEFAULTS,
  anytone: ANYTONE_EXPORT_DEFAULTS,
};

export function getFormatExportDefaults(
  formatId: string,
  profileId?: string,
): FormatExportDefaults {
  if (formatId === 'radio-io' && profileId === 'radio-io-rt95-mm9pdy') {
    return RADIO_IO_RT95_MM9PDY_EXPORT_DEFAULTS;
  }
  if (formatId === 'radio-io' && profileId === 'radio-io-kt-wp12-mm9pdy') {
    return RADIO_IO_KT_WP12_MM9PDY_EXPORT_DEFAULTS;
  }
  if (formatId === 'radio-io' && profileId === 'radio-io-uv5r-mini-mm9pdy') {
    return RADIO_IO_UV5R_MINI_MM9PDY_EXPORT_DEFAULTS;
  }
  if (formatId === 'radio-io' && profileId === 'radio-io-dm32uv-mm9pdy') {
    return RADIO_IO_DM32UV_MM9PDY_EXPORT_DEFAULTS;
  }
  if (formatId === 'radio-io' && profileId === 'radio-io-dm32uv') {
    return RADIO_IO_DM32UV_EXPORT_DEFAULTS;
  }
  if (formatId === 'radio-io' && profileId && isRadioFoundryRadioIoProfileId(profileId)) {
    return radiofoundryExportAdapter.defaultExportSettings;
  }
  if (formatId === 'radio-io' && profileId === 'radio-io-at-d890uv') {
    return RADIO_IO_AT_D890UV_EXPORT_DEFAULTS;
  }
  if (formatId === 'radio-io' && profileId === 'radio-io-at-d890uv-mm9pdy') {
    return RADIO_IO_AT_D890UV_MM9PDY_EXPORT_DEFAULTS;
  }
  if (
    formatId === 'radio-io' &&
    (profileId === 'radio-io-opengd77-1701' || profileId === 'radio-io-opengd77-md9600')
  ) {
    return OPENGD77_EXPORT_DEFAULTS;
  }
  if (formatId === 'neonplug') {
    const fromAdapter = exportAdapters.find((a) => a.id === 'neonplug')?.defaultExportSettings;
    const base = fromAdapter ?? { defaultScanInclusion: DM32UV_LIMITS.DEFAULT_SCAN_INCLUSION };
    if (profileId === 'neonplug-uv5rmini') {
      return { ...base, defaultScanInclusion: UV5R_MINI_LIMITS.DEFAULT_SCAN_INCLUSION };
    }
    return { ...base, defaultScanInclusion: DM32UV_LIMITS.DEFAULT_SCAN_INCLUSION };
  }
  const fromAdapter = exportAdapters.find((a) => a.id === formatId)?.defaultExportSettings;
  if (fromAdapter) return fromAdapter;
  return FORMAT_EXPORT_DEFAULTS[formatId as FormatId] ?? { defaultScanInclusion: 'scan' };
}
