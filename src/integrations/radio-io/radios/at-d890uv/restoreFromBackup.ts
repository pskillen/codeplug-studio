/**
 * AT-D890UV restoreFromBackup — overlay archive restorable regions onto a
 * fresh live erase-unit read. Does not assemble, encode-from-build, or use
 * Write-codeplug cache overlay (`applyAtD890WriteImageToCache` / listWriteChunks).
 */

import { AT_D890UV_LIMITS } from '@core/radios/anytone/at-d890uv/limits.ts';
import type { BytePipe, MemoryMap, ProgressFn } from '../../types.ts';
import type { RadioBackupManifestV1, RadioBackupRegionV1 } from '../../backup/types.ts';
import { RadioProtocolError } from '../../kit/errors.ts';
import { reportProgress, throwIfAborted } from '../../kit/progress.ts';
import { atD890ReadMemory, atD890WriteMemory } from './connection.ts';
import { gateAtD890Write } from './programSession.ts';
import { atD890ContactListTables, atD890ContactRecordStart } from './contactListMerge.ts';
import {
  AT_D890_BLOCK_SIZE,
  AT_D890_LIMITS,
  AT_D890_SAFE_SKIP_WRITE_ADDR,
  D890_MAP,
} from './constants.ts';
import {
  isAtD890ChannelDataAddress,
  isAtD890ChannelDataRealAddress,
} from './channelDataGeometry.ts';
import {
  eraseUnitBaseFor,
  isAtD890EraseUnitBookkeepingAddress,
  listTouchedEraseUnits,
  readSpanForEraseUnit,
} from './eraseUnits.ts';
import { assertAtD890LocalInfoPlausible } from './identityCheck.ts';
import {
  assertPreservedBytesMatchFreshRead,
  eraseAnchorsFromModelled,
  listEraseOnlyChunks,
  listSparseStagingChunks,
  modelledAddressSetFromChunks,
  overlayModelledChunksOntoUnit,
  type AtD890StagingChunk,
} from './sparseEraseRmw.ts';
import { assertAtD890TransmitAddress } from './writableExtents.ts';
import { isAtD890RestoreNeverWriteAddress } from './backupRestoreRoles.ts';

export type AtD890RestoreArchive = {
  manifest: RadioBackupManifestV1;
  image: MemoryMap;
};

function canReadArchive(image: MemoryMap, address: number, length: number): boolean {
  return address >= 0 && length > 0 && address + length <= image.size;
}

const CONTACT_POSITIONS = {
  start: D890_MAP.TalkgroupPosition,
  length: AT_D890UV_LIMITS.TALK_GROUPS_MAX * 4,
};
const CONTACT_SET = { start: D890_MAP.TalkgroupSet, length: AT_D890_LIMITS.TALKGROUP_SET_BYTES };
const CONTACT_TABLES = [
  CONTACT_POSITIONS,
  { start: D890_MAP.TalkgroupOrder, length: D890_MAP.TalkgroupOrderLength },
];
const CONTACT_LIST = [
  ...CONTACT_TABLES,
  CONTACT_SET,
  { start: D890_MAP.TalkgroupData, length: D890_MAP.TalkgroupOrder - D890_MAP.TalkgroupData },
];

/**
 * True when Restore touches the Contacts list (bitmap, records or tables). It then rebuilds the order
 * and position tables from the restored list: an older backup holds neither, or the first 512 order
 * entries, and either would leave the radio with tables of another list. The backup's position table
 * gives the order to list it in.
 */
export function restoresAtD890ContactList(regions: readonly RadioBackupRegionV1[]): boolean {
  return regions.some(
    (region) =>
      region.restoreRole === 'restorable' && CONTACT_LIST.some((r) => overlaps(region, r)),
  );
}

const overlaps = (
  region: RadioBackupRegionV1,
  { start, length }: { start: number; length: number },
) => region.address < start + length && region.address + region.byteLength > start;

/** The backup's position table, blank past what it holds. Null when it holds none. */
export function archivedAtD890Positions(archive: AtD890RestoreArchive): Uint8Array | null {
  const { start, length } = CONTACT_POSITIONS;
  const parts = archive.manifest.regions.filter(
    (r) =>
      r.restoreRole === 'restorable' &&
      overlaps(r, CONTACT_POSITIONS) &&
      canReadArchive(archive.image, r.address, r.byteLength),
  );
  if (parts.length === 0) return null;
  const table = new Uint8Array(length).fill(0xff);
  for (const { address, byteLength } of parts) {
    const from = Math.max(address, start);
    const to = Math.min(address + byteLength, start + length);
    table.set(archive.image.get(from, to - from), from - start);
  }
  return table;
}

/**
 * True for a byte of a contact record that `region` holds only in part. A backup reads whole 16-byte
 * blocks, so it can hold the start or end of a record next to those it saved. Restore leaves those
 * bytes as they are on the radio, where that record may be in use.
 */
export function isPartOfUnsavedAtD890Contact(
  region: RadioBackupRegionV1,
  address: number,
): boolean {
  const start = atD890ContactRecordStart(address);
  if (start === null) return false;
  return (
    start < region.address ||
    start + AT_D890_LIMITS.TALKGROUP_RECORD_SIZE > region.address + region.byteLength
  );
}

