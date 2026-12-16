/**
 * UV-5R Mini CloneImageRadio — the uv17pro-family protocol plus the MM9PDY zone table.
 */

import { UV5RMINI_RADIO_REPORT_ADDRESS } from '@core/radios/baofeng/uv-5r-mini/radioReport.ts';

import type { RadioBackupManifestV1 } from '../../backup/types.ts';
import { RadioProtocolError } from '../../kit/errors.ts';
import { reportProgress, throwIfAborted } from '../../kit/progress.ts';
import type {
  BytePipe,
  CloneImageRadio,
  IdentResult,
  MemoryMap,
  ProgressFn,
  RadioLink,
} from '../../types.ts';
import { uv17ProBackupMemSpans } from '../uv17pro-family/backupRestoreRoles.ts';
import { UV5R_MINI_LAYOUT } from '../uv17pro-family/layout.ts';
import {
  Uv17ProProtocol,
  type Uv17ProConnectOptions,
  type Uv17ProExtraUploadFrames,
} from '../uv17pro-family/protocol.ts';
import {
  classifyUv5rMiniFirmware,
  UV5R_MINI_OPEN_LOCK_ADDR,
  uv5rMiniHasZoneTableHeader,
  type Uv5rMiniFirmwareDetection,
} from './firmwareDetect.ts';
import { MMZ1_HEADER_ADDR } from './modData/layout.ts';
import {
  encodeUv5rMiniZoneWrite,
  decodeUv5rMiniZoneRead,
  type Uv5rMiniZoneRead,
  MMZ1_BASE,
  MMZ1_FRAME_BYTES,
  MMZ1_SECTOR_BYTES,
  type Uv5rMiniZoneTableInput,
} from './modData/index.ts';
import { uv5rMiniKeepsWirelessCpsOn, withUv5rMiniWirelessCpsOn } from './wirelessCps.ts';
import { regroupUv5rMiniZoneFrames } from './zoneFrameRegroup.ts';
import {
  UV5R_MINI_ZONES_REGION_ID,
  uv5rMiniZoneRestoreFrames,
  uv5rMiniZoneTableFrameAddresses,
  uv5rMiniFirmwareProfile,
  uv5rMiniProfileCarriesZoneTable,
  type Uv5rMiniBackupRestoreProfile,
} from './zoneBackup.ts';
import type { Uv5rMiniWriteProfile } from './writeInterlock.ts';

export type Uv5rMiniConnectOptions = Uv17ProConnectOptions;

/** Progress stage and plan label for the MM9PDY zone table frames. */
export const UV5R_MINI_ZONE_TABLE_STAGE = 'Zone table';

/**
 * The finished Write's notice when Open-UV5R-Mini refuses the zone table: firmware before 1.0.24 has no zones and
 * NAKs a `W` at 0xC000. Everything before it (the clone) was acknowledged.
 */
export const UV5R_MINI_OPEN_NO_ZONES_NOTICE =
  "Your channels and settings were written. This radio's Open-UV5R-Mini firmware is older than 1.0.24 and has no zones, so the zones were not written. Update Open to 1.0.24 or newer, then write again to add them.";

/** Radio address of the settings frame (holds Wireless Cps). */
const SETTINGS_RADIO_ADDR = 0x9000;

/** Backup region id of the clone span at 0x9000 (the settings). */
const SETTINGS_REGION_ID = uv17ProBackupMemSpans(UV5R_MINI_LAYOUT).find(
  (s) => s.radioAddr === SETTINGS_RADIO_ADDR,
)!.id;

export class Uv5rMiniProtocol extends Uv17ProProtocol {
  private zoneIntent: Uv5rMiniZoneTableInput | null = null;
  override async connect(pipe: BytePipe, opts?: Uv5rMiniConnectOptions): Promise<IdentResult> {
    this.zoneFramesRead.clear();
    this.lockBlockRead = undefined;
    return super.connect(pipe, opts);
  }

