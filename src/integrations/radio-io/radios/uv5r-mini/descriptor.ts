/**
 * UV-5R Mini radio descriptor — registry entry for radio I/O.
 */

import { readUv5rMiniIntoLibrary } from './readIntoLibrary.ts';
import type { RadioDescriptor } from '../../types.ts';
import {
  UV5R_MINI_BAUD_RATE,
  UV5R_MINI_BAUD_RATE_FALLBACK,
  UV5R_MINI_CHANNEL_COUNT,
} from './constants.ts';
import {
  extractUv5rMiniHydration,
  mergeChannelsIntoUv5rMiniHydration,
  UV5R_MINI_MODEL_ID,
} from './hydration.ts';
import { createUv5rMiniProtocol, Uv5rMiniProtocol } from './protocol.ts';
import { createUv17ProWriteVerifyHooks } from '../uv17pro-family/writeVerifyHooks.ts';
import { UV5R_MINI_LAYOUT } from '../uv17pro-family/layout.ts';
import { uv5rMiniZoneIntentFromOrganisation } from './modDataIntent.ts';
import { planUv5rMiniStages } from './plannedStages.ts';
import { UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK } from './bleLinks.ts';
import { UV5R_MINI_OPEN_PROFILE_ID } from './zoneBackup.ts';
import { MMZ1_BASE, MMZ1_END } from './modData/index.ts';

export { UV5R_MINI_MODEL_ID };

export const UV5R_MINI_DESCRIPTOR: RadioDescriptor = {
  readIntoLibrary: { read: readUv5rMiniIntoLibrary },
  modelIds: [UV5R_MINI_MODEL_ID, 'UV-5R Mini'],
  label: 'Baofeng UV-5R Mini',
  group: 'Baofeng',
  bleLinks: [UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK],
  bleLinksForProfile(profileId) {
    if (profileId === undefined) return [UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK];
    return profileId === UV5R_MINI_OPEN_PROFILE_ID ? [UV5R_MINI_NUS_LINK] : [UV5R_MINI_FFE0_LINK];
  },
  protocolFactory: createUv5rMiniProtocol,
  capabilities: {
    maxChannels: UV5R_MINI_CHANNEL_COUNT,
    supportsZones: false,
    supportsScanLists: false,
    analogOnly: true,
    supportsBulkRead: true,
  },
  attributionIds: ['chirp', 'neonplug'],
  compatibleProfiles: [
    { formatId: 'radio-io', profileId: 'radio-io-uv5r-mini' },
    { formatId: 'radio-io', profileId: 'radio-io-uv5r-mini-mm9pdy' },
    // Hidden on prod until bench gate B: nobody has programmed Open-UV5R-Mini with Studio yet.
    { formatId: 'radio-io', profileId: 'radio-io-uv5r-mini-open', prodWriteDisabled: true },
  ],
  writeStrategy: 'full-image',
  baudRate: UV5R_MINI_BAUD_RATE,
  baudRateFallback: UV5R_MINI_BAUD_RATE_FALLBACK,
  // The radio ends its clone session about 2 s after the last byte (decoded from the firmware, not yet seen on a
  // radio) and returns to its idle screen. A longer Review reconnects and re-reads, so the Write encodes over what
  // the radio holds now. The protocol's own idle check (`sessionIdleMs`) covers Restore and any other gap.
  programHoldSafeMs: 1500,
  hydration: {
    extractHydration: extractUv5rMiniHydration,
    mergeChannelsIntoHydration: mergeChannelsIntoUv5rMiniHydration,
    // Every Write re-seeds: the write profile follows the build's target (stock, MM9PDY or Open), and a projection
    // without zones clears the intent.
    seedProtocolForUpload(protocol, _bag, organisation, _channels, profileId) {
      if (protocol instanceof Uv5rMiniProtocol) {
        protocol.seedWrite({
          profileId,
          intent: uv5rMiniZoneIntentFromOrganisation(organisation),
        });
      }
    },
  },
  writeVerify: createUv17ProWriteVerifyHooks(UV5R_MINI_LAYOUT, {
    extraSpan: { id: 'mm9pdy-zone-table', label: 'Zone table', start: MMZ1_BASE, end: MMZ1_END },
  }),
  planStages: planUv5rMiniStages,
};
