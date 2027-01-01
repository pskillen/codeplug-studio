/**
 * DM-32UV CloneImageRadio — V-frame + 4KB sparse block download.
 * Cite: NeonPlug dm32uv/protocol.ts session flow (facts only).
 */

import type { BytePipe, CloneImageRadio, IdentResult, MemoryMap, ProgressFn } from '../../types.ts';
import type { RadioBackupManifestV1 } from '../../backup/types.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import { createMemoryMap } from '../../kit/memoryMap.ts';
import { reportProgress, throwIfAborted } from '../../kit/progress.ts';
import { RadioProtocolError } from '../../kit/errors.ts';
import {
  DM32_BLOCK_SIZE,
  DM32_CONNECTION,
  DM32_METADATA,
  DM32_MODEL_IDS,
  DM32_VFRAME,
  DM32_VFRAME_QUERY_IDS,
  DM32_MAX_COMBINED_MAP_BYTES,
} from './constants.ts';
import { decodeChannelsFromDm32Image, encodeChannelsIntoDm32Image } from './channelCodec.ts';
import {
  dm32AsciiHandshake,
  dm32CaptureFactorySector,
  dm32EnterProgrammingMode,
  dm32QueryVFrame,
  dm32ReadMemory,
  dm32WriteMemory,
  parseConfigRangeFromV0a,
  parseFirmwareFromVFrames,
  type Dm32FactorySectorCapture,
  type Dm32SettleOptions,
} from './connection.ts';
import {
  alignConfigEnd,
  bulkReadDm32Blocks,
  classifyDm32Metadata,
  discoverDm32MemoryBlocks,
  groupDm32BlocksForProgress,
  readChannelCount,
  selectBlocksToBulkRead,
  selectDm32CalibrationPages,
  type Dm32ConfigWindow,
  type Dm32DiscoveredBlock,
} from './memory.ts';
import {
  assertDm32OutgoingBlockIsNotCalibration,
  dm32OutgoingBlockIsCalibration,
} from './backupRestoreRoles.ts';
import { remapDm32BlocksByMetadata, remapDm32MemoryMapByTranslations } from './remap.ts';
import {
  assertDm32ChannelLocationPagesWritable,
  isDm32ChannelLocationTag,
  type Dm32ChannelLocationWritePage,
} from './channelLocationCodec.ts';
import type { WriteVerifyStagingSnapshot } from '../../writeVerify.ts';
import { captureWriteVerifyStaging } from '../../writeVerifyCompare.ts';
import {
  dm32MaxContactsFromFirmware,
  parseDm32ContactsRange,
  parseDm32MaxContacts,
  planDm32ContactBankBlocks,
  readDm32ContactCountFromBlock,
} from './contactCodec.ts';
import {
  assertDm32RestoreAddressMap,
  assertDm32RestoreUniqueOccupiedTags,
  dm32ArchiveLiveCalibrationAddress,
  listDm32RestoreBlocks,
  type Dm32RestoreLiveAddressMap,
} from './restoreFromBackup.ts';

/** V-frame config window from connect — not overwritten when seeding hydration for Write. */
export interface Dm32LiveLayout {
  addressBase: number;
  alignedEnd: number;
  mapSize: number;
}

export interface Dm32DownloadCache {
  addressBase: number;
  mapSize: number;
  firmware?: string;
  modelString?: string;
  discovered: Dm32DiscoveredBlock[];
  /** Absolute address → 4KB payload. */
  blocks: Map<number, Uint8Array>;
  /** V-frame 0x0F contact bank absolute start (when known). */
  contactsBase?: number;
  contactsEnd?: number;
  /** Max contacts from V-frame 0x10 or firmware fallback. */
  maxContacts?: number;
  /** Address-book 4KB blocks allocated for this Write (not in metadata discovery). */
  contactWriteAddresses?: number[];
  /** Set by the Write encoder: send {@link contactWriteAddresses} and no codeplug block. */
  addressBookOnly?: boolean;
  /**
   * Free pages claimed for a missing zone tag (`0x5C`–`0x64`). Not inserted into
   * `blocks` before remap — upload unions these addresses after a live free-page check.
   */
  zoneWriteAddresses?: number[];
  /**
   * MM9PDY channel location pages for this Write (reused live pages and claimed free
   * pages). Not inserted into `blocks`: upload checks each against the live metadata scan,
   * writes it, and keeps it out of the sparse cache so a later stock Write never resends it.
   */
  locationWritePages?: Dm32ChannelLocationWritePage[];
}

