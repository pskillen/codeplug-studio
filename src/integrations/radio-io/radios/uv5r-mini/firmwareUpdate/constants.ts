/**
 * UV-5R Mini firmware updater constants: the `.ufw` container layout, the pinned loaders, the base table and the
 * area limits the image interlocks check. Source: the firmware project's patch-format page ("What Codeplug Studio
 * copies"); human mirror docs/reference/radios/baofeng/uv-5r-mini/firmware.md ("What Studio checks before flashing").
 * The page wins if the two differ.
 */
import { UV5RMINI_FIRMWARE_ROLE_UFW } from '@core/radios/baofeng/uv-5r-mini/firmware.ts';
import { UV5RMINI_STOCK_BASES } from '@core/radios/baofeng/uv-5r-mini/stockBases.ts';

import { PROGRAMMING_CABLE_USB_FILTERS } from '../../../firmware/cableFilters.ts';
import type { FirmwareLinkSpec } from '../../../firmware/types.ts';

export const UV5RMINI_FW_RADIO_ID = 'baofeng-uv5rmini' as const;
export const UV5RMINI_FW_ROLE = UV5RMINI_FIRMWARE_ROLE_UFW;

/** ENC: XOR with the low byte of a 16-bit key, stepped per byte; the key restarts per header and per entry. */
export const UFW_ENC_KEY = 0xffff;
export const UFW_ENC_POLY = 0x1021;

export const UFW_HEADER_SIZE = 0x40;
export const UFW_ENTRY_SIZE = 0x50;
export const UFW_ENTRY_NAME_OFFSET = 0x40;
export const UFW_ENTRY_NAME_LEN = 16;

export const UFW_TYPE_FLASH = 0;
export const UFW_TYPE_OTA = 100;
export const UFW_NAME_FLASH = 'flash.bin';
export const UFW_NAME_OTA = 'ota.bin';

/** `ota.bin` directory entry. */
export const OTA_ENTRY_SIZE = 0x20;
export const OTA_ENTRY_ATTR = 0x41;
export const OTA_LOADER_NAME = 'uart_user.bin';

/** `flash.bin[i]` is SoC flash address `UV5RMINI_FLASH_BASE + i`. */
export const UV5RMINI_FLASH_BASE = 0x1000;
/** The UV-5R Mini's two flash layouts (the factory firmware's packing, not the board). */
export type Uv5rMiniLayout = 'L1' | 'L2' | 'L3';

/**
 * A stock base, keyed by the name a release patch gives in `base`. Windows, area end and the hard write limit are the
 * base's own, because the flash layout differs between bases. A base built on another by a small layout patch (a
 * derived base) is one more entry here: its `stockSha256` is the file it is built on, its windows add the layout
 * patch's own.
 */
export interface Uv5rMiniBase {
  readonly name: string;
  /** SHA-256 of the stock `.ufw` this base's images are built from. The verified stock must hash to it. */
  readonly stockSha256: string;
  /** Exclusive end of the area the image may occupy. */
  readonly areaEnd: number;
  /** SoC address windows, half-open, where the image may differ from the stock base. */
  readonly windows: readonly (readonly [start: number, end: number])[];
  readonly layout: {
    /** First SoC address of the first per-unit record sector. No image may reach it, whatever else the table says. */
    readonly recordSector: number;
  };
  /**
   * The flash layout of the radios this base's stock runs on. A to-stock image for this base (its build name is the
   * base's own name) carries exactly that layout's loader.
   */
  readonly loaderLayout: Uv5rMiniLayout;
  readonly logicalLayout: Uv5rMiniLayout;
}

/** The hard write limit of a base: the start of its first per-unit record sector. */
export const uv5rMiniHardLimit = (base: Uv5rMiniBase): number => base.layout.recordSector;