/** True when Restore writes this block's archive bytes (the read-back check compares the same blocks). */
export function shouldOverlayArchiveAddress(address: number): boolean {
  if (address === AT_D890_SAFE_SKIP_WRITE_ADDR) return false;
  if (isAtD890EraseUnitBookkeepingAddress(address)) return false;
  if (isAtD890ChannelDataAddress(address) && !isAtD890ChannelDataRealAddress(address)) {
    return false;
  }
  // Rebuilt from the restored list, never copied.
  if (CONTACT_TABLES.some((r) => address >= r.start && address < r.start + r.length)) return false;
  return !isAtD890RestoreNeverWriteAddress(address);
}

function chunksFromArchiveRegion(
  image: MemoryMap,
  region: RadioBackupRegionV1,
): AtD890StagingChunk[] {
  if (region.restoreRole !== 'restorable') return [];
  if (!canReadArchive(image, region.address, region.byteLength)) {
    throw new RadioProtocolError(
      `D890 restore region ${region.id} [${region.address.toString(16)}, +${region.byteLength.toString(16)}) is outside the archive image`,
    );
  }
  const chunks: AtD890StagingChunk[] = [];
  const start = Math.floor(region.address / AT_D890_BLOCK_SIZE) * AT_D890_BLOCK_SIZE;
  const end = region.address + region.byteLength;
  for (let addr = start; addr < end; addr += AT_D890_BLOCK_SIZE) {
    if (!shouldOverlayArchiveAddress(addr)) continue;
    if (!canReadArchive(image, addr, AT_D890_BLOCK_SIZE)) continue;
    chunks.push({ address: addr, data: image.get(addr, AT_D890_BLOCK_SIZE) });
  }
  return chunks;
}

export function listAtD890RestoreModelledChunks(
  archive: AtD890RestoreArchive,
  regionIds: readonly string[],
): AtD890StagingChunk[] {
  const selected = new Set(regionIds);
  const chunks: AtD890StagingChunk[] = [];
  for (const region of archive.manifest.regions) {
    if (!selected.has(region.id)) continue;
    chunks.push(...chunksFromArchiveRegion(archive.image, region));
  }
  chunks.sort((a, b) => a.address - b.address);
  return chunks;
}

/**
 * Replay restorable archive bytes with the same erase-unit RMW as Write,
 * onto this session's live units — never a blank map, never LocalInfo/cals.
 */
