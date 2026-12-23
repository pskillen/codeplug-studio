/**
 * RadioFoundry cable descriptors.
 * Web Serial and the Android app both open at the descriptor baud. No transport picker.
 *
 * `programHoldSafeMs` is Infinity: the debug link has no idle disconnect, so a long
 * Review must not force reconnect and re-read. The 10 second figure in the fast-codeplug
 * spec is the write session after BEGIN, and that session is not open while Review shows.
 */

import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';
import { RadioProtocolError } from '../../kit/errors.ts';
import type { MemoryMap, RadioDescriptor, RadioHydrationHooks } from '../../types.ts';
import {
  DM1701_RADIOFOUNDRY_CABLE_BOARD,
  AT_D890UV_RADIOFOUNDRY_CABLE_BOARD,
  DM32UV_RADIOFOUNDRY_CABLE_BOARD,
  MD9600_RADIOFOUNDRY_CABLE_BOARD,
  RT84_RADIOFOUNDRY_CABLE_BOARD,
  RT90_RADIOFOUNDRY_CABLE_BOARD,
  type RadioFoundryCableBoard,
} from './board.ts';
import { planRadioFoundryStages } from './plannedStages.ts';
import { createRadioFoundryCableProtocol } from './protocol.ts';
import { radioFoundrySatelliteKepsCapability } from './satelliteKepsDescriptor.ts';
import { radioFoundryWritePreflight } from './writePreflight.ts';

/** One RadioFoundry radio's descriptor. Every board gets one from here; nothing else differs per board. */
export function createRadioFoundryDescriptor(board: RadioFoundryCableBoard): RadioDescriptor {
  const hydration: RadioHydrationHooks = {
    extractHydration: (_image, meta) => ({
      formatId: 'radio-clone',
      capturedAt: meta?.capturedAt ?? new Date(0).toISOString(),
      ...(meta?.sourceFileName ? { sourceFileName: meta.sourceFileName } : {}),
      retain: {
        radioModelId: board.modelId,
        capturedVia: 'web-serial',
        imageBase64: '',
        imageByteLength: 0,
      },
    }),
    mergeChannelsIntoHydration: (): MemoryMap => {
      throw new RadioProtocolError(
        'RadioFoundry write overlays the serialised codeplug onto the bytes read in this session. It does not merge a saved clone.',
      );
    },
  };
  return {
    modelIds: [board.modelId],
    label: board.label,
    group: board.group,
    supportsBle: false,
    protocolFactory: () => createRadioFoundryCableProtocol(board),
    capabilities: {
      maxChannels: RADIOFOUNDRY_LIMITS.CHANNEL_MAX,
      supportsZones: true,
      supportsScanLists: false,
      analogOnly: false,
      supportsBle: false,
      supportsBulkRead: true,
    },
    attributionIds: [],
    compatibleProfiles: [{ formatId: 'radio-io', profileId: board.radioIoProfileId }],
    writeStrategy: 'selective-ranges',
    baudRate: board.baudRate,
    hydration,
    planStages: planRadioFoundryStages,
    writePreflight: (session, ctx) => radioFoundryWritePreflight(session, ctx),
    programHoldSafeMs: Number.POSITIVE_INFINITY,
    satelliteKeps: radioFoundrySatelliteKepsCapability(board.limits.BANDS_HZ),
    ...(board.prodWriteDisabled ? { prodWriteDisabled: true } : {}),
  };
}

export const DM32_RADIOFOUNDRY_DESCRIPTOR: RadioDescriptor = createRadioFoundryDescriptor(
  DM32UV_RADIOFOUNDRY_CABLE_BOARD,
);

export const DM1701_RADIOFOUNDRY_DESCRIPTOR: RadioDescriptor = createRadioFoundryDescriptor(
  DM1701_RADIOFOUNDRY_CABLE_BOARD,
);

export const RT84_RADIOFOUNDRY_DESCRIPTOR: RadioDescriptor = createRadioFoundryDescriptor(
  RT84_RADIOFOUNDRY_CABLE_BOARD,
);

export const MD9600_RADIOFOUNDRY_DESCRIPTOR: RadioDescriptor = createRadioFoundryDescriptor(
  MD9600_RADIOFOUNDRY_CABLE_BOARD,
);

export const RT90_RADIOFOUNDRY_DESCRIPTOR: RadioDescriptor = createRadioFoundryDescriptor(
  RT90_RADIOFOUNDRY_CABLE_BOARD,
);

export const AT_D890UV_RADIOFOUNDRY_DESCRIPTOR: RadioDescriptor = createRadioFoundryDescriptor(
  AT_D890UV_RADIOFOUNDRY_CABLE_BOARD,
);
