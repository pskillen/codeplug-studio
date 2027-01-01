/**
 * Shared contracts for browser radio I/O (transport + protocol kit).
 * See docs/features/radio-read-write/protocol-kit-architecture.md §2.
 */

import type { BleLinkSpec } from './transport/ble/bleLinkSpec.ts';
import type { RadioReadIntoLibraryHooks } from './readIntoLibrary.ts';
import type { RadioChannelDto } from './radioChannelDto.ts';
import type { RadioWriteOrganisation } from './radioWriteProjection.ts';

/** Contiguous clone-image buffer — layout offsets belong in radio modules. */
export interface MemoryMap {
  readonly size: number;
  /** Live backing store (mutations via set/fill are visible here). */
  readonly bytes: Uint8Array;
  get(offset: number, length: number): Uint8Array;
  set(offset: number, data: Uint8Array): void;
  fill(offset: number, length: number, value: number): void;
}

/** How a pipe reaches the radio: a serial port (the default) or a Bluetooth LE link described by its spec. */
export type RadioLink =
  { readonly kind: 'serial' } | { readonly kind: 'ble'; readonly spec: BleLinkSpec };

/** Browser-agnostic byte pipe — Web Serial and BLE both implement this. */
export interface BytePipe {
  /** How this pipe reaches the radio. Unset means serial. */
  readonly link?: RadioLink;
  readonly baudRate?: number;
  /**
   * Cumulative bytes handed to the transport since the pipe opened (the Web Serial and Capacitor pipes). For radio
   * frame traces: a frame's TX offset is this value just before `write`. Never reset by a stream rotation or `reopen`.
   */
  readonly txBytesWritten?: number;
  write(data: Uint8Array): Promise<void>;
  /** Block until `n` bytes or throw typed timeout / closed errors. */
  readExact(n: number, timeoutMs: number): Promise<Uint8Array>;
  flush?(): Promise<void>;
  /**
   * Discard and return whatever is already buffered (no waiting). Lets a protocol notice
   * stray bytes instead of silently dropping them the way {@link flush} does.
   */
  drain?(): Promise<Uint8Array>;
  /**
   * Change the line rate (firmware updaters that switch rate need it). Both serial pipes have it; a pipe without it
   * cannot change rate. Every implementation first lets the bytes already written leave the adapter (a time-based
   * wait: wire time plus a margin), keeps the DTR/RTS choice and keeps `txBytesWritten` cumulative. Bytes read before
   * the call are discarded: none is delivered after it.
   *
   * - Web Serial cannot retune an open port: it closes the port and opens it at `baudRate` with the same buffer size,
   *   so the radio's side of the link sees a gap.
   * - Capacitor (Android) changes the rate on the open port (`setParameters`); the read stream keeps running.
   *
   * Callers with a reply deadline must budget for the switch. Throws `RadioClosedError` if the rate cannot be changed;
   * the pipe is then unusable.
   */
  reopen?(baudRate: number): Promise<void>;
  close(): Promise<void>;
}

export interface ProgressUpdate {
  cur: number;
  max: number;
  msg: string;
  /**
   * Checklist label for the current work set (e.g. "Channels", "Zones").
   * UI may accumulate these as extra progress list items during transfer.
   */
  stage?: string;
  /**
   * A wait with no transfer in it (the radio restarting between two sessions): `cur`/`max` count the
   * wait, not bytes. It carries no `stage`, so it never moves a stage row; the stepper shows `msg`
   * and keeps it out of the rate and the time-left estimate.
   */
  waiting?: boolean;
  /**
   * Whether a write-class frame has been handed to the pipe. A protocol that knows sets `false` on its
   * handshake event and `true` on the event emitted just before the first `W`; the shell then counts the
   * transmit from that, not from the first stage event. Unset (every other event, and radios that do not say):
   * a stage event of the write phase counts as data sent.
   */
  dataSent?: boolean;
}

export type ProgressFn = (p: ProgressUpdate) => void;

/**
 * One step an adapter expects to emit during an operation, declared before any byte moves
 * so the UI can show the whole list up front (workflow design §2.5, #1393).
 */
export interface PlannedStage {
  /** Exactly the `ProgressUpdate.stage` string the adapter emits. */
  readonly label: string;
  /** Estimated bytes on the wire for this stage (reads and writes). Drives the overall bar and ETA. */
  readonly weight: number;
  /** May not occur in a given run (for example nothing to preserve). */
  readonly optional?: boolean;
  /**
   * The adapter emits this label in this many passes, `cur` restarting at 0 each time (for
   * example the DM-32UV pre-write read, one pass per block group). Default 1.
   */
  readonly passes?: number;
  /**
   * `cur`/`max` of this stage's events is a step index, not progress inside the stage (the D890
   * download emits one event per stage). The UI shows no per-step bar and counts the stage when
   * it completes.
   */
  readonly coarse?: boolean;
}