function blocksToMemoryMap(cache: Dm32DownloadCache): MemoryMap {
  const map = createMemoryMap(cache.mapSize);
  map.fill(0, cache.mapSize, 0xff);
  for (const [addr, data] of cache.blocks) {
    const offset = addr - cache.addressBase;
    if (offset < 0 || offset + data.length > cache.mapSize) {
      throw new RangeError(
        `Block 0x${addr.toString(16)} out of MemoryMap window (base=0x${cache.addressBase.toString(16)}, size=${cache.mapSize})`,
      );
    }
    map.set(offset, data);
  }
  return map;
}

/**
 * A claimed zone page may be written only while the live metadata byte is still
 * free. Any other value fails the upload. Do not search for a substitute page.
 */
function assertZoneClaimPagesStillFree(
  addresses: readonly number[],
  liveDiscovered: readonly { address: number; metadata: number }[],
): void {
  for (const addr of addresses) {
    const liveMeta = liveDiscovered.find((block) => block.address === addr)?.metadata;
    if (liveMeta === DM32_METADATA.EMPTY || liveMeta === DM32_METADATA.EMPTY_ALT) continue;
    const shown = liveMeta == null ? 'missing' : `0x${liveMeta.toString(16)}`;
    throw new RadioProtocolError(
      `DM-32UV zone page 0x${addr.toString(16)} is not a free page (live metadata ${shown}). Read the radio again before Write.`,
    );
  }
}

export function memoryMapToDm32Blocks(
  image: MemoryMap,
  addressBase: number,
  addresses: readonly number[],
): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  for (const addr of addresses) {
    const offset = addr - addressBase;
    out.set(addr, image.get(offset, DM32_BLOCK_SIZE).slice());
  }
  return out;
}

export class Dm32uvProtocol implements CloneImageRadio {
  private pipe: BytePipe | null = null;
  private settle: Dm32SettleOptions = { settleScale: 1 };
  private cache: Dm32DownloadCache | null = null;
  /** Live config range from V-frame 0x0A at connect — survives hydration seed. */
  private liveLayout: Dm32LiveLayout | null = null;
  /** Matched factory-sector bytes, or null when backup did not keep them. */
  private factorySector: Uint8Array | null = null;
  private factorySectorCapture: Dm32FactorySectorCapture | { status: 'not-requested' } = {
    status: 'not-requested',
  };
  /** V-frame 0x02 payload (eFuse UID plus 4 derived bytes). Not a serial. */
  private efuseIdentity: Uint8Array | null = null;
  private programming = false;
  private lastUploadStaging: WriteVerifyStagingSnapshot | undefined;

  /** Last successful download cache (for hydration / RMW). */
  getDownloadCache(): Dm32DownloadCache | null {
    return this.cache;
  }

  /** Matched 4096-byte factory sector, or null when it was not kept. */
  getFactorySector(): Uint8Array | null {
    return this.factorySector ? this.factorySector.slice() : null;
  }

  /** `not-requested` on Write/Restore. `not-kept` when the two backup reads disagree or fail. */
  getFactorySectorCapture(): Dm32FactorySectorCapture | { status: 'not-requested' } {
    if (this.factorySectorCapture.status !== 'kept') return this.factorySectorCapture;
    return { status: 'kept', bytes: this.factorySectorCapture.bytes.slice() };
  }

  /** V-frame `0x02` payload when the radio sent one. Not stored as `manifest.serial`. */
  getEfuseIdentity(): Uint8Array | null {
    return this.efuseIdentity ? this.efuseIdentity.slice() : null;
  }

