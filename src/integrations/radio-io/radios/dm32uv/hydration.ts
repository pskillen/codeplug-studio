/**
 * Bridge MemoryMap ↔ egress radio-clone hydration for DM-32UV (sparse blocks).
 */

import {
  createRadioCloneHydrationBagFromBlocks,
  radioCloneSparseBlockBytes,
  type RadioCloneHydrationBag,
} from '@core/models/radioCloneHydration.ts';
import type { MemoryMap } from '../../types.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import type { RadioWriteOrganisation } from '../../radioWriteProjection.ts';
import { RadioProtocolError } from '../../kit/errors.ts';
import { createMemoryMap } from '../../kit/memoryMap.ts';
import { DM32_BLOCK_SIZE, DM32_MAX_COMBINED_MAP_BYTES, DM32_MODEL_IDS } from './constants.ts';
import { encodeChannelsIntoDm32Image, type Dm32ChannelDecodeContext } from './channelCodec.ts';
import { encodeZonesIntoDm32Image } from './zoneCodec.ts';
import { encodeScanListsIntoDm32Image } from './scanListCodec.ts';
import { encodeTalkGroupsIntoDm32Image } from './talkGroupCodec.ts';
import { encodeRxGroupsIntoDm32Image } from './rxGroupCodec.ts';
import { encodeDm32Mm9pdyStepKeysIntoImage } from './mm9pdyStepKeys.ts';
import {
  encodeDigitalContactsIntoDm32Image,
  planDm32ContactBankWriteBlocks,
} from './contactCodec.ts';
import { encodeRadioIdsIntoDm32Image } from './radioIdCodec.ts';
import { encodeAprsIntoDm32Image } from './aprsCodec.ts';
import { classifyDm32Metadata } from './memory.ts';
import { encodeDm32ChannelLocationPagesIntoImage } from './channelLocationCodec.ts';
import type { Dm32DownloadCache } from './protocol.ts';

export const DM32UV_MODEL_ID = DM32_MODEL_IDS[0];

export function cacheFromBag(bag: RadioCloneHydrationBag): Dm32DownloadCache {
  const blocks = new Map<number, Uint8Array>();
  for (const b of radioCloneSparseBlockBytes(bag)) {
    blocks.set(b.address, b.data);
  }
  const addresses = [...blocks.keys()].sort((a, b) => a - b);
  const addressBase = bag.retain.addressBase ?? addresses[0] ?? 0;
  const last = addresses[addresses.length - 1] ?? addressBase;
  const mapSize = last - addressBase + DM32_BLOCK_SIZE;
  const discovered = addresses.map((address) => {
    const metadata = blocks.get(address)![DM32_BLOCK_SIZE - 1]!;
    return {
      address,
      metadata,
      type: classifyDm32Metadata(metadata),
    };
  });
  return {
    addressBase,
    mapSize,
    firmware: bag.retain.firmware,
    discovered,
    blocks,
    contactsBase: bag.retain.dm32ContactsBase,
    contactsEnd: bag.retain.dm32ContactsEnd,
  };
}

export function memoryMapFromDm32Cache(cache: Dm32DownloadCache): MemoryMap {
  const map = createMemoryMap(cache.mapSize);
  map.fill(0, cache.mapSize, 0xff);
  for (const [addr, data] of cache.blocks) {
    map.set(addr - cache.addressBase, data);
  }
  return map;
}

export function memoryMapFromDm32uvHydration(bag: RadioCloneHydrationBag): MemoryMap {
  return memoryMapFromDm32Cache(cacheFromBag(bag));
}