export type RadioOperation = 'read' | 'write' | 'backup' | 'restore';

/** What an adapter may use to size a plan. Everything is optional; plans fall back to nominal sizes. */
export interface RadioPlanContext {
  /** Write: the prepared projection (channels + organisation). */
  readonly prepared?: {
    readonly channels: readonly RadioChannelDto[];
    readonly organisation: RadioWriteOrganisation;
    /**
     * Bytes the adapter's prepared digital-contact write will send, when the caller has already
     * prepared it. Lets a plan size the contact stage without packing the contacts again.
     */
    readonly digitalContactBytes?: number;
  };
  /** Write: which parts are being written. Omitted means the codeplug alone. */
  readonly parts?: {
    readonly codeplug: boolean;
    readonly contacts: boolean;
    readonly settings: boolean;
    readonly keps: boolean;
  };
  /** After an in-session read, adapters may refine weights from what they read. */
  readonly session?: RadioSession;
}

export interface IdentResult {
  raw: Uint8Array;
  firmwareHint?: string;
  modelHints?: string[];
}

/** Pluggable wire framing — not radio-specific memory layout. */
export interface BlockCodec {
  readonly name: string;
  makeReadFrame(addr: number, length: number): Uint8Array;
  makeWriteFrame(addr: number, length: number, payload: Uint8Array): Uint8Array;
  parseReadReply?(frame: Uint8Array): Uint8Array;
}

export interface RadioCapabilities {
  maxChannels: number;
  supportsZones: boolean;
  supportsScanLists: boolean;
  analogOnly: boolean;
  supportsBulkRead?: boolean;
}

/** How Studio must write modelled data back to the radio. */
export type RadioWriteStrategy = 'selective-ranges' | 'full-image';

/** Format build profiles this radio adapter can pair with. */
export interface RadioCompatibleProfile {
  formatId: string;
  profileId: string;
  /**
   * When true, direct serial Write for this profile alone is hidden on production deploys (the
   * descriptor's {@link RadioDescriptor.prodWriteDisabled} covers every profile). Unlike the
   * descriptor flag it has no native-platform exemption.
   */
  prodWriteDisabled?: boolean;
}

/**
 * Per-radio bridge between MemoryMap and egress radio-clone hydration.
 * App session calls these instead of importing concrete radio modules.
 */
export interface RadioHydrationHooks {
  extractHydration(
    image: MemoryMap,
    meta?: {
      sourceFileName?: string;
      capturedAt?: string;
      /** How the image was read; hydration records it. Default `web-serial`. */
      capturedVia?: 'web-serial' | 'ble' | 'import';
      /** Active protocol — sparse radios may read download cache from here. */
      protocol?: CloneImageRadio;
    },
  ): import('@core/models/radioCloneHydration.ts').RadioCloneHydrationBag;
  /**
   * Merge modelled channels (and optional organisation) into a hydrated clone image.
   * Radios without zones/lists ignore {@link organisation}.
   */
  mergeChannelsIntoHydration(
    bag: import('@core/models/radioCloneHydration.ts').RadioCloneHydrationBag,
    channels: readonly import('./radioChannelDto.ts').RadioChannelDto[],
    organisation?: import('./radioWriteProjection.ts').RadioWriteOrganisation,
  ): MemoryMap;
  /**
   * Optional: re-bind protocol upload state from a prior Read hydration.
   * Sparse radios (DM-32UV) need absolute block addresses after a fresh
   * connect — download cache is empty until this runs.
   */
  seedProtocolForUpload?(
    protocol: CloneImageRadio,
    bag: import('@core/models/radioCloneHydration.ts').RadioCloneHydrationBag | undefined,
    organisation?: import('./radioWriteProjection.ts').RadioWriteOrganisation,
    /** Slot-aligned Write projection channels (AT-D890UV channel location table). */
    channels?: readonly import('./radioChannelDto.ts').RadioChannelDto[],
  ): void;
}

/** Identity the Connect pre-flight card and Review share. */
export interface RadioPreflightIdentity {
  model: string;
  serial?: string;
  name?: string;
  firmware?: string;
  firmwareNotes?: readonly string[];
}

export interface RadioPreflightRow {
  label: string;
  value: string;
  status?: 'ok' | 'warn' | 'bad';
}

