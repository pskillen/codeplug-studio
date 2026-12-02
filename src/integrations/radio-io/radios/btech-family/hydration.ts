/** Bridge MemoryMap and egress radio-clone hydration for the BTech family. */
import {
  createRadioCloneHydrationBag,
  radioCloneImageBytes,
  type RadioCloneHydrationBag,
} from '@core/models/radioCloneHydration.ts';
import type { MemoryMap } from '../../types.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import { memoryMapFromBytes, memoryMapToBytes } from '../../kit/memoryMap.ts';
import type { BtechLayout } from './layout.ts';
import { encodeBtechChannelsIntoImage } from './channelCodec.ts';

export function extractBtechHydration(
  layout: BtechLayout,
  image: MemoryMap,
  meta?: { sourceFileName?: string; capturedAt?: string },
): RadioCloneHydrationBag {
  const bytes = memoryMapToBytes(image);
  if (bytes.length < layout.imageSize) {
    throw new RangeError(
      `${layout.protocolLabel} hydration expects image of 0x${layout.imageSize.toString(16)} bytes`,
    );
  }
  return createRadioCloneHydrationBag({
    radioModelId: layout.radioModelId,
    imageBytes: bytes,
    capturedVia: 'web-serial',
    sourceFileName: meta?.sourceFileName,
    capturedAt: meta?.capturedAt,
  });
}

export function memoryMapFromBtechHydration(bag: RadioCloneHydrationBag): MemoryMap {
  return memoryMapFromBytes(radioCloneImageBytes(bag));
}

/** Encode the channels into a copy of the hydrated image. `organisation` is ignored (no zones or lists). */
export function mergeChannelsIntoBtechHydration(
  layout: BtechLayout,
  bag: RadioCloneHydrationBag,
  channels: readonly RadioChannelDto[],
  organisation?: import('../../radioWriteProjection.ts').RadioWriteOrganisation,
): MemoryMap {
  void organisation;
  const image = memoryMapFromBtechHydration(bag);
  encodeBtechChannelsIntoImage(layout, image, channels);
  return image;
}