  override async disconnect(): Promise<void> {
    this.zoneFramesRead.clear();
    this.lockBlockRead = undefined;
    return super.disconnect();
  }

  /** Reads as the family does, keeping any zone-sector frame (the header for {@link zoneTableReadAbsent}). */
  override async readBlocks(
    addresses: readonly number[],
    opts: { signal?: AbortSignal } = {},
  ): Promise<Map<number, Uint8Array>> {
    const blocks = await super.readBlocks(addresses, opts);
    for (const [addr, bytes] of blocks) {
      if (addr >= MMZ1_BASE && addr < MMZ1_BASE + MMZ1_SECTOR_BYTES) {
        this.zoneFramesRead.set(addr, bytes.slice());
      }
      const lockOffset = UV5R_MINI_OPEN_LOCK_ADDR - addr;
      if (lockOffset >= 0 && lockOffset + 4 <= bytes.length) {
        this.lockBlockRead = bytes.slice(lockOffset, lockOffset + 4);
      }
    }
    return blocks;
  }

  /**
   * True when this session read the table header at 0xC000 and it is not a valid MMZ1 header (blank, or any other
   * bytes such as stock's leftovers). Open and MM9PDY read only the header to decide whether a table exists, so the
   * radio has no zones whatever the rest of the sector holds.
   */
  zoneTableReadAbsent(): boolean {
    const header = this.zoneFramesRead.get(MMZ1_HEADER_ADDR);
    return header !== undefined && !uv5rMiniHasZoneTableHeader(header);
  }

  /**
   * The clone read. On an Open Write whose build has no zones it also reads the table header (one `R` at 0xC000,
   * which every firmware answers: 1.0.23 and stock with `FF`), so a radio with no table is sent none: see
   * {@link extraUploadFrames}.
   */
  override async download(
    opts: { onProgress?: ProgressFn; signal?: AbortSignal; progressStage?: string } = {},
  ): Promise<MemoryMap> {
    const image = await super.download(opts);
    if (this.writesEmptyOpenTable() && !this.zoneFramesRead.has(MMZ1_HEADER_ADDR)) {
      await this.readBlocks([MMZ1_HEADER_ADDR], { signal: opts.signal });
    }
    return image;
  }

  private writesEmptyOpenTable(): boolean {
    return this.writeFirmware === 'open' && this.zoneIntent?.zones.length === 0;
  }

  /** The firmware family of the next Write, set by {@link seedWrite}. */
  private writeFirmware: Uv5rMiniWriteProfile = 'stock';
  /** The build's target for Backup and Restore: `mm9pdy` and `open` carry the zone table. Write ignores it. */
  private backupRestoreProfile: Uv5rMiniBackupRestoreProfile = 'stock';
  /** The region ids of the Restore in progress, for {@link adjustWriteImage}. */
  private restoreRegionIds: readonly string[] = [];
  /** Zone-sector frames read in this session (address → 64 bytes as read), for the Open no-zones skip. */
  private zoneFramesRead = new Map<number, Uint8Array>();
  /** The 4 bytes at 0x9040 if a read in this session covered them (none does today), for detection. */
  private lockBlockRead: Uint8Array | undefined;

  constructor() {
    super(UV5R_MINI_LAYOUT);
  }

  /**
   * Seed the next Write. With a `profileId` (the build's Web Serial profile) the write profile follows the target:
   * Open-UV5R-Mini → `open`, MM9PDY → `mm9pdy`, anything else → `stock`. Without one, `mm9pdy` while a zone intent
   * is set, else `stock`. `intent` is the zone table to write after the clone, or `null` for none.
   */
  seedWrite(opts: { profileId?: string; intent: Uv5rMiniZoneTableInput | null }): void {
    this.zoneIntent = opts.intent;
    this.writeFirmware =
      opts.profileId !== undefined
        ? uv5rMiniFirmwareProfile(opts.profileId)
        : opts.intent
          ? 'mm9pdy'
          : 'stock';
    this.setWriteProfile(this.writeFirmware);
  }

