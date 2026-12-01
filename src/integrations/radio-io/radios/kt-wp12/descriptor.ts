/**
 * QYT KT-WP12 (and the Anysecu WP-9900 it is sold as) radio descriptor.
 * Cite: CHIRP btech.py KTWP12 (BTechColorWP clone protocol).
 */

import { KT_WP12_LIMITS } from '@core/radios/qyt/kt-wp12/limits.ts';
import type { RadioDescriptor } from '../../types.ts';
import { KT_WP12_LAYOUT, KT_WP12_MODEL_IDS } from '../btech-family/layout.ts';
import {
  extractBtechHydration,
  mergeChannelsIntoBtechHydration,
} from '../btech-family/hydration.ts';
import { checkBtechWriteProjection } from '../btech-family/checkWriteProjection.ts';
import { createBtechPlanStages } from '../btech-family/plannedStages.ts';
import { createBtechCloneProtocol } from '../btech-family/protocol.ts';
import { btechWritePreflight } from '../btech-family/writePreflight.ts';
import { createBtechWriteVerifyHooks } from '../btech-family/writeVerifyHooks.ts';
import { readKtWp12IntoLibrary } from './readIntoLibrary.ts';

export const KT_WP12_DESCRIPTOR: RadioDescriptor = {
  // First id is the backup manifest's model id.
  modelIds: [...KT_WP12_MODEL_IDS],
  label: 'QYT KT-WP12',
  group: 'QYT',
  supportsBle: false,
  protocolFactory: () => createBtechCloneProtocol(KT_WP12_LAYOUT),
  capabilities: {
    maxChannels: KT_WP12_LIMITS.CHANNEL_MAX,
    supportsZones: false,
    supportsScanLists: false,
    analogOnly: true,
    supportsBle: false,
    supportsBulkRead: true,
  },
  attributionIds: ['chirp'],
  compatibleProfiles: [{ formatId: 'radio-io', profileId: 'radio-io-kt-wp12' }],
  writeStrategy: 'full-image',
  // Hidden on production until the owner's bench write (cleared in a later step).
  prodWriteDisabled: true,
  baudRate: KT_WP12_LAYOUT.baudRate,
  // 9600 baud: the default throughput would promise a 3 s Write.
  nominalBytesPerSecond: 800,
  planStages: createBtechPlanStages(KT_WP12_LAYOUT),
  checkWriteProjection: (prepared) => checkBtechWriteProjection(KT_WP12_LAYOUT, prepared),
  writePreflight: btechWritePreflight(KT_WP12_LAYOUT),
  writeVerify: createBtechWriteVerifyHooks(KT_WP12_LAYOUT),
  hydration: {
    extractHydration: (image, meta) => extractBtechHydration(KT_WP12_LAYOUT, image, meta),
    mergeChannelsIntoHydration: (bag, channels, organisation) =>
      mergeChannelsIntoBtechHydration(KT_WP12_LAYOUT, bag, channels, organisation),
  },
  readIntoLibrary: { read: readKtWp12IntoLibrary },
};
