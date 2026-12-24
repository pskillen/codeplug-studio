/**
 * UV-5R Mini CloneImageRadio — the uv17pro-family protocol plus the MM9PDY zone table.
 */

import { UV5RMINI_RADIO_REPORT_ADDRESS } from '@core/radios/baofeng/uv-5r-mini/radioReport.ts';

import type { RadioBackupManifestV1 } from '../../backup/types.ts';
import {
  adviseRadioError,
  RadioInterlockError,
  RadioProtocolError,
  type RadioIoError,
} from '../../kit/errors.ts';
import { reportProgress, throwIfAborted } from '../../kit/progress.ts';
import type { BytePipe, CloneImageRadio, MemoryMap, ProgressFn } from '../../types.ts';
import { uv17ProBackupMemSpans } from '../uv17pro-family/backupRestoreRoles.ts';
import { UV5R_MINI_LAYOUT } from '../uv17pro-family/layout.ts';
import {
  Uv17ProProtocol,
  type Uv17ProConnectOptions,
  type Uv17ProExtraUploadFrames,
} from '../uv17pro-family/protocol.ts';
import {
  UV5R_MINI_BLE_UNKNOWN_REPORT_MESSAGE,
  UV5R_MINI_BLE_WRITE_REFUSED_MESSAGE,
  UV5R_MINI_BLE_ZONE_TABLE_KEY,
  UV5R_MINI_BLE_ZONE_TABLE_MESSAGE,
} from './bluetoothWrite.ts';
import {
  classifyUv5rMiniFirmware,
  hasUv5rMiniZoneTableMagic,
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
  type Uv5rMiniBackupRestoreProfile,
} from './zoneBackup.ts';

export type Uv5rMiniConnectOptions = Uv17ProConnectOptions;

/** Progress stage and plan label for the MM9PDY zone table frames. */
export const UV5R_MINI_ZONE_TABLE_STAGE = 'Zone table';

/** Radio address of the settings frame (holds Wireless Cps). */
const SETTINGS_RADIO_ADDR = 0x9000;

/** Backup region id of the clone span at 0x9000 (the settings). */
const SETTINGS_REGION_ID = uv17ProBackupMemSpans(UV5R_MINI_LAYOUT).find(
  (s) => s.radioAddr === SETTINGS_RADIO_ADDR,
)!.id;

export class Uv5rMiniProtocol extends Uv17ProProtocol {
  private zoneIntent: Uv5rMiniZoneTableInput | null = null;
  /** The build's target for Backup and Restore: `mm9pdy` carries the zone table. Write ignores it. */
  private backupRestoreProfile: Uv5rMiniBackupRestoreProfile = 'stock';
  /** The region ids of the Restore in progress, for {@link adjustWriteImage}. */
  private restoreRegionIds: readonly string[] = [];

  constructor() {
    super(UV5R_MINI_LAYOUT);
  }