  /**
   * Live V-frame `0x0A` window from this connect: block addresses from
   * `addressBase` through `alignedEnd`. The app does not hard-code the bounds.
   */
  getLiveConfigWindow(): Dm32ConfigWindow | null {
    if (!this.liveLayout) return null;
    return { start: this.liveLayout.addressBase, end: this.liveLayout.alignedEnd };
  }

  /** V-frame bases from this PROGRAM connect — compared to the backup manifest. */
  getLiveRestoreAddressMap(): Dm32RestoreLiveAddressMap {
    return {
      addressBase: this.liveLayout?.addressBase ?? this.cache?.addressBase,
      dm32ContactsBase: this.cache?.contactsBase,
      dm32ContactsEnd: this.cache?.contactsEnd,
    };
  }

  /**
   * Re-bind sparse block addresses from a prior Read hydration.
   * Required before upload when this session did not run download (typical
   * Write after remount / disconnect — connect alone leaves blocks empty).
   */
  seedDownloadCache(seed: Dm32DownloadCache): void {
    if (seed.blocks.size === 0) {
      throw new RadioProtocolError('DM-32UV hydration has no sparse blocks to write');
    }
    if (!this.cache) {
      this.cache = {
        addressBase: seed.addressBase,
        mapSize: seed.mapSize,
        firmware: seed.firmware,
        modelString: seed.modelString,
        discovered: seed.discovered.map((b) => ({ ...b })),
        blocks: new Map(seed.blocks),
        contactsBase: seed.contactsBase,
        contactsEnd: seed.contactsEnd,
        maxContacts: seed.maxContacts,
        contactWriteAddresses: seed.contactWriteAddresses
          ? [...seed.contactWriteAddresses]
          : undefined,
        zoneWriteAddresses: seed.zoneWriteAddresses ? [...seed.zoneWriteAddresses] : undefined,
        locationWritePages: seed.locationWritePages?.map((p) => ({ ...p })),
      };
      return;
    }
    this.cache.addressBase = seed.addressBase;
    this.cache.mapSize = seed.mapSize;
    this.cache.firmware = seed.firmware ?? this.cache.firmware;
    this.cache.discovered = seed.discovered.map((b) => ({ ...b }));
    this.cache.blocks = new Map(seed.blocks);
    this.cache.contactsBase = seed.contactsBase;
    this.cache.contactsEnd = seed.contactsEnd;
    this.cache.maxContacts = seed.maxContacts;
    this.cache.contactWriteAddresses = seed.contactWriteAddresses
      ? [...seed.contactWriteAddresses]
      : undefined;
    this.cache.zoneWriteAddresses = seed.zoneWriteAddresses
      ? [...seed.zoneWriteAddresses]
      : undefined;
    this.cache.locationWritePages = seed.locationWritePages?.map((p) => ({ ...p }));
  }

