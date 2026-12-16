import {
  decodeUv5rMiniRadioReport,
  UV5RMINI_UNKNOWN_FORMAT_REFUSAL,
  UV5RMINI_UNKNOWN_LAYOUT_REFUSAL,
  type Uv5rMiniRadioReport,
} from '@core/radios/baofeng/uv-5r-mini/radioReport.ts';

import type { RadioLink } from '../../types.ts';
import { UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK } from './bleLinks.ts';
import { MMZ1_MAGIC, MMZ1_VERSION } from './modData/layout.ts';
import { UV5R_MINI_MM9PDY_PROFILE_ID, UV5R_MINI_OPEN_PROFILE_ID } from './zoneBackup.ts';

export type Uv5rMiniFirmwareKind = 'stock' | 'mm9pdy' | 'open';

/** How the computer reaches the radio: by cable, or over one of the two Bluetooth links. */
export type Uv5rMiniLinkKind = 'cable' | 'ffe0' | 'nus';

/** The link kind of a pipe's link. An unknown Bluetooth link throws. */
export function uv5rMiniLinkKind(link?: RadioLink): Uv5rMiniLinkKind {
  if (!link || link.kind === 'serial') return 'cable';
  if (link.spec.id === UV5R_MINI_FFE0_LINK.id) return 'ffe0';
  if (link.spec.id === UV5R_MINI_NUS_LINK.id) return 'nus';
  throw new Error(`UV-5R Mini: unknown Bluetooth link ${link.spec.id}`);
}

export type Uv5rMiniFirmwareDetection =
  | { kind: 'stock' }
  | {
      kind: 'mm9pdy';
      evidence: 'report' | 'zone-table';
      report?: Extract<Uv5rMiniRadioReport, { kind: 'report' }>;
    }
  | {
      /**
       * `link`: Bluetooth Nordic UART is Open-UV5R-Mini's link, so the service is the evidence. `lock-block`: the
       * session's read already held Open's 4-byte TX lock block at 0x9040 ('T', a mode, a region, 0).
       */
      kind: 'open';
      evidence: 'link' | 'lock-block';
      zoneTable: boolean;
    }
  | {
      /**
       * The evidence cannot decide: the caller asks. `likely` is the one to tick; absent, nothing is ticked and the
       * user must choose (stock or Open by cable: a fresh Open radio looks like stock, so Studio does not guess).
       */
      kind: 'ambiguous';
      candidates: readonly [Uv5rMiniFirmwareKind, Uv5rMiniFirmwareKind];
      likely?: Uv5rMiniFirmwareKind;
      zoneTable: boolean;
    }
  | { kind: 'unsupported'; reason: string };

/** Whether the detection saw a zone table, or may carry one (the zones are then read whatever the answer). */
export function uv5rMiniDetectionHasZoneTable(detection: Uv5rMiniFirmwareDetection): boolean {
  switch (detection.kind) {
    case 'mm9pdy':
      return true;
    case 'open':
    case 'ambiguous':
      return detection.zoneTable;
    default:
      return false;
  }
}

/** Radio address of Open-UV5R-Mini's read-only TX lock block (4 bytes; `program.c` `LOCK_ADDR`). */
export const UV5R_MINI_OPEN_LOCK_ADDR = 0x9040;

/**
 * Whether `bytes` (at 0x9040) are Open-UV5R-Mini's TX lock block: 'T', a mode 0-4, a region 0-3, then 0 (as Open's web
 * CPS `readTxLock` checks). Older Open, and stock, answer `FF`.
 */
export function isUv5rMiniOpenLockBlock(bytes: Uint8Array | undefined): boolean {
  if (!bytes || bytes.length < 4) return false;
  return bytes[0] === 0x54 && bytes[1]! <= 4 && bytes[2]! <= 3 && bytes[3] === 0;
}

/**
 * Classify the decoded header and report frames without reading or changing the radio. `lockBlock` is the 4 bytes
 * at 0x9040 when this session's read already covered them; never read for detection (its effect on stock firmware
 * is unknown).
 */
