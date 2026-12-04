/**
 * The UV-5R Mini's stock bases: the one table both ways of knowing the radio use. A stock base is one exact stock
 * build, named by the three strings the stock firmware calls itself: the suffix after `5RMINI` on the hold-8 start-up
 * screen (`NRF`, `NRFB`), Radio Info's Firmware line and its Hardware line. The radio's Radio Info answers
 * (`radioInfo.ts`) and an MM9PDY build's radio report (`radioReport.ts`) both look the radio up here, so they can never
 * disagree. A radio only ever gets a file built on its own base; a combination not here has no build, and none is
 * offered instead.
 */

/** One verified stock identity and its pinned file. */
export interface Uv5rMiniStockBase {
  readonly base: string;
  readonly layout: 'L1' | 'L2' | 'L3';
  readonly prefix: string;
  readonly suffix: string;
  readonly firmware: string;
  readonly hardware: string;
  readonly version: string;
  readonly fileName: string;
  readonly size: number;
  readonly sha256: string;
  readonly url: string;
}

export const UV5RMINI_STOCK_BASES: readonly Uv5rMiniStockBase[] = [
  {
    base: 'nrf-v0.27',
    layout: 'L2',
    prefix: 'v0.27-NRF',
    suffix: 'NRF',
    firmware: 'V0.27',
    hardware: 'V1.7',
    version: 'v0.27 (NRF)',
    fileName: 'stock-nrf-v0.27.ufw',
    size: 504832,
    sha256: '811b4b37253e0685c7efbd3ff0a24aac2bcad223e5453d95b5bfc3f42c089128',
    url: 'https://mega.nz/file/U5NSDIhZ#DqRVur6RPVay1ylKZFQsz2zrXnR3ZrAMBToPHgPnPvQ',
  },
  {
    base: 'nrfb-v0.04',
    layout: 'L1',
    prefix: 'v0.04-NRFB',
    suffix: 'NRFB',
    firmware: 'V0.04',
    hardware: 'V1.7',
    version: 'v0.04 (NRFB)',
    fileName: 'stock-nrfb-v0.04.ufw',
    size: 520192,
    sha256: '02419efb44081227faeccf1525bca0e6b0340c9d988ab80b2141c2ee48a7f74e',
    url: 'https://mega.nz/file/NgFkWZTS#l4b9-Z6dSISLWBNc8OWMHYUfmzyFV_WT9f268APxnt0',
  },
  {
    base: 'nrfb-v0.05',
    layout: 'L3',
    prefix: 'v0.05-NRFB',
    suffix: 'NRFB',
    firmware: 'V0.05',
    hardware: 'V1.7',
    version: 'v0.05 (NRFB)',
    fileName: 'stock-nrfb-v0.05.ufw',
    size: 504832,
    sha256: '054bddccd181b615b6f367179fada95f67b4f1b8611153e4f3d2836b86222772',
    url: 'https://mega.nz/file/RlNzWSRL#QL3ljcDdDuRnRi1a9hWwPLThwAUftjXgWS6pbFAkMgg',
  },
];

/** The flash layout a release file on `base` is built for; undefined for a base not in the table. */
export function uv5rMiniLayoutOfBase(base: string): string | undefined {
  return UV5RMINI_STOCK_BASES.find((b) => b.base === base)?.layout;
}

/** A build name in the variant form (`v<digits>.<digits>-<LETTERS>-…`), registered prefix or not. */
const VARIANT_FORM = /^v\d+\.\d+-[A-Z]+-/;

/**
 * The stock base a build name names by its variant prefix (D133: `v0.27-NRF-1.0.1` → `nrf-v0.27`), with the rest of the
 * name after the prefix. Null for a name in that form whose prefix is no base in the table: refused, never guessed.
 * Undefined for a name in another form: a legacy `mm9pdy-L2-…` name, a to-stock patch (`nrf-v0.27`). The prefix is
 * matched exactly against the table, never split.
 */
export function uv5rMiniBaseFromBuildName(
  buildName: string,
): { readonly base: string; readonly rest: string } | null | undefined {
  if (!VARIANT_FORM.test(buildName)) return undefined;
  const hit = UV5RMINI_STOCK_BASES.find((b) => buildName.startsWith(`${b.prefix}-`));
  return hit ? { base: hit.base, rest: buildName.slice(hit.prefix.length + 1) } : null;
}

/** Every supported suffix and firmware pair. */
export const UV5RMINI_STOCK_BASE_KEYS = UV5RMINI_STOCK_BASES.map(
  (b) => [b.suffix, b.firmware] as const,
);
export const UV5RMINI_PROVEN_HARDWARE: readonly string[] = [
  ...new Set(UV5RMINI_STOCK_BASES.map((b) => b.hardware)),
];

export function uv5rMiniStockBase(
  suffix: string,
  firmware: string,
  hardware: string,
  rows: readonly Uv5rMiniStockBase[] = UV5RMINI_STOCK_BASES,
): Uv5rMiniStockBase | undefined {
  return rows.find(
    (b) => b.suffix === suffix && b.firmware === firmware && b.hardware === hardware,
  );
}

/** Whether an update has been proven on a Hardware line, exactly as the radio shows it. */
export function isUv5rMiniHardwareProven(hardware: string): boolean {
  return UV5RMINI_PROVEN_HARDWARE.includes(hardware);
}

/** A Hardware line Studio hasn't seen proven: refused, whichever way the radio was read. */
export const UV5RMINI_RADIO_INFO_REFUSAL =
  "Studio hasn't been proven on this radio's Hardware version; nothing was sent.";

/** A combination of suffix and Firmware line with no stock base: no build exists for it, and none is offered instead. */
export const UV5RMINI_NO_BUILD_FOR_RADIO = (suffix: string, firmware: string): string =>
  `There is no MM9PDY build for this radio (${suffix} ${firmware}) yet; nothing was sent.`;