export async function restoreAtD890FromBackup(
  pipe: BytePipe,
  archive: AtD890RestoreArchive,
  opts: {
    regionIds: readonly string[];
    onProgress?: ProgressFn;
    signal?: AbortSignal;
    readBlockSize?: number;
  },
): Promise<void> {
  const modelledChunks = listAtD890RestoreModelledChunks(archive, opts.regionIds);
  const selected = archive.manifest.regions.filter((r) => opts.regionIds.includes(r.id));
  const rebuildTables = restoresAtD890ContactList(selected);
  if (modelledChunks.length === 0 && !rebuildTables) {
    throw new RadioProtocolError('D890 restore has no restorable archive chunks to write');
  }

  const touchedUnits = listTouchedEraseUnits([
    ...modelledChunks.map((c) => c.address),
    ...(rebuildTables ? [D890_MAP.TalkgroupPosition, D890_MAP.TalkgroupOrder] : []),
  ]);
  const touchedUnitSet = new Set(touchedUnits);
  const readBlockSize = opts.readBlockSize ?? AT_D890_BLOCK_SIZE;

  const liveLocal = await atD890ReadMemory(
    pipe,
    D890_MAP.LocalInfo,
    D890_MAP.LocalInfoLength,
    opts.signal,
    readBlockSize,
  );
  assertAtD890LocalInfoPlausible(liveLocal);
  // The reads above tied the pipe to this radio. Units an interrupted Write left pending must be
  // rewritten by this restore, which is then a valid repair (#1406).
  const mustRewrite = gateAtD890Write(pipe, touchedUnits);

  const freshUnits = new Map<number, Uint8Array>();
  for (let u = 0; u < touchedUnits.length; u++) {
    throwIfAborted(opts.signal);
    const unitBase = touchedUnits[u]!;
    const { start, length } = readSpanForEraseUnit(unitBase);
    reportProgress(
      opts.onProgress,
      {
        cur: u,
        max: touchedUnits.length,
        msg: `Reading erase unit 0x${unitBase.toString(16)}…`,
        stage: 'Preserving live flash',
      },
      opts.signal,
    );
    const data = await atD890ReadMemory(pipe, start, length, opts.signal, readBlockSize);
    freshUnits.set(unitBase, data);
  }

  const mergedUnits = new Map<number, Uint8Array>();
  for (const [base, data] of freshUnits) {
    mergedUnits.set(base, data.slice());
  }
  const overlay = (chunks: readonly AtD890StagingChunk[]) => {
    for (const unitBase of touchedUnits) {
      const unitChunks = chunks.filter((c) => eraseUnitBaseFor(c.address) === unitBase);
      overlayModelledChunksOntoUnit(unitBase, mergedUnits.get(unitBase)!, unitChunks);
    }
  };
  for (const { address, data } of modelledChunks) {
    const region = selected.find((r) => address >= r.address && address < r.address + r.byteLength);
    const unitBase = eraseUnitBaseFor(address);
    for (let i = 0; region && i < data.length; i++) {
      if (!isPartOfUnsavedAtD890Contact(region, address + i)) continue;
      data[i] = freshUnits.get(unitBase)![address + i - unitBase]!;
    }
  }
  overlay(modelledChunks);

  if (rebuildTables) {
    // Still before the first `W`: a record outside the restored units is read from the radio.
    const read = async (address: number, length: number) => {
      const unitBase = eraseUnitBaseFor(address);
      const unit = mergedUnits.get(unitBase);
      return unit
        ? unit.slice(address - unitBase, address - unitBase + length)
        : atD890ReadMemory(pipe, address, length, opts.signal, readBlockSize);
    };
    // With neither the backup's list nor its position table chosen, the radio keeps its own order.
    const fromBackup = selected.some(
      (r) => overlaps(r, CONTACT_POSITIONS) || overlaps(r, CONTACT_SET),
    );
    const tables = await atD890ContactListTables(
      read,
      fromBackup
        ? archivedAtD890Positions(archive)
        : await read(CONTACT_POSITIONS.start, CONTACT_POSITIONS.length),
    );
    const tableChunks = tables.flatMap(({ address, bytes }) =>
      Array.from({ length: bytes.length / AT_D890_BLOCK_SIZE }, (_, i) => ({
        address: address + i * AT_D890_BLOCK_SIZE,
        data: bytes.slice(i * AT_D890_BLOCK_SIZE, (i + 1) * AT_D890_BLOCK_SIZE),
      })),
    );
    overlay(tableChunks);
    modelledChunks.push(...tableChunks);
  }
  const modelledAddresses = modelledAddressSetFromChunks(modelledChunks);

  const stagingChunks = listSparseStagingChunks(mergedUnits, modelledAddresses);
  assertPreservedBytesMatchFreshRead(stagingChunks, freshUnits, modelledAddresses);

  // Never LocalInfo, skip-addr, or flash bookkeeping. Live alarm in a touched
  // unit is retransmitted from the fresh read (not the archive) so erase RMW
  // does not blank it.
  const inLocalInfo = (a: number) =>
    a >= D890_MAP.LocalInfo && a < D890_MAP.LocalInfo + D890_MAP.LocalInfoLength;
  const sendable = stagingChunks.filter((c) => {
    if (c.address === AT_D890_SAFE_SKIP_WRITE_ADDR) return false;
    if (isAtD890EraseUnitBookkeepingAddress(c.address)) return false;
    return !inLocalInfo(c.address);
  });
  // Blocks that are all 0xFF are not sent, so an empty list sends nothing into the units of its
  // bitmap and tables. They still have to be erased, or the radio keeps the list it had.
  const listUnits = rebuildTables
    ? [D890_MAP.TalkgroupSet, D890_MAP.TalkgroupPosition, D890_MAP.TalkgroupOrder].map(
        eraseUnitBaseFor,
      )
    : [];
  // A pending unit with nothing to send into it still has to be erased (see Write).
  const transmittedChunks = [
    ...sendable,
    ...listEraseOnlyChunks(
      [...new Set([...mustRewrite, ...listUnits])].filter((u) => touchedUnitSet.has(u)),
      sendable,
      eraseAnchorsFromModelled(
        modelledChunks,
        (a) => a === AT_D890_SAFE_SKIP_WRITE_ADDR || inLocalInfo(a),
      ),
    ),
  ].sort((a, b) => a.address - b.address);

  const transmitGuard = (address: number) => {
    if (address >= D890_MAP.LocalInfo && address < D890_MAP.LocalInfo + D890_MAP.LocalInfoLength) {
      throw new RadioProtocolError(
        `D890 restore refused LocalInfo write at 0x${address.toString(16)}`,
      );
    }
    if (address === AT_D890_SAFE_SKIP_WRITE_ADDR) {
      throw new RadioProtocolError(
        `D890 restore refused at forbidden address 0x${address.toString(16)} (family safe-skip)`,
      );
    }
    assertAtD890TransmitAddress(address, touchedUnitSet);
  };

  reportProgress(
    opts.onProgress,
    {
      cur: 0,
      max: transmittedChunks.length || 1,
      msg: 'Restoring backup regions…',
      stage: 'Restore',
    },
    opts.signal,
  );

  for (let i = 0; i < transmittedChunks.length; i++) {
    throwIfAborted(opts.signal);
    const { address, data } = transmittedChunks[i]!;
    reportProgress(
      opts.onProgress,
      {
        cur: i + 1,
        max: transmittedChunks.length,
        msg: `Restoring 0x${address.toString(16)}`,
        stage: 'Restore',
      },
      opts.signal,
    );
    await atD890WriteMemory(pipe, address, data, opts.signal, { transmitGuard });
  }
}