  async connect(
    pipe: BytePipe,
    opts?: { signal?: AbortSignal; settleScale?: number; captureFactorySector?: boolean },
  ): Promise<IdentResult> {
    this.pipe = pipe;
    this.settle = { settleScale: opts?.settleScale ?? 1, signal: opts?.signal };
    this.cache = null;
    this.programming = false;
    this.factorySector = null;
    this.factorySectorCapture = { status: 'not-requested' };
    this.efuseIdentity = null;

    const { modelString } = await dm32AsciiHandshake(pipe, this.settle);
    if (opts?.captureFactorySector) {
      const capture = await dm32CaptureFactorySector(pipe, this.settle);
      this.factorySectorCapture = capture;
      this.factorySector = capture.status === 'kept' ? capture.bytes.slice() : null;
    }
    const vframes = new Map<number, Uint8Array>();
    for (const id of DM32_VFRAME_QUERY_IDS) {
      throwIfAborted(opts?.signal);
      try {
        const reply = await dm32QueryVFrame(pipe, id, this.settle);
        vframes.set(id, reply.payload);
      } catch {
        // NeonPlug continues when a single V-frame fails.
      }
    }

    const efuse = vframes.get(DM32_VFRAME.EFUSE_IDENTITY);
    this.efuseIdentity = efuse && efuse.byteLength > 0 ? efuse.slice() : null;

    const layoutPayload = vframes.get(DM32_VFRAME.MEMORY_LAYOUT);
    if (!layoutPayload) {
      throw new RadioProtocolError('DM-32UV missing V-frame 0x0A memory layout');
    }
    const range = parseConfigRangeFromV0a(layoutPayload);
    const addressBase = range.start;
    const alignedEnd = alignConfigEnd(range.end);
    const mapSize = alignedEnd - addressBase + DM32_BLOCK_SIZE;

    const contactsRange = parseDm32ContactsRange(
      vframes.get(DM32_VFRAME.CONTACTS) ?? new Uint8Array(),
    );
    const firmware = parseFirmwareFromVFrames(vframes);
    const maxContacts =
      parseDm32MaxContacts(vframes.get(DM32_VFRAME.MAX_CONTACTS) ?? new Uint8Array()) ??
      dm32MaxContactsFromFirmware(firmware);

    this.liveLayout = { addressBase, alignedEnd, mapSize };
    this.cache = {
      addressBase,
      mapSize,
      firmware,
      modelString,
      discovered: [],
      blocks: new Map(),
      maxContacts,
      ...(contactsRange
        ? { contactsBase: contactsRange.start, contactsEnd: contactsRange.end }
        : {}),
    };

    await dm32EnterProgrammingMode(pipe, this.settle);
    this.programming = true;

    return {
      raw: new TextEncoder().encode(modelString),
      firmwareHint: this.cache.firmware,
      modelHints: [...DM32_MODEL_IDS],
    };
  }

  async disconnect(): Promise<void> {
    this.pipe = null;
    this.programming = false;
  }

  async download(
    opts: { onProgress?: ProgressFn; signal?: AbortSignal; progressStage?: string } = {},
  ): Promise<MemoryMap> {
    if (!this.pipe || !this.cache || !this.programming) {
      throw new RadioProtocolError('DM-32UV not connected / not in PROGRAM mode');
    }
    const settle = { ...this.settle, signal: opts.signal ?? this.settle.signal };
    const contentStage = opts.progressStage;

    reportProgress(
      opts.onProgress,
      {
        cur: 0,
        max: 100,
        msg: 'Discovering memory map…',
        stage: 'Discover memory map',
      },
      opts.signal,
    );
    const discovered = await discoverDm32MemoryBlocks(
      this.pipe,
      this.cache.addressBase,
      this.cache.addressBase + this.cache.mapSize - 1,
      { ...settle, onProgress: opts.onProgress },
    );
    this.cache.discovered = discovered;

    const firstChannel = discovered.find((b) => b.metadata === DM32_METADATA.CHANNEL_FIRST);
    let channelCount = 0;
    if (firstChannel) {
      channelCount = await readChannelCount(this.pipe, firstChannel.address, settle);
    }

    if (!this.liveLayout) {
      throw new RadioProtocolError('DM-32UV live memory layout unknown — reconnect before Read');
    }
    const toRead = selectBlocksToBulkRead(discovered, channelCount, {
      start: this.liveLayout.addressBase,
      end: this.liveLayout.alignedEnd,
    });
    const groups = groupDm32BlocksForProgress(toRead);
    this.cache.blocks = new Map();
    for (const group of groups) {
      const stage = contentStage ?? group.stage;
      reportProgress(
        opts.onProgress,
        {
          cur: 0,
          max: group.blocks.length || 1,
          msg: contentStage ? `Reading live block contents…` : `Reading ${group.stage}…`,
          stage,
        },
        opts.signal,
      );
      const part = await bulkReadDm32Blocks(this.pipe, group.blocks, {
        ...settle,
        onProgress: opts.onProgress,
        stage,
      });
      for (const [addr, data] of part) {
        this.cache.blocks.set(addr, data);
      }
    }

    // Digital address-book (V-frame 0x0F) is intentionally not folded into the hydration
    // stash — L01 ranges are huge and often empty; modelled Write does not need RMW of
    // that bank today. Connect still records contactsBase/End/maxContacts. To pull the
    // bank later (NeonPlug readContacts), call {@link foldContactBankIntoDownloadCache}.

    return blocksToMemoryMap(this.cache);
  }

