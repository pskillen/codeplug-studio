/** QYT KT-WP12 running the MM9PDY firmware. A different radio to Studio than the stock KT-WP12: nothing is shared. */
import { createRadioCloneHydrationBag } from '@core/models/radioCloneHydration.ts';
import { KT_WP12_MM9PDY_LIMITS as LIMITS } from '@core/radios/qyt/kt-wp12-mm9pdy/limits.ts';
import { memoryMapToBytes } from '../../kit/memoryMap.ts';
import type { RadioDescriptor } from '../../types.ts';
import { IMAGE_SIZE, KT_WP12_MM9PDY_MODEL_ID } from './layout.ts';
import { CHECK_STAGE, KtWp12Mm9pdyProtocol, READ_STAGE, writeNotBuiltError } from './protocol.ts';
import { readKtWp12Mm9pdyIntoLibrary } from './readIntoLibrary.ts';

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
  compatibleProfiles: [{ formatId: 'radio-io', profileId: 'radio-io-kt-wp12-mm9pdy' }],
  writeStrategy: 'full-image',
  writeUnavailable: true,
  baudRate: 115_200,
  // An estimate: never measured on a radio.
  nominalBytesPerSecond: 3_000,
  planStages: (op) =>
    op === 'read' || op === 'backup'
      ? [
          { label: READ_STAGE, weight: IMAGE_SIZE },
          { label: CHECK_STAGE, weight: IMAGE_SIZE },
        ]
      : [],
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
      throw writeNotBuiltError();
    },
  },
  readIntoLibrary: { read: readKtWp12Mm9pdyIntoLibrary },
};
