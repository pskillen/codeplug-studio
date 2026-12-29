/**
 * What a load sends: the 140 table pages and the settings block, made from a build and from what this radio holds now.
 * Pure. Everything that doesn't arrive as built is in `findings`, for Review to show before anything is sent.
 */
import {
  pushGeneralInfoWarning,
  pushGeneralWarning,
  type ExportWarning,
} from '@core/import-export/exportWarning.ts';
import { KT_WP12_MM9PDY_LIMITS as LIMITS } from '@core/radios/qyt/kt-wp12-mm9pdy/limits.ts';
import {
  rangesText,
  type RadioSettings,
  type TransmitRange,
} from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import type { RadioZoneDto } from '../../radioWriteProjection.ts';
import { decodeHeader } from './blocks.ts';
import { powerFromPercent } from './channelDto.ts';
import type { MemoryState } from './commands.ts';
import { decodeTable, tablesCrc, withJournalApplied } from './image.ts';
import {
  ADDRESS,
  CHANNEL_SIZE,
  DTMF_SIZE,
  FM_PRESET_SIZE,
  IMAGE_SIZE,
  PAGE_SIZE,
  TABLE_PAGE_ADDRESSES,
  TABLE_SPANS,
  ZONE_SIZE,
} from './layout.ts';
import {
  FREQUENCY_UNIT_HZ,
  decodeChannel,
  decodeDtmf,
  decodeFmPreset,
  encodeChannel,
  encodeZone,
  inBands,
  type DecodedRecord,
  type Encoded,
  type RoundedFrequency,
} from './records.ts';
import { planSettings, type SettingsPlan } from './settingsPlan.ts';

export interface RadioLoad {
  /** All 140, in address order. */
  pages: { address: number; bytes: Uint8Array }[];
  tablesCrc: number;
  settings: Uint8Array;
  settingsPlan: SettingsPlan;
  /** The memory as it should be once the load is done, but for what only the radio writes. */
  image: Uint8Array;
  findings: ExportWarning[];
}

const numberAndName = (n: number, name?: string) => (name ? `${n} "${name}"` : `${n}`);
const mhz = (hz: number) => `${(hz / 1e6).toFixed(7).replace(/0{1,4}$/, '')} MHz`;

/**
 * Whether the transmit ranges allow it, on the frequency as stored. The radio makes this check too, but also keeps to its
 * own band limits, which Studio doesn't look at: true doesn't promise that it transmits.
 */
const mayTransmit = (hz: number, ranges: readonly TransmitRange[]): boolean => {
  const stored = Math.round(hz / FREQUENCY_UNIT_HZ) * FREQUENCY_UNIT_HZ;
  return ranges.some((r) => stored >= r.lowHz && stored <= r.highHz);
};

/** Whose settings go, in a sentence or two. What they change is in the plan. Review shows that, and says all of it for the defaults. */
function settingsFindings(
  { source, settings, changes, wider }: SettingsPlan,
  findings: ExportWarning[],
) {
  if (source === 'defaults') return;
  const ranges = rangesText(settings.transmitRanges);
  const where = ranges
    ? `The transmit ranges are ${ranges}.`
    : 'It has no transmit range, so it never transmits.';
  if (source === 'radio') {
    const but = changes.length > 0 ? ', apart from the changes listed under Radio settings' : '';
    pushGeneralInfoWarning(
      findings,
      `The radio keeps its own settings${but}. ${where}`,
      'Radio settings',
    );
    return;
  }
  const push = ranges ? pushGeneralInfoWarning : pushGeneralWarning;
  push(findings, `The build’s settings replace the radio’s. ${where}`);
  if (wider.length > 0) {
    pushGeneralWarning(
      findings,
      `The build lets the radio transmit outside Studio’s default ranges: ${rangesText(wider)}. Check that you may transmit there.`,
      'Radio settings',
    );
  }
}

/** Copy the good records of one table as they are, and name the rest. */
function keepTable(
  from: Uint8Array,
  to: Uint8Array,
  table: { start: number; size: number; count: number; what: string },
  decode: (index: number, raw: Uint8Array) => DecodedRecord<unknown>,
  findings: ExportWarning[],
): void {
  const { start, size, count, what } = table;
  const { records, damaged } = decodeTable(from, start, size, count, decode);
  for (const number of records.keys()) {
    const at = start + (number - 1) * size;
    to.set(from.subarray(at, at + size), at);
  }
  if (damaged.length > 0) {
    pushGeneralWarning(
      findings,
      `Damaged ${what} in the radio are left out: ${damaged.map((d) => `${d.number} (${d.reason})`).join(', ')}.`,
      'Radio settings',
    );
  }
}

function roundedNotes(label: string, rounded: readonly RoundedFrequency[], out: ExportWarning[]) {
  for (const { what, askedHz, storedHz } of rounded) {
    pushGeneralInfoWarning(
      out,
      `${label}: the ${what} frequency ${mhz(askedHz)} is stored as ${mhz(storedHz)}, the radio’s nearest step.`,
      'Frequency and band limits',
    );
  }
}

