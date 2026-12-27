/** QYT KT-WP12 running the MM9PDY firmware. A different radio to Studio than the stock KT-WP12: nothing is shared. */
import { createRadioCloneHydrationBag } from '@core/models/radioCloneHydration.ts';
import { KT_WP12_MM9PDY_LIMITS as LIMITS } from '@core/radios/qyt/kt-wp12-mm9pdy/limits.ts';
import { memoryMapToBytes } from '../../kit/memoryMap.ts';
import type { RadioDescriptor } from '../../types.ts';
import {
  IMAGE_SIZE,
  KT_WP12_MM9PDY_MODEL_ID,
  PAGE_SIZE,
  RESTORE_PAGE_ADDRESSES,
  SETTINGS_SIZE,
  TABLE_PAGE_ADDRESSES,
} from './layout.ts';
import {
  CHECK_STAGE,
  FINISH_STAGE,
  KtWp12Mm9pdyProtocol,
  READ_BACK_STAGE,
  READ_STAGE,
  SEND_STAGE,
  UNCHANGED_STAGE,
} from './protocol.ts';
import { readKtWp12Mm9pdyIntoLibrary } from './readIntoLibrary.ts';
import {
  ASK_STAGE,
  RESTORE_READ_BACK_STAGE,
  RESTORE_STAGE,
  RESTORE_UNCHANGED_STAGE,
} from './restore.ts';

export const KT_WP12_MM9PDY_DESCRIPTOR: RadioDescriptor = {
  modelIds: [KT_WP12_MM9PDY_MODEL_ID],
  label: 'QYT KT-WP12 (MM9PDY firmware)',
  group: 'QYT',
  protocolFactory: () => new KtWp12Mm9pdyProtocol(),
  capabilities: {
    maxChannels: LIMITS.CHANNEL_MAX,
    supportsZones: true,
    supportsScanLists: false,
    analogOnly: true,
    supportsBulkRead: true,
  },
  attributionIds: [],
  compatibleProfiles: [
    { formatId: 'radio-io', profileId: 'radio-io-kt-wp12-mm9pdy', prodWriteDisabled: true },
  ],
  writeStrategy: 'full-image',
  baudRate: 115_200,
  // An estimate: never measured on a radio.
  nominalBytesPerSecond: 3_000,
  planStages: (op) => {
    const read = [
      { label: READ_STAGE, weight: IMAGE_SIZE },
      { label: CHECK_STAGE, weight: IMAGE_SIZE },
    ];
    if (op === 'restore') {
      return [
        ...read,
        { label: RESTORE_UNCHANGED_STAGE, weight: IMAGE_SIZE },
        { label: ASK_STAGE, weight: PAGE_SIZE },
        { label: RESTORE_STAGE, weight: RESTORE_PAGE_ADDRESSES.length * PAGE_SIZE },
        { label: RESTORE_READ_BACK_STAGE, weight: IMAGE_SIZE },
      ];
    }
    if (op !== 'write') return read;
    return [
      ...read,
      { label: UNCHANGED_STAGE, weight: IMAGE_SIZE },
      { label: SEND_STAGE, weight: TABLE_PAGE_ADDRESSES.length * PAGE_SIZE + SETTINGS_SIZE },
      // No bytes to speak of: about two seconds in which the radio checks its memory and starts from it.
      { label: FINISH_STAGE, weight: 6_000 },
      { label: READ_BACK_STAGE, weight: IMAGE_SIZE },
    ];
  },
  // A session that lapses is opened again, and the load reads everything once more before it sends anything.
  programHoldSafeMs: Infinity,
  successNote:
    'The radio won’t transmit until its calibration check exists: this firmware doesn’t have one yet.',
  hydration: {
    extractHydration: (image, meta) =>
      createRadioCloneHydrationBag({
        radioModelId: KT_WP12_MM9PDY_MODEL_ID,
        imageBytes: memoryMapToBytes(image),
        firmware: meta?.protocol?.readFirmware(image),
        capturedVia: 'web-serial',
        sourceFileName: meta?.sourceFileName,
        capturedAt: meta?.capturedAt,
      }),
    mergeChannelsIntoHydration: () => {
      throw new Error('The KT-WP12 MM9PDY load is made by prepareWriteImage.');
    },
  },
  readIntoLibrary: { read: readKtWp12Mm9pdyIntoLibrary },
};