/** The stock bases Studio accepts, by `base` name. `UV5RMINI_STOCK_FIRMWARE` pins the files. */
export const UV5RMINI_BASES: Readonly<Record<string, Uv5rMiniBase>> = {
  'nrfb-v0.04': {
    name: 'nrfb-v0.04',
    stockSha256: UV5RMINI_STOCK_BASES.find((b) => b.base === 'nrfb-v0.04')!.sha256,
    areaEnd: 0x7c000,
    windows: [
      [0x4000, 0x4004],
      [0x4020, 0x4024],
      [0x4100, 0x7be1c],
    ],
    layout: { recordSector: 0x94000 },
    loaderLayout: 'L1',
    logicalLayout: 'L1',
  },
  'nrfb-v0.05': {
    name: 'nrfb-v0.05',
    stockSha256: UV5RMINI_STOCK_BASES.find((b) => b.base === 'nrfb-v0.05')!.sha256,
    areaEnd: 0x7c000,
    windows: [
      [0x4000, 0x4004],
      [0x4020, 0x4024],
      [0x4100, 0x7be4c],
    ],
    layout: { recordSector: 0x94000 },
    loaderLayout: 'L1',
    logicalLayout: 'L3',
  },
  'nrf-v0.27': {
    name: 'nrf-v0.27',
    stockSha256: UV5RMINI_STOCK_BASES.find((b) => b.base === 'nrf-v0.27')!.sha256,
    areaEnd: 0x7c000,
    windows: [
      [0x4000, 0x4004],
      [0x4020, 0x4024],
      [0x4100, 0x7bbc8],
    ],
    layout: { recordSector: 0x93000 },
    loaderLayout: 'L2',
    logicalLayout: 'L2',
  },
};

/** An older loader that carries a list of installable builds; I7 applies to it. */
export interface ListedPinnedLoader {
  readonly label: string;
  /** SHA-256 over the packed loader bytes. */
  readonly sha256: string;
  /** Build names the loader lists as installable. */
  readonly lists: readonly string[];
  readonly layout?: undefined;
}

/**
 * A no-list layout loader: one fixed loader per flash layout, with no build list. It checks the radio's installed VM,
 * PRCT and BTIF directory entries against its own layout record and refuses another layout (result `0x8F`) before
 * erasing. The 1.1.0 loaders then put the radio's settings back (when its settings log fits in one sector), and refuse an image that would run past the record's
 * area end (result `0x90`) with nothing erased. The record is here for reference; Studio checks the packed hash.
 */
export interface LayoutPinnedLoader {
  readonly label: string;
  /** SHA-256 over the packed loader bytes. The loader is deterministic, so the packed hash is the pin. */
  readonly sha256: string;
  readonly layout: Uv5rMiniLayout;
  readonly rawSize: number;
  readonly packedSize: number;
  /** Byte address of the layout record in the raw loader. The 1.1.0 loaders use `0xD670`; the previous ones `0xD5A0`. */
  readonly recordAt?: number;
  readonly layoutRecord: {
    readonly vmOff: number;
    readonly vmSize: number;
    readonly hcrcVm: number;
    readonly hcrcPrct: number;
    readonly hcrcBtif: number;
    /** Install-area end, from the record's spare u16 (4 KiB units). The 1.1.0 loaders store `0x7C000`. */
    readonly areaEnd?: number;
  };
  readonly lists?: undefined;
}

export type PinnedLoader = ListedPinnedLoader | LayoutPinnedLoader;

/**
 * The pinned loaders. `L1` and `L2` always write: every install rewrites the whole firmware area, so the same build
 * again, stock over stock and a damaged app are all rewritten. Their images must therefore end at the area end (I3 and
 * I4 hold every image to the stock's length), or the erase would reach past the firmware.
 */