  /**
   * The MM9PDY zone table for the next Write, or `null` for a stock Write. Also sets the write profile:
   * `mm9pdy` (the interlock adds 0xC000-0xCFFF) only while an intent is set.
   */
  setZoneIntent(intent: Uv5rMiniZoneTableInput | null): void {
    this.zoneIntent = intent;
    this.setWriteProfile(intent ? 'mm9pdy' : 'stock');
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
   * Over Bluetooth, refuse unless the radio reads as stock. Run in the open session straight after the read
   * handshake, before any `W`. Over Bluetooth the radio does not serve the MM9PDY report, so MM9PDY is known by its
   * zone table only (any version). `confirmedStockFirmware` is the operator's word that a radio holding a table
   * runs stock now; it lifts that refusal and no other.
   */
  async assertBluetoothWriteFirmware(
    opts: { signal?: AbortSignal; confirmedStockFirmware?: boolean } = {},
  ): Promise<void> {
    if (this.linkKind() !== 'ble') return;
    const { header, detection } = await this.readFirmwareFrames(opts);
    if (detection.kind === 'unsupported') {
      throw bluetoothWriteRefusal(new RadioProtocolError(UV5R_MINI_BLE_UNKNOWN_REPORT_MESSAGE));
    }
    if (detection.kind === 'mm9pdy' && detection.evidence === 'report')
      throw bluetoothWriteRefused();
    if (hasUv5rMiniZoneTableMagic(header) && !opts.confirmedStockFirmware) {
      throw bluetoothWriteRefusal(
        new RadioInterlockError(UV5R_MINI_BLE_ZONE_TABLE_MESSAGE, UV5R_MINI_BLE_ZONE_TABLE_KEY),
      );
    }
  }

  /** Backstop for a caller that skipped the app's gates: the MM9PDY profile sends nothing over Bluetooth. */
  private assertProfileWritesOverLink(): void {
    if (this.linkKind() === 'ble' && this.getWriteProfile() === 'mm9pdy') {
      throw bluetoothWriteRefused();
    }
  }

  override async upload(
    image: MemoryMap,
    opts: { onProgress?: ProgressFn; signal?: AbortSignal },
  ): Promise<void> {
    this.assertProfileWritesOverLink();
    await super.upload(image, opts);
  }

  /** Read both detection frames in the open session straight after download(), before the radio times out. */
  async detectFirmware(opts: { signal?: AbortSignal } = {}): Promise<Uv5rMiniFirmwareDetection> {
    return (await this.readFirmwareFrames(opts)).detection;
  }

  private async readFirmwareFrames(opts: {
    signal?: AbortSignal;
  }): Promise<{ header: Uint8Array; detection: Uv5rMiniFirmwareDetection }> {
    const blocks = await this.readBlocks([MMZ1_HEADER_ADDR, UV5RMINI_RADIO_REPORT_ADDRESS], opts);
    const header = blocks.get(MMZ1_HEADER_ADDR)!.slice(0, 64);
    const report = blocks.get(UV5RMINI_RADIO_REPORT_ADDRESS)!.slice(0, 64);
    return { header, detection: classifyUv5rMiniFirmware({ header, report }) };
  }

  /**
   * MM9PDY Backup: read the table sector 0xC000-0xCFFF (64 frames). Refused on the stock profile, which never
   * reads the range.
   */
  async downloadZoneTable(
    opts: { onProgress?: ProgressFn; signal?: AbortSignal } = {},
  ): Promise<Uint8Array> {
    if (this.backupRestoreProfile !== 'mm9pdy') {
      throw new RadioProtocolError('UV-5R Mini: the zone table is read on the MM9PDY target only');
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
      this.assertProfileWritesOverLink();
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
   * The zone table region: header first, then the frames that are not all `FF`. MM9PDY profile only; a stock
   * Restore that names the region is refused before any frame. At the Restore's frame size, regrouped over the
   * backup's sector (header frame first).
   */
  protected override restoreExtraFrames(
    archive: { manifest: RadioBackupManifestV1; image: MemoryMap },
    regionIds: readonly string[],
    frameBytes: number,
  ): (Uv17ProExtraUploadFrames & { regionIds: readonly string[] }) | null {
    if (!regionIds.includes(UV5R_MINI_ZONES_REGION_ID)) return null;
    if (this.backupRestoreProfile !== 'mm9pdy') {
      throw new RadioProtocolError(
        'UV-5R Mini restore refused: the zone table restores on the MM9PDY target only. Nothing was written.',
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

  /** The MM9PDY zone table after the clone, at the upload's frame size (regrouped over the encoded sector). */
  protected override extraUploadFrames(frameBytes: number): Uv17ProExtraUploadFrames | null {
    if (!this.zoneIntent) return null;
    const { frames, sector } = encodeUv5rMiniZoneWrite(this.zoneIntent);
    return {
      stage: UV5R_MINI_ZONE_TABLE_STAGE,
      frames: regroupUv5rMiniZoneFrames(frames, sector, frameBytes),
    };
  }
}

function bluetoothWriteRefusal<E extends RadioIoError>(err: E): E {
  return adviseRadioError(err, { retry: 'none', sent: 'nothing-sent' });
}

function bluetoothWriteRefused(): RadioProtocolError {
  return bluetoothWriteRefusal(new RadioProtocolError(UV5R_MINI_BLE_WRITE_REFUSED_MESSAGE));
}

export function createUv5rMiniProtocol(): CloneImageRadio {
  return new Uv5rMiniProtocol();
}