export interface RadioPreflightResult {
  identity: RadioPreflightIdentity;
  rows: readonly RadioPreflightRow[];
  /** Stops the run here; carries retry/sent and debug text. */
  refusal?: Error;
  /** Join the radio warnings on Review. */
  findings?: readonly import('@core/import-export/exportWarning.ts').ExportWarning[];
}

/** Refusals from the write projection alone; never touches a serial pipe. */
export interface RadioWriteRefusal {
  message: string;
  retry: 'none';
  channelIndex?: number;
  channelId?: string;
}

export interface RadioDescriptor {
  /** Presence indicates support for reading into the library. */
  readIntoLibrary?: RadioReadIntoLibraryHooks;
  modelIds: readonly string[];
  label: string;
  group?: string;
  /** The Bluetooth links this radio can use, in the order to try. Unset: cable only. */
  bleLinks?: readonly BleLinkSpec[];
  protocolFactory: () => CloneImageRadio;
  capabilities: RadioCapabilities;
  /** Keys into Studio attributions lib (#597). */
  attributionIds: readonly string[];
  /** Egress profiles eligible for connect / read / write. */
  compatibleProfiles: readonly RadioCompatibleProfile[];
  /** Upload strategy — Write still overlays this PROGRAM session, never a blank image. */
  writeStrategy: RadioWriteStrategy;
  /**
   * When true, direct serial Write is hidden on production deploys and warned in pre-prod.
   * App layer evaluates {@link __BUILD_ENV__}; adapter code stays registered.
   */
  prodWriteDisabled?: boolean;
  /**
   * Studio has no Write for this radio: hidden on every site and in developer mode, unlike {@link prodWriteDisabled}.
   * The protocol's `upload` refuses as well.
   */
  writeUnavailable?: boolean;
  /** Baud for Web Serial open (radio-specific). */
  baudRate: number;
  /** Optional second baud to try once when ident/handshake fails at {@link baudRate}. */
  baudRateFallback?: number;
  /** Persist / merge clone image for this radio family. */
  hydration: RadioHydrationHooks;
  /**
   * Planned stages for an operation, in emission order, before any transfer. Labels must equal the
   * `stage` strings the adapter emits (a test per adapter replays a scripted Write and checks the
   * emitted labels against the plan, in order). A label emitted twice with other stages between
   * appears twice in the plan; the UI matches occurrences in order.
   * Omit for an operation without a plan: the UI falls back to a list that grows as stages arrive.
   */
  planStages?(op: RadioOperation, ctx: RadioPlanContext): PlannedStage[];
  /**
   * How long the radio is known to stay in programming mode with the session open and idle, in ms
   * (the Write stepper's Review step holds the session while the user reads). `Infinity` when the
   * radio has no timeout of its own (AT-D890UV). Unset means unknown: the stepper treats it as
   * `DEFAULT_PROGRAM_HOLD_SAFE_MS` and reconnects and re-reads before transmitting after that.
   */
  programHoldSafeMs?: number;
  /**
   * Typical wire throughput in bytes per second, for the Write stepper's first time estimate. The
   * estimate never assumes slower than this, because the read-plan weights it measures against are
   * nominal and under-count real reads. Unset uses `NOMINAL_BYTES_PER_SECOND`.
   */
  nominalBytesPerSecond?: number;
  /** Optional cross-session write verify — compare staged upload vs post-commit read-back. */
  writeVerify?: import('./writeVerify.ts').WriteVerifyHooks;
  /** The radio restarts after END; the shell waits this long before Check write or keps (D890, OpenGD77: 20). */
  restartAfterEnd?: { seconds: number };
  /** Which contact store the Digital contacts part fills; picks the hint copy. Unset: generic hint. */
  contactStore?: 'shared-contact-bank' | 'shared-address-book' | 'separate-lookup-database';
  /** DMR contact bank size when `contactStore` is `shared-contact-bank`; drives Write hint copy. */
  contactBankSlots?: number;
  /** Extra sentence on Done (DM-32UV: DM32_POWER_CYCLE_AFTER_SESSION_NOTE, already in radio-io). */
  successNote?: string;
  /**
   * Pure checks on the prepared Write projection before a port is chosen. Return every problem;
   * the throwing encode guards remain the backstop at upload time.
   */
  checkWriteProjection?(prepared: {
    channels: readonly RadioChannelDto[];
    organisation: RadioWriteOrganisation;
  }): readonly RadioWriteRefusal[];
  /** After connect, before the pre-write read. Read-class frames only. */
  writePreflight?(
    session: RadioSession,
    ctx: {
      profileId: string;
      parts: RadioPlanContext['parts'];
      signal?: AbortSignal;
      /** This write includes a channel with an M17 mode profile. */
      includesM17?: boolean;
      /** This write includes a channel with an NXDN mode profile. */
      includesNxdn?: boolean;
      /** This write includes a channel with a P25 mode profile. */
      includesP25?: boolean;
      /** This write includes a channel with a dPMR mode profile. */
      includesDpmr?: boolean;
      /** This write includes a channel with a YSF mode profile. */
      includesYsf?: boolean;
      /** M17 contacts this write would store. */
      m17ContactCount?: number;
    },
  ): Promise<RadioPreflightResult>;
  /** Satellite keps limits, preview and exclusions; write fn is registered in app. */
  satelliteKeps?: import('./satelliteKepsCapability.ts').SatelliteKepsCapability;
}