  /** The zone table for the next Write, or `null`: {@link seedWrite} without a profile id. */
  setZoneIntent(intent: Uv5rMiniZoneTableInput | null): void {
    this.seedWrite({ intent });
  }

  getZoneIntent(): Uv5rMiniZoneTableInput | null {
    return this.zoneIntent;
  }

  /** Set by the Backup / Restore service from the build's profile, before any read or write. */
  setBackupRestoreProfile(profile: Uv5rMiniBackupRestoreProfile): void {
    this.backupRestoreProfile = profile;
  }

  getBackupRestoreProfile(): Uv5rMiniBackupRestoreProfile {
    return this.backupRestoreProfile;
  }

  /**
   * Read both detection frames in the open session straight after download(), before the radio times out. Open's
   * TX lock block at 0x9040 counts only if this session already read it: detection never reads it.
   */
  async detectFirmware(
    opts: { signal?: AbortSignal; link?: RadioLink } = {},
  ): Promise<Uv5rMiniFirmwareDetection> {
    const blocks = await this.readBlocks([MMZ1_HEADER_ADDR, UV5RMINI_RADIO_REPORT_ADDRESS], opts);
    return classifyUv5rMiniFirmware({
      header: blocks.get(MMZ1_HEADER_ADDR)!.slice(0, 64),
      report: blocks.get(UV5RMINI_RADIO_REPORT_ADDRESS)!.slice(0, 64),
      link: opts.link,
      ...(this.lockBlockRead ? { lockBlock: this.lockBlockRead } : {}),
    });
  }

  /**
   * MM9PDY or Open-UV5R-Mini Backup: read the table sector 0xC000-0xCFFF (64 frames). Refused on the stock profile,
   * which never reads the range.
   */
  async downloadZoneTable(
    opts: { onProgress?: ProgressFn; signal?: AbortSignal } = {},
  ): Promise<Uint8Array> {
    if (!uv5rMiniProfileCarriesZoneTable(this.backupRestoreProfile)) {
      throw new RadioProtocolError(
        'UV-5R Mini: the zone table is read on the MM9PDY and Open-UV5R-Mini targets only',
      );
    }
    return this.readZoneTable(opts);
  }

  /** Read-only: callers must first identify MM9PDY firmware. A stock sector decodes as no zones. */
  async readZoneTable(
    opts: { onProgress?: ProgressFn; signal?: AbortSignal } = {},
  ): Promise<Uint8Array> {
    const addrs = uv5rMiniZoneTableFrameAddresses();
    const sector = new Uint8Array(MMZ1_SECTOR_BYTES);
    let done = 0;
    for (const addr of addrs) {
      throwIfAborted(opts.signal);
      const block = (await this.readBlocks([addr], { signal: opts.signal })).get(addr)!;
      sector.set(block.subarray(0, MMZ1_FRAME_BYTES), addr - MMZ1_BASE);
      done += 1;
      reportProgress(
        opts.onProgress,
        {
          cur: done,
          max: addrs.length,
          msg: `Reading 0x${addr.toString(16)}`,
          stage: UV5R_MINI_ZONE_TABLE_STAGE,
        },
        opts.signal,
      );
    }
    return sector;
  }

  async readZones(
    opts: { onProgress?: ProgressFn; signal?: AbortSignal } = {},
  ): Promise<Uv5rMiniZoneRead> {
    return decodeUv5rMiniZoneRead(await this.readZoneTable(opts));
  }

  /** Restore runs under the Backup / Restore profile, never a Write's zone intent. */
  override async restoreFromBackup(
    archive: { manifest: RadioBackupManifestV1; image: MemoryMap },
    opts: { regionIds: readonly string[]; onProgress?: ProgressFn; signal?: AbortSignal },
  ): Promise<void> {
    this.setWriteProfile(this.backupRestoreProfile);
    this.restoreRegionIds = opts.regionIds;
    try {
      await super.restoreFromBackup(archive, opts);
    } finally {
      this.restoreRegionIds = [];
    }
  }