export function extractDm32uvHydration(
  image: MemoryMap,
  meta?: { sourceFileName?: string; capturedAt?: string; cache?: Dm32DownloadCache },
): RadioCloneHydrationBag {
  const cache = meta?.cache;
  if (!cache || cache.blocks.size === 0) {
    // Fall back: treat entire map as one synthetic block at addressBase 0 (tests only).
    const blocks = [{ address: 0, data: image.bytes.slice() }];
    return createRadioCloneHydrationBagFromBlocks({
      radioModelId: DM32UV_MODEL_ID,
      blocks,
      addressBase: 0,
      capturedVia: 'web-serial',
      sourceFileName: meta?.sourceFileName,
      capturedAt: meta?.capturedAt,
    });
  }
  const blockList = [...cache.blocks.entries()].map(([address, data]) => ({
    address,
    data: data.slice(),
  }));
  return createRadioCloneHydrationBagFromBlocks({
    radioModelId: DM32UV_MODEL_ID,
    blocks: blockList,
    addressBase: cache.addressBase,
    firmware: cache.firmware,
    capturedVia: 'web-serial',
    sourceFileName: meta?.sourceFileName,
    capturedAt: meta?.capturedAt,
    dm32ContactsBase: cache.contactsBase,
    dm32ContactsEnd: cache.contactsEnd,
  });
}

/**
 * Protocol-aware extract used by descriptor hooks when download cache is available.
 * Session download path should call {@link extractDm32uvHydrationFromProtocol}.
 */
export function extractDm32uvHydrationFromProtocol(
  image: MemoryMap,
  cache: Dm32DownloadCache,
  meta?: { sourceFileName?: string; capturedAt?: string },
): RadioCloneHydrationBag {
  return extractDm32uvHydration(image, { ...meta, cache });
}

export const DM32_EMPTY_WRITE_CACHE_MESSAGE =
  'Read this radio in the current session before Write. The DM-32UV write encode needs live sparse-block contents — metadata discovery alone is not enough.';

/**
 * Grow the sparse cache so V-frame 0x0F address-book blocks fit in the MemoryMap.
 * New blocks are 0xFF (not metadata-discovered). Does not walk `contactsEnd`.
 */
export function allocateDm32ContactBankForWrite(
  cache: Dm32DownloadCache,
  contactCount: number,
): number[] {
  if (cache.contactsBase == null) return [];
  const addrs = planDm32ContactBankWriteBlocks(cache.contactsBase, contactCount);
  const first = addrs[0]!;
  const last = addrs[addrs.length - 1]!;
  const newBase = Math.min(cache.addressBase, first);
  const configLast = cache.addressBase + cache.mapSize - DM32_BLOCK_SIZE;
  const newLast = Math.max(configLast, last);
  const combinedSize = newLast - newBase + DM32_BLOCK_SIZE;
  if (combinedSize <= 0 || combinedSize > DM32_MAX_COMBINED_MAP_BYTES) {
    throw new RadioProtocolError(
      `DM-32UV address-book write span ${combinedSize} bytes exceeds the combined map ceiling`,
    );
  }
  for (const addr of addrs) {
    if (!cache.blocks.has(addr)) {
      const block = new Uint8Array(DM32_BLOCK_SIZE);
      block.fill(0xff);
      cache.blocks.set(addr, block);
    }
  }
  cache.addressBase = newBase;
  cache.mapSize = combinedSize;
  cache.contactWriteAddresses = addrs;
  return addrs;
}

export const DM32_NO_ADDRESS_BOOK_MESSAGE =
  'This radio did not report where its address book is, so Studio cannot write Digital contacts by themselves. Nothing was sent.';