  /**
   * Future contacts Read: fold the V-frame 0x0F address book into the sparse cache by
   * header count (never walk the full L01 end span — that caused ~3464-block runaways).
   * Not invoked from {@link download}; kept for when hydration needs digital contacts.
   */
  async foldContactBankIntoDownloadCache(opts: {
    onProgress?: ProgressFn;
    signal?: AbortSignal;
  }): Promise<void> {
    if (!this.pipe || !this.cache || !this.programming) {
      throw new RadioProtocolError('DM-32UV not connected / not in PROGRAM mode');
    }
    if (
      this.cache.contactsBase == null ||
      this.cache.contactsEnd == null ||
      this.cache.contactsEnd <= this.cache.contactsBase
    ) {
      return;
    }
    const settle = { ...this.settle, signal: opts.signal ?? this.settle.signal };
    const contactsBase = this.cache.contactsBase;
    const firstBlockAddr = Math.floor(contactsBase / DM32_BLOCK_SIZE) * DM32_BLOCK_SIZE;
    reportProgress(
      opts.onProgress,
      { cur: 0, max: 1, msg: 'Reading contact bank header', stage: 'Digital contacts' },
      opts.signal,
    );
    const firstBlock = await dm32ReadMemory(this.pipe, firstBlockAddr, DM32_BLOCK_SIZE, settle);
    const countFromHeader = readDm32ContactCountFromBlock(firstBlock, contactsBase, firstBlockAddr);
    const plan = planDm32ContactBankBlocks({
      contactsBase,
      contactsEnd: this.cache.contactsEnd,
      countFromHeader,
      maxContacts: this.cache.maxContacts ?? dm32MaxContactsFromFirmware(this.cache.firmware),
    });

    const contactBlocks: Dm32DiscoveredBlock[] = plan.blockAddresses.map((address) => ({
      address,
      metadata: 0xff,
      type: 'unknown' as const,
    }));
    const contactLast = plan.blockAddresses[plan.blockAddresses.length - 1]!;
    const newBase = Math.min(this.cache.addressBase, firstBlockAddr);
    const configLast = this.cache.addressBase + this.cache.mapSize - DM32_BLOCK_SIZE;
    const newLast = Math.max(configLast, contactLast);
    const combinedSize = newLast - newBase + DM32_BLOCK_SIZE;
    if (combinedSize <= 0 || combinedSize > DM32_MAX_COMBINED_MAP_BYTES) {
      return;
    }
    this.cache.blocks.set(firstBlockAddr, firstBlock);
    const remaining = contactBlocks.filter((b) => b.address !== firstBlockAddr);
    if (remaining.length > 0) {
      const contactData = await bulkReadDm32Blocks(this.pipe, remaining, {
        ...settle,
        onProgress: opts.onProgress,
        stage: 'Digital contacts',
      });
      for (const [addr, data] of contactData) {
        this.cache.blocks.set(addr, data);
      }
    }
    this.cache.addressBase = newBase;
    this.cache.mapSize = combinedSize;
  }

