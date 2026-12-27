import { KT_WP12_MM9PDY_LIMITS as LIMITS } from '@core/radios/qyt/kt-wp12-mm9pdy/limits.ts';
import type { RadioReadZone } from '@core/services/radioRead/upsertReadZones.ts';
import { RadioProtocolError, adviseRadioError } from '../../kit/errors.ts';
import { memoryMapToBytes } from '../../kit/memoryMap.ts';
import type { RadioLibraryRead } from '../../readIntoLibrary.ts';
import type { ProgressFn, RadioSession } from '../../types.ts';
import { calibrationCheck, type CalibrationCheck } from './calibrationCheck.ts';
import { channelsFromMemory } from './channelDto.ts';
import { ForeignMemoryError, decodeMemory, type DecodedMemory, type RecordTable } from './image.ts';
import { KtWp12Mm9pdyProtocol } from './protocol.ts';

/** What the radio holds that a library read leaves out. All of it is in a backup. */
export const KT_WP12_MM9PDY_READ_DROPPED_FIELDS = [
  'FM presets',
  'DTMF memories',
  'Radio settings and transmit ranges',
] as const;

function zonesFromMemory(memory: DecodedMemory): RadioReadZone[] {
  const zones: RadioReadZone[] = [];
  for (let number = 1; number <= LIMITS.ZONE_MAX; number++) {
    const channelNumbers = [...memory.channels.records]
      .filter(([, ch]) => ch.zones.includes(number))
      .map(([n]) => n);
    const record = memory.zones.records.get(number);
    if (!record && channelNumbers.length === 0) continue;
    zones.push({ wireName: record?.name || `Zone ${number}`, channelNumbers });
  }
  return zones;
}

function damageNote(what: string, table: RecordTable<unknown>): string[] {
  if (table.damaged.length === 0) return [];
  const list = table.damaged.map((d) => `${d.number} (${d.reason})`).join(', ');
  return [`Skipped damaged ${what}: ${list}. The rest were read.`];
}

function heldCheck({ identity }: KtWp12Mm9pdyProtocol): CalibrationCheck {
  if (!identity) throw new Error('The radio was read without a HELLO');
  return calibrationCheck(identity);
}

/** The radio's whole memory, decoded, or an error the user can read when there is no codeplug of ours in it. */
export async function readMemory(
  session: RadioSession,
  opts: { onProgress?: ProgressFn; signal?: AbortSignal },
) {
  const { radio } = session;
  if (!(radio instanceof KtWp12Mm9pdyProtocol)) throw new Error('Expected a KT-WP12 MM9PDY radio');
  const image = memoryMapToBytes(await radio.download(opts));
  let memory: DecodedMemory;
  try {
    memory = decodeMemory(image);
  } catch (err) {
    if (!(err instanceof ForeignMemoryError)) throw err;
    throw adviseRadioError(new RadioProtocolError(err.message), {
      retry: 'none',
      sent: 'nothing-sent',
    });
  }
  return { radio, image, memory, calibration: heldCheck(radio) };
}

export async function readKtWp12Mm9pdyIntoLibrary(
  session: RadioSession,
  opts: { onProgress?: ProgressFn; signal?: AbortSignal },
): Promise<RadioLibraryRead> {
  const { radio, memory, calibration } = await readMemory(session, opts);
  const notes = [
    `Calibration check: ${calibration.text}`,
    ...damageNote('channels', memory.channels),
    ...damageNote('zone names', memory.zones),
  ];
  const toneLock = [...memory.channels.records].filter(([, ch]) => ch.busyLock === 'tone');
  if (toneLock.length > 0) {
    notes.push(
      `These channels wait for a tone before they transmit (busy lock by tone). Studio has only busy lock for a busy channel, so they were read as that: ${toneLock.map(([n]) => n).join(', ')}.`,
    );
  }
  if (memory.journalApplied) {
    notes.push('The radio was still saving an edit made on it. The read has the newer version.');
  }
  return {
    modelLabel: session.descriptor.label,
    profileId: 'radio-io-kt-wp12-mm9pdy',
    firmwareLabel: radio.readFirmware() ?? 'MM9PDY',
    channels: channelsFromMemory(memory).map((c) => ({ ...c, analogMode: 'fm' as const })),
    zones: zonesFromMemory(memory),
    droppedFields: KT_WP12_MM9PDY_READ_DROPPED_FIELDS,
    notes,
  };
}
