/** Baofeng UV-5R Mini pinned stock and update-mode facts. */
import type { StockFirmwareDescriptor, StockFirmwareSource } from '../../../firmware/types.ts';
import { UV5RMINI_RADIO_LAYOUT_QUESTION } from './radioInfo.ts';
import {
  uv5rMiniBaseFromBuildName,
  uv5rMiniLayoutOfBase,
  UV5RMINI_STOCK_BASES,
} from './stockBases.ts';

export const UV5RMINI_FIRMWARE_ROLE_UFW = 'ufw';

/** A release's two files, one per flash layout (the factory firmware's packing, not the board). */
export const UV5RMINI_RELEASE_LAYOUTS = [
  ...new Set(UV5RMINI_STOCK_BASES.map((b) => b.layout)),
].sort();

/**
 * The layout tag in a legacy MM9PDY build name, `mm9pdy-<tag>-…`: `L1` (built on v0.04), `L2` (built on v0.27), or another
 * tag such as the retired `V4`, which is still parsed so that it can be refused: never a release file. Undefined for a
 * name with no tag: a to-stock patch (`nrfb-v0.04`) or an older build (`mm9pdy-0.1.0-rc.1`).
 */
export function uv5rMiniLayoutFromBuildName(buildName: string): string | undefined {
  return /^mm9pdy-([A-Z][0-9])-/.exec(buildName.trim())?.[1];
}

/**
 * Unofficial copies of the Mini's stock files, shared by a third party: Baofeng publishes no stock firmware for the
 * Mini. Studio only links to them (the host decrypts each file in the browser, so there is no direct URL to fetch) and
 * never downloads, hosts or mirrors them; the pinned hashes decide what is accepted. The only place these links live:
 * a dead link is a one-line change here.
 */
export const UV5RMINI_UNOFFICIAL_STOCK_COPIES = {
  host: 'mega.nz',
  copies: UV5RMINI_STOCK_BASES.map(({ version, fileName, url }) => ({ version, fileName, url })),
} as const;

const UV5RMINI_STOCK_SOURCES: readonly StockFirmwareSource[] = [
  {
    kind: 'own-image',
    label: 'Your own copy',
    instructions:
      "If you already have the stock file for your radio's firmware, drop it below. Studio checks it against the pinned hash and refuses any other file.",
  },
  ...UV5RMINI_UNOFFICIAL_STOCK_COPIES.copies.map((c): StockFirmwareSource => ({
    kind: 'download',
    label: `Unofficial copy shared by a third party, stock ${c.version}`,
    url: c.url,
    host: UV5RMINI_UNOFFICIAL_STOCK_COPIES.host,
    official: false,
    fileName: c.fileName,
    note: 'Studio only links to it and never downloads it for you: save the file, then drop it below.',
  })),
];

function stockMember(b: (typeof UV5RMINI_STOCK_BASES)[number]) {
  return { role: UV5RMINI_FIRMWARE_ROLE_UFW, fileName: b.fileName, size: b.size, sha256: b.sha256 };
}

export function uv5rMiniStockProjection(rows: typeof UV5RMINI_STOCK_BASES = UV5RMINI_STOCK_BASES) {
  return {
    members: [stockMember(rows[0]!)],
    alsoAccepts: rows
      .slice(1)
      .map((b) => ({ version: b.version, baseName: b.base, members: [stockMember(b)] })),
    layouts: [...new Set(rows.map((b) => b.layout))].sort(),
  };
}

export const UV5RMINI_STOCK_FIRMWARE: StockFirmwareDescriptor = {
  radioId: 'baofeng-uv5rmini',
  label: 'Baofeng UV-5R Mini',
  version: UV5RMINI_STOCK_BASES[0]!.version,
  supportedRadios: `UV-5R Mini and Mini 5 radios with ${UV5RMINI_STOCK_BASES.map((b) => `5RMINI ${b.suffix} / Firmware ${b.firmware} / Hardware ${b.hardware}`).join(', ')}. Find the suffix on the start-up screen (hold 8 while switching on), and Firmware and Hardware under MENU → Radio Info. Available releases are listed in the firmware index.`,
  baseName: UV5RMINI_STOCK_BASES[0]!.base,
  stockSources: UV5RMINI_STOCK_SOURCES,
  stockFlashOffered: false,
  stockReturn: {
    help: "Choose a published to-stock patch or pick one from disk. Studio can't flash the plain stock file.",
  },
  ...uv5rMiniStockProjection(),
  // Each stock base is its own variant with its own releases (D133): a v0.04 file is built on v0.04 and a v0.27 file
  // on v0.27 (a radio's code base never changes). The identified base selects the required stock.
  severalStocks: true,
  patchNames: ['baofeng-uv5rmini-firmware'],
  bootloaderEntry: {
    steps: [
      'Turn the radio off and plug in the cable.',
      'Hold PTT-A and =, then switch on.',
      'Release the keys when the computer icon and UPDATE... appear.',
    ],
    indicator: 'UPDATE... on the screen',
    warnings: [
      'If the normal screen appears instead of UPDATE..., switch off at once and try again.',
      'The red LED may light during the update. That is normal while the screen shows UPDATE...; leave the radio alone until Studio says it has finished.',
      'If an earlier update was cut, switch on with no keys. The screen stays dark and Studio continues the write.',
    ],
  },
  stockVerifyHint: 'The radio boots to its normal screen.',
  radioLayout: UV5RMINI_RADIO_LAYOUT_QUESTION,
  compatibility: {
    help: 'Find Hardware and Firmware under MENU → Radio Info. Find the suffix on the start-up screen by holding 8 while switching on.',
    rows: UV5RMINI_STOCK_BASES.map(({ base, suffix, firmware, hardware }) => ({
      base,
      suffix,
      firmware,
      hardware,
    })),
  },
  releaseLayouts: {
    layouts: UV5RMINI_RELEASE_LAYOUTS,
    fromBuildName: uv5rMiniLayoutFromBuildName,
    layoutOfBase: uv5rMiniLayoutOfBase,
    baseFromBuildName: uv5rMiniBaseFromBuildName,
  },
};