  /**
   * Over the stock Bluetooth link a Write, or a Restore that includes the settings region, sends Wireless Cps as 1
   * (a copy; the caller's image is untouched), so it can never turn Bluetooth programming off. The cable and any
   * other link send the byte as read or backed up.
   */
  protected override adjustWriteImage(
    image: MemoryMap,
    pipe: BytePipe,
    operation: 'write' | 'restore',
  ): MemoryMap {
    if (!uv5rMiniKeepsWirelessCpsOn(pipe.link)) return image;
    if (operation === 'restore' && !this.restoreRegionIds.includes(SETTINGS_REGION_ID)) {
      return image;
    }
    return withUv5rMiniWirelessCpsOn(image);
  }

  /**
   * The zone table region: header first, then the frames that are not all `FF`. MM9PDY and Open profiles; a stock
   * Restore that names the region is refused before any frame. At the Restore's frame size, regrouped over the
   * backup's sector (header frame first).
   */
  protected override restoreExtraFrames(
    archive: { manifest: RadioBackupManifestV1; image: MemoryMap },
    regionIds: readonly string[],
    frameBytes: number,
  ): (Uv17ProExtraUploadFrames & { regionIds: readonly string[] }) | null {
    if (!regionIds.includes(UV5R_MINI_ZONES_REGION_ID)) return null;
    if (!uv5rMiniProfileCarriesZoneTable(this.backupRestoreProfile)) {
      throw new RadioProtocolError(
        'UV-5R Mini restore refused: the zone table restores on the MM9PDY and Open-UV5R-Mini targets only. Nothing was written.',
      );
    }
    const frames = uv5rMiniZoneRestoreFrames(archive.manifest, archive.image);
    const sector = archive.image.get(MMZ1_BASE, MMZ1_SECTOR_BYTES);
    return {
      stage: UV5R_MINI_ZONE_TABLE_STAGE,
      frames: regroupUv5rMiniZoneFrames(frames, sector, frameBytes),
      regionIds: [UV5R_MINI_ZONES_REGION_ID],
    };
  }

  /**
   * The zone table after the clone, at the upload's frame size (regrouped over the encoded sector), so always the
   * last `W` frames of the session, header first (a `W` at 0xC000 empties the sector on Open). On `open`:
   * - the MMZO member-order block is left out (Open does not read it);
   * - a build with no zones sends no table when the header this session read is not a valid MMZ1 header (no table
   *   on the radio; Open before 1.0.24 answers `FF`), so a radio without zones is never sent a frame it refuses. A
   *   valid header still gets the empty table, which clears the old zones;
   * - a NAK to the header frame ends the table there. If the radio then takes the last clone frame again (Open
   *   before 1.0.24 has no zones) the Write finishes with {@link UV5R_MINI_OPEN_NO_ZONES_NOTICE}; if it refuses it
   *   (a failed flash save latched on 1.0.24+), the Write fails as partial. See `firstFrameRefusal`.
   */
  protected override extraUploadFrames(frameBytes: number): Uv17ProExtraUploadFrames | null {
    if (!this.zoneIntent) return null;
    const open = this.writeFirmware === 'open';
    if (open && this.zoneIntent.zones.length === 0 && this.zoneTableReadAbsent()) return null;
    const { frames, sector } = encodeUv5rMiniZoneWrite(this.zoneIntent, { memberOrder: !open });
    return {
      stage: UV5R_MINI_ZONE_TABLE_STAGE,
      frames: regroupUv5rMiniZoneFrames(frames, sector, frameBytes),
      ...(open ? { firstFrameRefusal: { notice: UV5R_MINI_OPEN_NO_ZONES_NOTICE } } : {}),
    };
  }
}

export function createUv5rMiniProtocol(): CloneImageRadio {
  return new Uv5rMiniProtocol();
}
