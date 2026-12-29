/**
 * KT-WP12 MM9PDY write projection helpers: which channels the radio can hold, text at the radio boundary, zone
 * finishing, and a warning for each thing that doesn't arrive as built. Pure.
 */
import { resolveExportMemorySlotAssignments } from '@core/domain/exportOrderOrSlot.ts';
import { channelDisplayLabel } from '@core/domain/channelNaming.ts';
import { pushGeneralWarning, type ExportWarning } from '@core/import-export/exportWarning.ts';
import { toRt95Ascii as toAscii } from '@core/import-export/formatProfiles.ts';
import {
  KT_WP12_MM9PDY_BANDS_MHZ as BANDS,
  KT_WP12_MM9PDY_LIMITS as LIMITS,
} from '@core/radios/qyt/kt-wp12-mm9pdy/limits.ts';
import type { AssembledBuild, AssembledChannel } from '@core/services/assemble.ts';
import type { RadioChannelDto } from '@integrations/radio-io/radioChannelDto.ts';
import type { RadioZoneDto } from '@integrations/radio-io/radioWriteProjection.ts';

const BANDS_TEXT = `${BANDS.vhf.min} to ${BANDS.vhf.max} and ${BANDS.uhf.min} to ${BANDS.uhf.max} MHz`;

const inBands = (hz: number): boolean =>
  Object.values(BANDS).some((b) => hz >= b.min * 1e6 && hz <= b.max * 1e6);

function whyLeftOut({ entity }: AssembledChannel): string | null {
  if (entity.modeProfiles.length > 0 && !entity.modeProfiles.some((p) => p.mode === 'fm')) {
    return 'it has no FM mode, and the radio has no other';
  }
  if (!entity.rxFrequency) return 'it has no receive frequency';
  if (!inBands(entity.rxFrequency)) return `its receive frequency is outside ${BANDS_TEXT}`;
  return null;
}

/**
 * The channels this radio can hold, each with only its FM mode and its final number, so a channel that is left out
 * takes no number and drops out of its zones. Every channel left out is named in a warning.
 */
export function ktWp12Mm9pdyWritableAssembled(
  assembled: AssembledBuild,
  warnings: ExportWarning[],
): AssembledBuild {
  const leaveOut = (row: AssembledChannel, why: string) =>
    pushGeneralWarning(
      warnings,
      `${channelDisplayLabel(row.entity)} was left out: ${why}.`,
      'Channel entries',
    );
  const possible = assembled.channels.filter((row) => {
    const why = whyLeftOut(row);
    if (why) leaveOut(row, why);
    return !why;
  });
  const slots = resolveExportMemorySlotAssignments(
    possible.map((row) => ({ channelId: row.entity.id, orderOrSlot: row.orderOrSlot })),
  );
  const channels = possible.filter((row) => {
    const fits = slots.get(row.entity.id)! <= LIMITS.CHANNEL_MAX;
    if (!fits) leaveOut(row, `the radio holds ${LIMITS.CHANNEL_MAX} channels`);
    return fits;
  });
  return {
    ...assembled,
    channels: channels.map((row) => ({
      ...row,
      entity: {
        ...row.entity,
        modeProfiles: row.entity.modeProfiles.filter((p) => p.mode === 'fm'),
      },
    })),
    channelMemorySlots: channels.map((row) => ({
      slot: slots.get(row.entity.id)!,
      channelId: row.entity.id,
    })),
  };
}

/** Printable ASCII of at most `max` characters, with a warning when that changed it. */
function radioText(
  asked: string,
  max: number,
  fallback: string,
  what: string,
  warnings: ExportWarning[],
): string {
  const text = toAscii(asked, { forbidUnderscore: false }).text.slice(0, max).trim() || fallback;
  if (text !== asked) {
    pushGeneralWarning(
      warnings,
      `${what} "${asked}" is written as "${text}".`,
      'Names and descriptions',
    );
  }
  return text;
}

export function projectKtWp12Mm9pdy(input: {
  channels: readonly RadioChannelDto[];
  /** Channels that don't transmit while the channel is busy. */
  busyLockNumbers: ReadonlySet<number>;
  /** From the shared zone builder, uncapped, wire names already resolved. */
  zones: readonly RadioZoneDto[];
  warnings: ExportWarning[];
}): { channels: RadioChannelDto[]; zones: RadioZoneDto[] } {
  const { warnings } = input;
  const channels = input.channels.map((ch) => ({
    ...ch,
    ...(input.busyLockNumbers.has(ch.slotIndex) ? { busyLock: true } : {}),
    wireName: radioText(
      ch.wireName,
      LIMITS.NAME_LENGTH,
      `Channel ${ch.slotIndex}`,
      `Channel ${ch.slotIndex}`,
      warnings,
    ),
  }));
  const zones: RadioZoneDto[] = [];
  for (const zone of input.zones) {
    if (zone.channelNumbers.length === 0) {
      pushGeneralWarning(
        warnings,
        `Zone "${zone.wireName}" was left out: none of its channels are written.`,
        'Channel entries',
      );
    } else if (zones.length === LIMITS.ZONE_MAX) {
      pushGeneralWarning(
        warnings,
        `Zone "${zone.wireName}" was left out: the radio holds ${LIMITS.ZONE_MAX} zones. Its channels are still written.`,
        'Channel entries',
      );
    } else {
      const fallback = `Zone ${zones.length + 1}`;
      zones.push({
        wireName: radioText(zone.wireName, LIMITS.ZONE_NAME_LENGTH, fallback, 'Zone', warnings),
        channelNumbers: [...new Set(zone.channelNumbers)],
      });
    }
  }
  return { channels, zones };
}