/**
 * Clone-image radio: download fills a MemoryMap; decode offline;
 * upload writes ranges (often after re-ident).
 * Concrete implementations live under radios/<id>/ (#617+).
 */
export interface CloneImageRadio {
  connect(
    pipe: BytePipe,
    opts?: {
      signal?: AbortSignal;
      settleScale?: number;
      handshake?: 'read' | 'none';
      /**
       * DM-32UV backup only. When set, that protocol reads the program-flash
       * factory sector twice. Other radios ignore this. Write and Restore leave it unset.
       */
      captureFactorySector?: boolean;
      /**
       * Firmware this radio may run instead, that has its own radio type here ("MM9PDY"). An adapter may name it when
       * nothing answers. The caller leaves out what this site hides.
       */
      otherFirmware?: readonly string[];
    },
  ): Promise<IdentResult>;
  disconnect(): Promise<void>;
  download(opts: {
    onProgress?: ProgressFn;
    signal?: AbortSignal;
    /** Checklist label for the progress events of this download, where the adapter supports one. */
    progressStage?: string;
  }): Promise<MemoryMap>;
  upload(image: MemoryMap, opts: { onProgress?: ProgressFn; signal?: AbortSignal }): Promise<void>;
  decodeChannels(image: MemoryMap): import('./radioChannelDto.ts').RadioChannelDto[];
  encodeChannels(
    image: MemoryMap,
    channels: readonly import('./radioChannelDto.ts').RadioChannelDto[],
  ): MemoryMap;
  readFirmware(image: MemoryMap): string | undefined;
  /**
   * After the pre-write read: what the armed Write does to the contact list the radio keeps. Null when it replaces
   * the list or sends none. `upload` must refuse, with nothing sent, if the radio no longer gives this answer.
   */
  contactOutcome?(): import('@core/domain/contactListOutcome.ts').ContactListOutcome | null;
  /**
   * Pre-write read plus encode, for a radio that overlays the build on this session's read. When present, the
   * Write session calls it instead of a per-radio branch and joins `findings` to Review's radio warnings.
   */
  prepareWriteImage?(
    prepared: {
      channels: readonly import('./radioChannelDto.ts').RadioChannelDto[];
      organisation: import('./radioWriteProjection.ts').RadioWriteOrganisation;
    },
    opts: { onProgress?: ProgressFn; signal?: AbortSignal },
  ): Promise<{
    image: MemoryMap;
    findings: readonly import('@core/import-export/exportWarning.ts').ExportWarning[];
  }>;
  /**
   * Over a Bluetooth link, throw unless the connected firmware may be written. Called in the read session, before
   * any write.
   */
  assertBluetoothWriteFirmware?(opts?: {
    /** The radio target being written. */
    profileId?: string;
    signal?: AbortSignal;
    /** The operator confirmed past the refusal the link spec's `writeConfirm` describes. */
    confirmedStockFirmware?: boolean;
  }): Promise<void>;
  /**
   * Replay restorable backup regions onto the live pipe. Missing → Backup/Restore
   * inspect only. Must not call assemble / prepareRadioWriteImage.
   */
  restoreFromBackup?(
    archive: {
      manifest: import('./backup/types.ts').RadioBackupManifestV1;
      image: MemoryMap;
    },
    opts: { regionIds: readonly string[]; onProgress?: ProgressFn; signal?: AbortSignal },
  ): Promise<void>;
}

export interface RadioSession {
  readonly descriptor: RadioDescriptor;
  readonly pipe: BytePipe;
  readonly radio: CloneImageRadio;
  /** Optional cached image so settings survive partial rewrite. */
  cachedImage?: MemoryMap;
}
