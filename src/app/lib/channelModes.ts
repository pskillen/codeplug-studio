/** Channel mode display — mirror docs/reference/channel-modes.md */

import type {
  ChannelMode as CoreChannelMode,
  DigitalChannelMode,
} from '@core/models/libraryTypes.ts';

/** `mesh` is display-only: a colour reserved for mesh nodes that are not amateur channels. */
export type ChannelModeCategory = 'analog' | 'digital' | 'other' | 'mesh';

/**
 * Core channel modes plus display-only values: `other` for unclassified repeater listings and
 * `meshtastic` for Meshtastic nodes on Nearby. Neither is a library mode.
 */
export type ChannelMode = CoreChannelMode | 'other' | 'meshtastic';

export interface ChannelModeDefinition {
  id: ChannelMode;
  label: string;
  category: ChannelModeCategory;
  color: string;
  mantine: string;
}

export const CHANNEL_MODES: ChannelModeDefinition[] = [
  { id: 'fm', label: 'FM', category: 'analog', color: '#f0c419', mantine: 'yellow.5' },
  { id: 'am', label: 'AM', category: 'analog', color: '#fab005', mantine: 'yellow.6' },
  { id: 'ssb', label: 'SSB', category: 'analog', color: '#fd7e14', mantine: 'orange.6' },
  { id: 'dmr', label: 'DMR', category: 'digital', color: '#e03131', mantine: 'red.7' },
  { id: 'ysf', label: 'YSF', category: 'digital', color: '#339af0', mantine: 'blue.5' },
  { id: 'dstar', label: 'D-STAR', category: 'digital', color: '#7950f2', mantine: 'violet.6' },
  { id: 'p25', label: 'P25', category: 'digital', color: '#12b886', mantine: 'teal.6' },
  { id: 'nxdn', label: 'NXDN', category: 'digital', color: '#868e96', mantine: 'gray.6' },
  { id: 'dpmr', label: 'dPMR', category: 'digital', color: '#4263eb', mantine: 'indigo.5' },
  { id: 'm17', label: 'M17', category: 'digital', color: '#20c997', mantine: 'teal.5' },
  { id: 'tetra', label: 'Tetra', category: 'digital', color: '#6741d9', mantine: 'indigo.6' },
  { id: 'other', label: 'Other', category: 'other', color: '#9c36b5', mantine: 'grape.6' },
  { id: 'meshtastic', label: 'Meshtastic', category: 'mesh', color: '#82c91e', mantine: 'lime.6' },
];

const modeById = new Map(CHANNEL_MODES.map((m) => [m.id, m]));

/** Canonical digital mode order for talk groups, contacts, and segmented controls. */
export const DIGITAL_CHANNEL_MODES: readonly DigitalChannelMode[] = [
  'dmr',
  'dstar',
  'ysf',
  'p25',
  'nxdn',
  'm17',
  'tetra',
];

export function digitalModeSegmentOptions(): { value: DigitalChannelMode; label: string }[] {
  return DIGITAL_CHANNEL_MODES.map((mode) => ({
    value: mode,
    label: getModeDefinition(mode).label,
  }));
}

export function getModeDefinition(mode: ChannelMode): ChannelModeDefinition {
  return modeById.get(mode) ?? modeById.get('other')!;
}

export function modeLabel(mode: ChannelMode): string {
  return getModeDefinition(mode).label;
}

export function modeColor(mode: ChannelMode): string {
  return getModeDefinition(mode).color;
}

export function isAnalogMode(mode: ChannelMode): boolean {
  return getModeDefinition(mode).category === 'analog';
}

export function isDigitalMode(mode: ChannelMode): boolean {
  return getModeDefinition(mode).category === 'digital';
}

export function isDmrMode(mode: ChannelMode): boolean {
  return mode === 'dmr';
}

/**
 * Whether a list of modes to choose from includes this one. dPMR is left out where the build doesn't offer it
 * (`useDpmrOffered`), except when it is already in use: on the channel, or chosen in the filter.
 */
export function isModeOffered(
  mode: string,
  dpmrOffered: boolean,
  inUse: readonly string[] = [],
): boolean {
  return mode !== 'dpmr' || dpmrOffered || inUse.includes(mode);
}

export function modeFilterOptions(): { value: ChannelMode; label: string }[] {
  return CHANNEL_MODES.filter((m) => m.category !== 'mesh').map((m) => ({
    value: m.id,
    label: m.label,
  }));
}

/** OpenGD77 `Channel Type` column → internal mode. */
export function mapOpenGd77ChannelType(type: string): ChannelMode {
  const t = (type || '').toLowerCase();
  if (t === 'digital') return 'dmr';
  if (t === 'analogue' || t === 'analog') return 'fm';
  return 'other';
}

/** Map OpenGD77 export wire value from internal mode (lossy for non-DMR/FM modes). */
export function mapModeToOpenGd77ChannelType(mode: ChannelMode): string {
  if (isAnalogMode(mode)) return 'Analogue';
  if (isDigitalMode(mode)) return 'Digital';
  return mode;
}

/** Schema v2 legacy values → v3 specific modes. */
export function mapLegacyChannelMode(mode: string): ChannelMode {
  if (mode === 'analogue') return 'fm';
  if (mode === 'digital') return 'dmr';
  if (mode === 'ssb-usb' || mode === 'ssb-lsb') return 'ssb';
  const def = modeById.get(mode as ChannelMode);
  if (def && def.category !== 'mesh') return def.id;
  return 'other';
}

export function normalizeChannelMode(mode: string): ChannelMode {
  return mapLegacyChannelMode(mode);
}

/** Single-select switch, in order; everything else sits under More. */
export const MODE_PICKER_COMMON: readonly CoreChannelMode[] = ['fm', 'am', 'dmr', 'nxdn', 'p25'];
export const MODE_PICKER_MORE: readonly CoreChannelMode[] = [
  'm17',
  'dpmr',
  'ssb',
  'dstar',
  'ysf',
  'tetra',
];

export interface ModePreset {
  id: string;
  label: string;
  sub: string;
  modes: readonly CoreChannelMode[];
}

/** One-tap presets for a channel with no mode yet. The first mode becomes the main mode. */
export const MODE_PRESETS: readonly ModePreset[] = [
  { id: 'fm', label: 'FM', sub: 'Analogue', modes: ['fm'] },
  { id: 'dmr', label: 'DMR', sub: 'Digital', modes: ['dmr'] },
  { id: 'fm-dmr', label: 'FM + DMR', sub: 'Dual-mode repeater', modes: ['fm', 'dmr'] },
];

/** Fold rule: 3+ modes, or 2+ on a phone; the main mode and modes added during this edit start open. */
export function modeSectionStartsFolded(opts: {
  modeCount: number;
  compact: boolean;
  isMain: boolean;
  addedThisEdit: boolean;
}): boolean {
  if (opts.addedThisEdit) return false;
  if (opts.isMain) return false;
  if (opts.modeCount >= 3) return true;
  if (opts.compact && opts.modeCount >= 2) return true;
  return false;
}