export function classifyUv5rMiniFirmware(input: {
  header: Uint8Array;
  report: Uint8Array;
  link?: RadioLink;
  lockBlock?: Uint8Array;
}): Uv5rMiniFirmwareDetection {
  const linkKind = uv5rMiniLinkKind(input.link);
  const report = decodeUv5rMiniRadioReport(input.report);
  switch (report.kind) {
    case 'report':
      return linkKind === 'nus'
        ? { kind: 'open', evidence: 'link', zoneTable: hasZoneTable(input.header) }
        : { kind: 'mm9pdy', evidence: 'report', report };
    case 'unknownFormat':
      return { kind: 'unsupported', reason: UV5RMINI_UNKNOWN_FORMAT_REFUSAL(report.format) };
    case 'unknownLayout':
      return { kind: 'unsupported', reason: UV5RMINI_UNKNOWN_LAYOUT_REFUSAL };
    case 'invalid':
      return {
        kind: 'unsupported',
        reason: `The radio's firmware report is unreadable: ${report.reason}. Nothing was changed.`,
      };
    case 'stock': {
      const zoneTable = hasZoneTable(input.header);
      if (linkKind === 'nus') return { kind: 'open', evidence: 'link', zoneTable };
      if (linkKind === 'ffe0') {
        return zoneTable
          ? { kind: 'mm9pdy', evidence: 'zone-table' }
          : { kind: 'ambiguous', candidates: ['stock', 'mm9pdy'], likely: 'stock', zoneTable };
      }
      if (isUv5rMiniOpenLockBlock(input.lockBlock)) {
        return { kind: 'open', evidence: 'lock-block', zoneTable };
      }
      return zoneTable
        ? { kind: 'ambiguous', candidates: ['mm9pdy', 'open'], likely: 'mm9pdy', zoneTable }
        : { kind: 'ambiguous', candidates: ['stock', 'open'], zoneTable };
    }
  }
}

/** Whether `header` (the 64 bytes at 0xC000) is a valid MMZ1 header: the magic and version 1. */
export function uv5rMiniHasZoneTableHeader(header: Uint8Array): boolean {
  return hasZoneTable(header);
}

function hasZoneTable(header: Uint8Array): boolean {
  return (
    [...MMZ1_MAGIC].every((c, i) => header[i] === c.charCodeAt(0)) && header[4] === MMZ1_VERSION
  );
}

export function uv5rMiniProfileIdForFirmware(kind: Uv5rMiniFirmwareKind): string {
  switch (kind) {
    case 'stock':
      return 'radio-io-uv5r-mini';
    case 'mm9pdy':
      return UV5R_MINI_MM9PDY_PROFILE_ID;
    case 'open':
      return UV5R_MINI_OPEN_PROFILE_ID;
  }
}

export function uv5rMiniFirmwareLabel(kind: Uv5rMiniFirmwareKind): string {
  switch (kind) {
    case 'stock':
      return 'Stock firmware';
    case 'mm9pdy':
      return 'MM9PDY modded firmware';
    case 'open':
      return 'Open-UV5R-Mini firmware';
  }
}

/** One line that helps the user tell the firmware apart, for the firmware question. */
export function uv5rMiniFirmwareHint(kind: Uv5rMiniFirmwareKind): string {
  switch (kind) {
    case 'stock':
      return "Baofeng's own firmware, as the radio came: never flashed. Its menu has Wireless Cps.";
    case 'mm9pdy':
      return 'Baofeng firmware with the MM9PDY mod, which adds zones. Its menu has Wireless Cps, like stock.';
    case 'open':
      return 'Flashed with Open-UV5R-Mini, for example with its web flasher. Its menu has a BLUETOOTH section with BT CPS.';
  }
}

/** The Web Serial profile selected by a supported detection (the likely one when ambiguous; none without one). */
export function uv5rMiniProfileIdForDetection(
  detection: Uv5rMiniFirmwareDetection,
): string | undefined {
  switch (detection.kind) {
    case 'stock':
    case 'mm9pdy':
    case 'open':
      return uv5rMiniProfileIdForFirmware(detection.kind);
    case 'ambiguous':
      return detection.likely ? uv5rMiniProfileIdForFirmware(detection.likely) : undefined;
    case 'unsupported':
      return undefined;
  }
}