  async upload(
    image: MemoryMap,
    opts: { onProgress?: ProgressFn; signal?: AbortSignal },
  ): Promise<void> {
    if (!this.pipe || !this.cache) {
      throw new RadioProtocolError('DM-32UV not connected');
    }
    if (!this.programming) {
      await dm32EnterProgrammingMode(this.pipe, {
        ...this.settle,
        signal: opts.signal ?? this.settle.signal,
      });
      this.programming = true;
    }
    if (this.cache.blocks.size === 0) {
      throw new RadioProtocolError(
        'DM-32UV upload has no sparse blocks — seed from a prior Read hydration before Write',
      );
    }
    if (!this.liveLayout) {
      throw new RadioProtocolError('DM-32UV live memory layout unknown — reconnect before Write');
    }

    const settle = { ...this.settle, signal: opts.signal ?? this.settle.signal };
    const seededAddressBase = this.cache.addressBase;
    const seededBlocks = new Map(this.cache.blocks);
    const seededDiscovered = this.cache.discovered.map((b) => ({ ...b }));

    reportProgress(
      opts.onProgress,
      {
        cur: 0,
        max: 100,
        msg: 'Discovering live memory map…',
        stage: 'Discover memory map',
      },
      opts.signal,
    );
    const liveDiscovered = await discoverDm32MemoryBlocks(
      this.pipe,
      this.liveLayout.addressBase,
      this.liveLayout.alignedEnd,
      { ...settle, onProgress: opts.onProgress },
    );

    const remapOutcome = remapDm32BlocksByMetadata(seededBlocks, seededDiscovered, liveDiscovered);
    if (!remapOutcome.ok) {
      const sample = remapOutcome.missing
        .slice(0, 3)
        .map(
          (m) => `tag 0x${m.metadata.toString(16)} (hydration 0x${m.seededAddress.toString(16)})`,
        )
        .join('; ');
      throw new RadioProtocolError(
        `Live radio memory map is missing required banks (${sample}). Read from the radio to refresh unmodelled settings, or reprogram with vendor CPS.`,
      );
    }

    const { blocks: remappedBlocks, discovered: remappedDiscovered, translations } = remapOutcome;
    const contactWriteAddresses = [...(this.cache.contactWriteAddresses ?? [])];
    // Not a remap bank: the radio does not already have this tag. Union the
    // address after the live byte is still free.
    const zoneWriteAddresses = [...(this.cache.zoneWriteAddresses ?? [])];
    assertZoneClaimPagesStillFree(zoneWriteAddresses, liveDiscovered);
    // MM9PDY only. Stock encodes leave this empty, so stock never writes the location tags.
    const locationWritePages = this.cache.locationWritePages ?? [];
    assertDm32ChannelLocationPagesWritable(locationWritePages, liveDiscovered);
    const locationAddresses = locationWritePages.map((p) => p.address);
    if (locationAddresses.some((addr) => zoneWriteAddresses.includes(addr))) {
      throw new RadioProtocolError(
        'DM-32UV channel location page collides with a claimed zone page. Read the radio again before Write.',
      );
    }
    // Location tags never ride along as sparse cache blocks.
    const configAddresses = [...remappedBlocks.keys()].filter((addr) => {
      const meta = remappedBlocks.get(addr)?.[DM32_BLOCK_SIZE - 1];
      return meta === undefined || !isDm32ChannelLocationTag(meta);
    });
    // Contacts alone: only the address book goes out. The codeplug blocks stay in the cache.
    const addressBookOnly = this.cache.addressBookOnly === true;
    if (addressBookOnly && contactWriteAddresses.length === 0) {
      throw new RadioProtocolError('DM-32UV address book write has no blocks');
    }
    const addresses = [
      ...new Set([
        ...(addressBookOnly ? [] : configAddresses),
        ...contactWriteAddresses,
        ...zoneWriteAddresses,
        ...locationAddresses,
      ]),
    ].sort((a, b) => a - b);

    const contactLast = contactWriteAddresses[contactWriteAddresses.length - 1];
    const zoneFirst = zoneWriteAddresses.length > 0 ? Math.min(...zoneWriteAddresses) : undefined;
    const zoneLast = zoneWriteAddresses.length > 0 ? Math.max(...zoneWriteAddresses) : undefined;
    let uploadBase =
      contactWriteAddresses.length > 0
        ? Math.min(this.liveLayout.addressBase, contactWriteAddresses[0]!)
        : this.liveLayout.addressBase;
    if (zoneFirst != null) uploadBase = Math.min(uploadBase, zoneFirst);
    let uploadLast =
      contactLast != null
        ? Math.max(this.liveLayout.alignedEnd, contactLast)
        : this.liveLayout.alignedEnd;
    if (zoneLast != null) uploadLast = Math.max(uploadLast, zoneLast);
    const uploadMapSize = uploadLast - uploadBase + DM32_BLOCK_SIZE;
    if (uploadMapSize <= 0 || uploadMapSize > DM32_MAX_COMBINED_MAP_BYTES) {
      throw new RadioProtocolError(
        `DM-32UV write map ${uploadMapSize} bytes exceeds the combined map ceiling`,
      );
    }

    const remappedImage = remapDm32MemoryMapByTranslations(
      image,
      seededAddressBase,
      uploadBase,
      uploadMapSize,
      translations,
      addresses,
    );

    for (const addr of contactWriteAddresses) {
      const sourceOffset = addr - seededAddressBase;
      if (sourceOffset >= 0 && sourceOffset + DM32_BLOCK_SIZE <= image.size) {
        remappedBlocks.set(addr, image.get(sourceOffset, DM32_BLOCK_SIZE).slice());
      }
    }
    for (const addr of zoneWriteAddresses) {
      const sourceOffset = addr - seededAddressBase;
      if (sourceOffset >= 0 && sourceOffset + DM32_BLOCK_SIZE <= image.size) {
        remappedBlocks.set(addr, image.get(sourceOffset, DM32_BLOCK_SIZE).slice());
      }
    }

    this.cache.addressBase = uploadBase;
    this.cache.mapSize = uploadMapSize;
    this.cache.discovered = remappedDiscovered;
    this.cache.blocks = remappedBlocks;
    this.cache.contactWriteAddresses = contactWriteAddresses;
    this.cache.zoneWriteAddresses = zoneWriteAddresses;
    this.cache.locationWritePages = locationWritePages;

    const liveCalibrationAddress = selectDm32CalibrationPages(liveDiscovered, {
      start: this.liveLayout.addressBase,
      end: this.liveLayout.alignedEnd,
    }).live?.address;
    const blocks = memoryMapToDm32Blocks(remappedImage, this.cache.addressBase, addresses);
    const writeAddresses = addresses.filter((addr) => {
      const data = blocks.get(addr);
      if (!data) return true;
      return !dm32OutgoingBlockIsCalibration(addr, data, liveCalibrationAddress);
    });
    const byAddr = new Map(this.cache.discovered.map((b) => [b.address, b]));
    const discoveredForProgress: Dm32DiscoveredBlock[] = writeAddresses.map((address) => {
      const known = byAddr.get(address);
      const data = blocks.get(address) ?? this.cache!.blocks.get(address);
      const metadata = data?.[DM32_BLOCK_SIZE - 1] ?? known?.metadata ?? 0xff;
      const type = classifyDm32Metadata(metadata);
      // Prefer live metadata from the image we are about to write (hydration seed may
      // have carried type:'unknown' from older bags).
      if (known && known.metadata === metadata && known.type === type) return known;
      return { address, metadata, type };
    });
    const groups = addressBookOnly
      ? [{ stage: 'Digital contacts', blocks: discoveredForProgress }]
      : groupDm32BlocksForProgress(discoveredForProgress);
    const scale = settle.settleScale ?? 1;
    const interBlockMs = scale <= 0 ? 0 : DM32_CONNECTION.BLOCK_READ_DELAY_MS * scale;
    const stagingChunks: { address: number; data: Uint8Array }[] = [];

    // Seed the progress checklist with every bank before the first write so Channels
    // is visible even while later groups are still pending.
    for (const group of groups) {
      reportProgress(
        opts.onProgress,
        {
          cur: 0,
          max: group.blocks.length || 1,
          msg: `Queued ${group.stage} (${group.blocks.length} block${group.blocks.length === 1 ? '' : 's'})`,
          stage: group.stage,
        },
        opts.signal,
      );
    }

    for (const group of groups) {
      reportProgress(
        opts.onProgress,
        {
          cur: 0,
          max: group.blocks.length || 1,
          msg: `Writing ${group.stage}…`,
          stage: group.stage,
        },
        opts.signal,
      );
      for (let i = 0; i < group.blocks.length; i++) {
        throwIfAborted(opts.signal);
        if (interBlockMs > 0) {
          await new Promise((r) => setTimeout(r, interBlockMs));
        }
        const addr = group.blocks[i]!.address;
        const data = blocks.get(addr)!;
        reportProgress(
          opts.onProgress,
          {
            cur: i + 1,
            max: group.blocks.length,
            msg: `Writing ${group.stage}: block ${i + 1} of ${group.blocks.length} (0x${addr.toString(16)})`,
            stage: group.stage,
          },
          opts.signal,
        );
        assertDm32OutgoingBlockIsNotCalibration(addr, data, liveCalibrationAddress);
        await dm32WriteMemory(this.pipe, addr, data, settle);
        if (!locationAddresses.includes(addr)) this.cache.blocks.set(addr, data);
        stagingChunks.push({ address: addr, data: data.slice() });
      }
    }
    this.lastUploadStaging = captureWriteVerifyStaging(stagingChunks);
  }