export function buildLoad(input: {
  channels: readonly RadioChannelDto[];
  zones: readonly RadioZoneDto[];
  /** All 16 KB as just read from this radio. */
  radioImage: Uint8Array;
  /** What HELLO said about that memory. */
  memory: MemoryState;
  /** The build's own settings. Without them the radio keeps what it has. */
  settings?: RadioSettings;
}): RadioLoad {
  const { radioImage, memory } = input;
  if (radioImage.length !== IMAGE_SIZE) throw new RangeError('A load starts from the whole memory');
  const findings: ExportWarning[] = [];
  const isOurs = memory === 'good' || memory === 'half-loaded';
  if (isOurs && decodeHeader(radioImage).state !== 'ok') {
    throw new RangeError('The radio calls its memory an MM9PDY codeplug, but Studio can’t read it');
  }
  const ours = isOurs ? withJournalApplied(radioImage) : null;

  const image = radioImage.slice();
  for (const { start, end } of TABLE_SPANS) image.fill(0xff, start, end);

  if (ours) {
    keepTable(
      ours,
      image,
      {
        start: ADDRESS.FM_PRESETS,
        size: FM_PRESET_SIZE,
        count: LIMITS.FM_PRESET_MAX,
        what: 'FM presets',
      },
      decodeFmPreset,
      findings,
    );
    keepTable(
      ours,
      image,
      {
        start: ADDRESS.DTMF,
        size: DTMF_SIZE,
        count: LIMITS.DTMF_MEMORY_MAX,
        what: 'DTMF memories',
      },
      decodeDtmf,
      findings,
    );
  }
  const { plan: settingsPlan, bytes: settings } = planSettings(input.settings, ours);
  settingsFindings(settingsPlan, findings);

  const zones = input.zones.slice(0, LIMITS.ZONE_MAX);
  if (input.zones.length > zones.length) {
    pushGeneralWarning(
      findings,
      `The radio holds ${LIMITS.ZONE_MAX} zones. Left out: ${input.zones
        .slice(LIMITS.ZONE_MAX)
        .map((z) => `"${z.wireName}"`)
        .join(', ')}.`,
      'Channel entries',
    );
  }
  zones.forEach((zone, i) => {
    const at = ADDRESS.ZONES + i * ZONE_SIZE;
    image.set(encodeZone(i, { name: zone.wireName }), at);
  });

  const receiveOnly: string[] = [];
  const outsideBands: string[] = [];
  const written = new Set<number>();
  for (const ch of input.channels) {
    if (ch.empty) continue;
    const label = `Channel ${ch.slotIndex} "${ch.wireName}"`;
    const leaveOut = (why: string) =>
      pushGeneralWarning(findings, `${label} was left out: ${why}.`, 'Channel entries');
    if (!Number.isInteger(ch.slotIndex) || ch.slotIndex < 1 || ch.slotIndex > LIMITS.CHANNEL_MAX) {
      leaveOut(`the radio holds channels 1 to ${LIMITS.CHANNEL_MAX}`);
      continue;
    }
    if (!inBands(ch.rxHz)) {
      leaveOut('its receive frequency is outside the radio’s bands');
      continue;
    }
    const wantsToTransmit = ch.rxOnly !== true;
    const canStore = inBands(ch.txHz);
    const index = ch.slotIndex - 1;
    const at = ADDRESS.CHANNELS + index * CHANNEL_SIZE;
    let encoded: Encoded;
    try {
      encoded = encodeChannel(index, {
        name: ch.wireName,
        rxHz: ch.rxHz,
        txHz: ch.txHz,
        rxTone: ch.rxTone,
        txTone: ch.txTone,
        transmitAllowed: wantsToTransmit && canStore,
        power: powerFromPercent(ch.powerPercent),
        narrow: ch.bandwidth === 'NFM',
        busyLock: ch.busyLock ? 'carrier' : 'off',
        scan: ch.scanAdd === true,
        zones: zones.flatMap((z, i) => (z.channelNumbers.includes(ch.slotIndex) ? [i + 1] : [])),
      });
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      leaveOut(err.message);
      continue;
    }
    image.set(encoded.bytes, at);
    written.add(ch.slotIndex);
    roundedNotes(label, encoded.rounded, findings);
    if (wantsToTransmit && !canStore) outsideBands.push(label);
    else if (wantsToTransmit && !mayTransmit(ch.txHz, settingsPlan.settings.transmitRanges)) {
      receiveOnly.push(label);
    }
  }
  if (outsideBands.length > 0) {
    pushGeneralWarning(
      findings,
      `Written as receive only, because the transmit frequency is outside the radio’s bands: ${outsideBands.join(', ')}.`,
      'Channel entries',
    );
  }
  if (receiveOnly.length > 0) {
    pushGeneralWarning(
      findings,
      `These channels will only receive, because their transmit frequency is outside the radio’s transmit ranges: ${receiveOnly.join(', ')}.`,
      'Channel entries',
    );
  }
  const wireNames = new Map(input.channels.map((ch) => [ch.slotIndex, ch.wireName]));
  for (const zone of zones) {
    const missing = zone.channelNumbers.filter((n) => !written.has(n));
    if (missing.length === 0) continue;
    pushGeneralWarning(
      findings,
      `Zone "${zone.wireName}" loses channels that aren’t written: ${missing.map((n) => numberAndName(n, wireNames.get(n))).join(', ')}.`,
      'Zone membership',
    );
  }
  if (ours) {
    const channels = decodeTable(
      ours,
      ADDRESS.CHANNELS,
      CHANNEL_SIZE,
      LIMITS.CHANNEL_MAX,
      decodeChannel,
    );
    const toneLock = [...channels.records].filter(([, ch]) => ch.busyLock === 'tone');
    if (toneLock.length > 0) {
      pushGeneralInfoWarning(
        findings,
        `Busy lock by tone can’t be set in a build, so no channel has it after this write. Channels in the radio that have it now: ${toneLock.map(([n, ch]) => numberAndName(n, ch.name)).join(', ')}.`,
        'Tones and squelch',
      );
    }
  }

  return {
    pages: TABLE_PAGE_ADDRESSES.map((address) => ({
      address,
      bytes: image.slice(address, address + PAGE_SIZE),
    })),
    tablesCrc: tablesCrc(image),
    settings,
    settingsPlan,
    image,
    findings,
  };
}