export const UV5RMINI_PINNED_LOADERS: readonly PinnedLoader[] = [
  {
    label: 'L1',
    sha256: 'bb3e038cde0412127992206cb1461b6ce7bc5e21273c1f2b0d2a09a46ca649da',
    layout: 'L1',
    rawSize: 18_112,
    packedSize: 15_848,
    recordAt: 0xd670,
    layoutRecord: {
      vmOff: 0x95000,
      vmSize: 0x68000,
      hcrcVm: 0x06d9,
      hcrcPrct: 0xd9bb,
      hcrcBtif: 0xf13a,
      areaEnd: 0x7c000,
    },
  },
  {
    label: 'L2',
    sha256: '957bb486bb1d8cb5c971e366cd5c45a6da3c64fe611203096b56bb799ab02372',
    layout: 'L2',
    rawSize: 18_112,
    packedSize: 15_848,
    recordAt: 0xd670,
    layoutRecord: {
      vmOff: 0x94000,
      vmSize: 0x6a000,
      hcrcVm: 0x2074,
      hcrcPrct: 0x48f9,
      hcrcBtif: 0xf13a,
      areaEnd: 0x7c000,
    },
  },
  // The previous always-write loaders (no settings restore, no area cap). Images already built on them still verify.
  {
    label: 'L1-v2',
    sha256: 'b314ace5106ed3b5ec67846b38d7bf8e65415824343b24650622efb8bdc604dd',
    layout: 'L1',
    rawSize: 17_904,
    packedSize: 15_648,
    recordAt: 0xd5a0,
    layoutRecord: {
      vmOff: 0x95000,
      vmSize: 0x68000,
      hcrcVm: 0x06d9,
      hcrcPrct: 0xd9bb,
      hcrcBtif: 0xf13a,
    },
  },
  {
    label: 'L2-v2',
    sha256: '1e6c3e0d563a50f38caa2972c773ccdff99aa875c1e9098cc923be1cb5b6193e',
    layout: 'L2',
    rawSize: 17_904,
    packedSize: 15_648,
    recordAt: 0xd5a0,
    layoutRecord: {
      vmOff: 0x94000,
      vmSize: 0x6a000,
      hcrcVm: 0x2074,
      hcrcPrct: 0x48f9,
      hcrcBtif: 0xf13a,
    },
  },
  // The older list-carrying loaders, kept so images already built on them still verify.
  {
    label: 'stock',
    sha256: '5382ce4d20dfc7a57cb2a86c836dbbe8c46f6f02625f6f91675df88066e9acb4',
    lists: ['nrfb-v0.04'],
  },
  {
    label: 'stock+c4',
    sha256: '87f53dec40c4335ec0c38734c7e3ee08af8847e795da15068f5c9ba876939867',
    lists: ['nrfb-v0.04', 'mm9pdy-0.1.0-rc.1'],
  },
  {
    label: 'stock+c4+w1',
    sha256: '3ec9a37db41f98bcf9e2b2a75200fd3450ac48807860470f5ca11b08a11724e8',
    lists: ['nrfb-v0.04', 'mm9pdy-0.1.0-rc.1', 'mm9pdy-pr125-g1c0a9df'],
  },
];

/**
 * The first layout loaders, retired. They write nothing when the radio already holds the image's build, and Studio's
 * short images then end in a read past the file. Studio no longer sends them; it names them only to say why.
 */
export const UV5RMINI_RETIRED_LOADERS: readonly {
  readonly label: string;
  readonly sha256: string;
}[] = [
  {
    label: 'L1-nolist-v1',
    sha256: 'b748e39af6caa7968a7eb74099e35dce0714876a0949a70d9279adc870ed7e09',
  },
  {
    label: 'L2-nolist-v1',
    sha256: '2f1b8999ea6dcc858ef076b20564e0339c1fb665add46efdafc4bd40222aadae',
  },
];

/** The updater's real-time waits, in milliseconds. Tests run them on fake timers. */
export const UV5RMINI_FW_TIMEOUT_MS = {
  /** Send nothing and listen: a loader restarted from its record talks first. */
  LISTEN: 2_000,
  /** Between pings while waiting for the app's pong. */
  PING_INTERVAL: 1_000,
  /** Give up pinging after this long. */
  PING_TOTAL: 30_000,
  /** After the first pong, soak up pongs answering earlier pings so none is mistaken for the hand-over. */
  PONG_SETTLE: 300,
  /** No frame at all, once the radio has answered (the loader erases first). */
  IDLE: 60_000,
  /** The longest single read, so an abort is noticed. */
  SLICE: 250,
} as const;

/**
 * The update link: the app's update stage runs at 9600 (the loader's 38400 is reached by `reopen`). DTR and RTS stay low
 * after every open and reopen. The filter names the cable, not the radio's mode.
 */
export const UV5RMINI_FW_LINK: FirmwareLinkSpec = {
  baudRate: 9600,
  usbFilters: PROGRAMMING_CABLE_USB_FILTERS,
  raiseDtrRts: false,
};