/** Overlay the build projection onto an existing sparse DM-32 image (live cache; stash merge is inspect-only). */
export function encodeDm32uvProjectionOntoImage(
  image: MemoryMap,
  cache: Dm32DownloadCache,
  channels: readonly RadioChannelDto[],
  organisation?: RadioWriteOrganisation,
): MemoryMap {
  let next = image;
  const addressBookOnly = organisation?.contactStoreOnly === true;
  cache.addressBookOnly = addressBookOnly;
  if (addressBookOnly && (cache.contactsBase == null || !organisation?.digitalContacts)) {
    throw new RadioProtocolError(DM32_NO_ADDRESS_BOOK_MESSAGE);
  }
  if (organisation?.digitalContacts && cache.contactsBase != null) {
    allocateDm32ContactBankForWrite(cache, organisation.digitalContacts.length);
    next = memoryMapFromDm32Cache(cache);
  }
  const ctx: Dm32ChannelDecodeContext = {
    addressBase: cache.addressBase,
    discovered: cache.discovered,
  };
  // Indices before channel FK bytes
  if (organisation?.talkGroups && !addressBookOnly) {
    next = encodeTalkGroupsIntoDm32Image(next, ctx, organisation.talkGroups);
  }
  if (organisation?.digitalContacts && cache.contactsBase != null) {
    next = encodeDigitalContactsIntoDm32Image(
      next,
      {
        addressBase: cache.addressBase,
        contactsBase: cache.contactsBase,
        contactsEnd: cache.contactsEnd,
        discoveredAddresses: [...cache.blocks.keys()],
      },
      organisation.digitalContacts,
    );
  }
  if (addressBookOnly) {
    cache.zoneWriteAddresses = undefined;
    cache.locationWritePages = undefined;
    return next;
  }
  if (organisation?.rxGroups) {
    next = encodeRxGroupsIntoDm32Image(next, ctx, organisation.rxGroups, {
      writeTimeSlotOverrides: organisation.writeRxGroupTimeSlotOverrides === true,
    });
  }
  next = encodeChannelsIntoDm32Image(next, ctx, channels);
  if (organisation?.zones) {
    const channelCount = Math.max(0, ...channels.filter((c) => !c.empty).map((c) => c.slotIndex));
    const claimedAddresses: number[] = [];
    next = encodeZonesIntoDm32Image(next, ctx, organisation.zones, {
      channelCount,
      claimedAddresses,
    });
    // Addresses only. Do not insert the stamped tag into cache.blocks before remap.
    cache.zoneWriteAddresses = claimedAddresses;
  }
  if (organisation?.writeChannelLocationTable === true) {
    // MM9PDY only, after the channel encode so the fingerprint uses the encoded record.
    // Zone claims run first; their pages are never reused for a location page.
    const result = encodeDm32ChannelLocationPagesIntoImage(
      next,
      ctx,
      channels,
      organisation.channelDistanceUnit ?? 'km',
      new Set(cache.zoneWriteAddresses ?? []),
    );
    cache.locationWritePages = result.pages;
  } else {
    // Stock: never touch the location tags.
    cache.locationWritePages = undefined;
  }
  if (organisation?.scanLists) {
    next = encodeScanListsIntoDm32Image(next, ctx, organisation.scanLists);
  }
  if (organisation?.radioIds != null) {
    next = encodeRadioIdsIntoDm32Image(next, ctx, organisation.radioIds);
  }
  if (organisation?.aprs) {
    next = encodeAprsIntoDm32Image(next, ctx, organisation.aprs);
  }
  if (organisation?.assignMm9pdyStepKeys === true) {
    next = encodeDm32Mm9pdyStepKeysIntoImage(next, ctx);
  }
  return next;
}

/** Encode modelled overlay onto live download-cache contents. Empty cache is refused. */
export function encodeDm32uvWriteImageFromDownloadCache(
  cache: Dm32DownloadCache | null | undefined,
  channels: readonly RadioChannelDto[],
  organisation?: RadioWriteOrganisation,
): MemoryMap {
  if (!cache || cache.blocks.size === 0) {
    throw new RadioProtocolError(DM32_EMPTY_WRITE_CACHE_MESSAGE);
  }
  return encodeDm32uvProjectionOntoImage(
    memoryMapFromDm32Cache(cache),
    cache,
    channels,
    organisation,
  );
}

export function mergeChannelsIntoDm32uvHydration(
  bag: RadioCloneHydrationBag,
  channels: readonly RadioChannelDto[],
  organisation?: RadioWriteOrganisation,
): MemoryMap {
  const cache = cacheFromBag(bag);
  return encodeDm32uvProjectionOntoImage(
    memoryMapFromDm32uvHydration(bag),
    cache,
    channels,
    organisation,
  );
}