  /**
   * Replay selected restorable 4KB archive blocks. Does not remap, assemble,
   * merge channels, seed Write hydration, or write calibration.
   */
  async restoreFromBackup(
    archive: { manifest: RadioBackupManifestV1; image: MemoryMap },
    opts: { regionIds: readonly string[]; onProgress?: ProgressFn; signal?: AbortSignal },
  ): Promise<void> {
    if (!this.pipe || !this.programming) {
      throw new RadioProtocolError('DM-32UV restore: not connected / not in PROGRAM mode');
    }
    assertDm32RestoreAddressMap(archive.manifest, this.getLiveRestoreAddressMap());
    const liveCalibrationAddress = dm32ArchiveLiveCalibrationAddress(archive);
    const blocks = listDm32RestoreBlocks(archive, opts.regionIds);
    assertDm32RestoreUniqueOccupiedTags(blocks);
    const settle = { ...this.settle, signal: opts.signal ?? this.settle.signal };
    const scale = settle.settleScale ?? 1;
    const interBlockMs = scale <= 0 ? 0 : DM32_CONNECTION.BLOCK_READ_DELAY_MS * scale;

    reportProgress(
      opts.onProgress,
      {
        cur: 0,
        max: Math.max(blocks.length, 1),
        msg: 'Restoring backup blocks…',
        stage: 'Restore',
      },
      opts.signal,
    );

    for (let i = 0; i < blocks.length; i++) {
      throwIfAborted(opts.signal);
      if (interBlockMs > 0) {
        await new Promise((r) => setTimeout(r, interBlockMs));
      }
      const block = blocks[i]!;
      assertDm32OutgoingBlockIsNotCalibration(block.address, block.data, liveCalibrationAddress);
      await dm32WriteMemory(this.pipe, block.address, block.data, settle);
      reportProgress(
        opts.onProgress,
        {
          cur: i + 1,
          max: blocks.length,
          msg: `Restoring block ${i + 1} of ${blocks.length} (0x${block.address.toString(16)})`,
          stage: 'Restore',
        },
        opts.signal,
      );
    }
  }

  takeUploadStagingSnapshot(): WriteVerifyStagingSnapshot | undefined {
    const snap = this.lastUploadStaging;
    this.lastUploadStaging = undefined;
    return snap;
  }

  decodeChannels(image: MemoryMap): RadioChannelDto[] {
    if (!this.cache) return [];
    return decodeChannelsFromDm32Image(image, this.cache);
  }

  encodeChannels(image: MemoryMap, channels: readonly RadioChannelDto[]): MemoryMap {
    if (!this.cache) return image;
    return encodeChannelsIntoDm32Image(image, this.cache, channels);
  }

  readFirmware(_image: MemoryMap): string | undefined {
    void _image;
    return this.cache?.firmware;
  }
}

export function createDm32uvProtocol(): CloneImageRadio {
  return new Dm32uvProtocol();
}
