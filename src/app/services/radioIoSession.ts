/**
 * Thin app services for Web Serial read (EgressPath hydration) and write (assemble → encode).
 * No PROGRAM frame bytes here — integrations/radio-io owns protocol.
 */

import { reconcileNameWarnings } from '@core/import-export/dedupeWarnings.ts';
import { outputReport, recordExpansion } from '@core/services/outputReport.ts';
import { type ChannelBehaviourSummary } from '@core/import-export/channelBehaviourDefaults/buildDefaultNotes.ts';
import { losesContacts, type ContactListOutcome } from '@core/domain/contactListOutcome.ts';
import { defaultOwnDigitalId } from '@core/domain/ownDigitalIds.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import { channelLocationWriteRadioNote } from '@core/radio-targets/channelLocationNotes.ts';
import {
  isAtD890RadioIoProfileId,
  isRadioFoundryRadioIoProfileId,
  isDm32RadioIoProfileId,
  isRt95RadioIoProfileId,
} from '@core/import-export/formatProfiles.ts';
import { summariseRadioFoundryBuild } from '@core/radios/radiofoundry/firmware.ts';
import { resolveAtD890ScanListTiming } from '@core/radios/anytone/at-d890uv/scanListWireDefaults.ts';
import { mergeExportOptions } from '@core/import-export/exportSettingsMerge.ts';
import {
  assemble,
  exportChannelEligibilityWarnings,
  type LibrarySlice,
} from '@core/services/assemble.ts';
import {
  isRadioCloneHydrationBag,
  type RadioCloneHydrationBag,
} from '@core/models/radioCloneHydration.ts';
import { otherFirmwareOffered } from './otherFirmwareOffered.ts';
import {
  createRadioSession,
  listDescriptorsForProfile,
  openCapacitorSerialPipe,
  openWebSerialPipe,
  requestCapacitorSerialPort,
  requestWebSerialPort,
  requestCapacitorBleDevice,
  requestWebBluetoothDevice,
  openBleLink,
  isCapacitorBleSupported,
  setCachedImage,
  type MemoryMap,
  type BleLinkSpec,
  type BytePipe,
  type GrantedBleDevice,
  type ProgressFn,
  type RadioDescriptor,
  type RadioSession,
  type SerialPortLike,
  type UsbDeviceLike,
  isCapacitorSerialSupported,
  isRadioSerialSupported,
  isRadioBleSupported,
  isWebSerialSupported,
  getRadioSerialUnsupportedMessage,
  getRadioBleUnsupportedMessage,
  getWebSerialUnsupportedMessage,
} from '@integrations/radio-io/index.ts';
import type { PlannedStage, RadioPlanContext } from '@integrations/radio-io/types.ts';
import { planForOperation } from '@integrations/radio-io/plannedStages.ts';
import type {
  WriteVerifyCaptureResult,
  WriteVerifyPendingPayload,
  WriteVerifyResult,
} from '@integrations/radio-io/writeVerify.ts';
import {
  assembledHasM17Channels,
  assembledHasNxdnContent,
  buildRadioWriteProjection,
  contactTableWrite,
  channelsInCableWrite,
  type BuildRadioWriteProjectionContext,
} from './radioIoWriteProjection.ts';
import { isMm9pdyAtD890RadioIoProfileId } from '@core/import-export/formatProfiles.ts';
import { isAtD890Mm9pdyNxdnEnabled } from '@integrations/radio-io/radios/at-d890uv/mm9pdySettingsStore.ts';
import type { RadioWriteOrganisation } from '@integrations/radio-io/radioWriteProjection.ts';
import {
  collectDualBankDirectorySlice,
  type DualBankDirectorySlice,
  type DualBankRadioWritePrepareOptions,
} from './dualBankRadioWrite.ts';
import { startAtD890WriteTiming } from './radioIoAtD890WriteTimings.ts';
import { openWithBaudFallback } from './serialBaudFallback.ts';
import {
  declareAtD890ContactUnitsForWrite,
  prepareAtD890DigitalContactsForWrite,
  preparedContactWriteBytes,
  writePreparedAtD890DigitalContactsForWrite,
} from './radioIoAtD890DigitalContactWrite.ts';
import { dmrContactDigitalIdSet } from '@core/import-export/dmrContactBanks.ts';
import { digitalIdDatabaseCap } from '@core/import-export/profileExportLimits.ts';
import type { FormatId } from '@core/import-export/types.ts';
import type { ProjectPersistence } from '@integrations/persistence/index.ts';
import {
  resolveRadioWriteGate,
  resolveRadioWriteProdDisabledMessage,
} from './radioWriteEnvGate.ts';
import { encodeAtD890WriteImageFromDownloadCache } from '@integrations/radio-io/radios/at-d890uv/hydration.ts';
import {
  AT_D890_STUN_KILL_UNKNOWN_MESSAGE,
  AtD890uvProtocol,
} from '@integrations/radio-io/radios/at-d890uv/protocol.ts';
import { AtD890StunKillError } from '@integrations/radio-io/radios/at-d890uv/stunKillGuard.ts';
import { encodeDm32uvWriteImageFromDownloadCache } from '@integrations/radio-io/radios/dm32uv/hydration.ts';
import { Dm32uvProtocol } from '@integrations/radio-io/radios/dm32uv/protocol.ts';
import { radioFoundryCableBoardForProfileId } from '@integrations/radio-io/radios/radiofoundry/board.ts';
import { isRadioFoundryCableRadio } from '@integrations/radio-io/radios/radiofoundry/protocol.ts';
import {
  radioFoundryReviewContacts,
  radioFoundryWriteSourceFromAssembled,
  type RadioFoundryWriteSource,
} from '@integrations/radio-io/radios/radiofoundry/writeSource.ts';
import { encodeOpenGd77WriteImageFromPrior } from '@integrations/radio-io/radios/opengd77/hydration.ts';
import {
  OPENGD77_ZERO_DIRTY_SECTORS_MESSAGE,
  OpenGd77Protocol,
} from '@integrations/radio-io/radios/opengd77/protocol.ts';
import { Uv17ProProtocol } from '@integrations/radio-io/radios/uv17pro-family/protocol.ts';
import { Rt95Protocol } from '@integrations/radio-io/radios/rt95/protocol.ts';
import {
  resolveRt95SettingsPatches,
  rt95SettingsTargetForProfile,
  type Rt95RadioSettingsSnapshot,
  type Rt95SettingsOverride,
} from '@integrations/radio-io/radios/rt95/settingsFields.ts';
import { readBandlimitFromImage } from '@integrations/radio-io/radios/rt95/channelCodec.ts';
import {
  rt95ChipGuardRefusalText,
  rt95ChipGuardRetry,
  type Rt95ChipGuardResult,
} from '@integrations/radio-io/radios/rt95/modData/index.ts';
import {
  RadioClosedError,
  RadioIoError,
  RadioTimeoutError,
  type RadioRetryAdvice,
  type RadioSentState,
} from '@integrations/radio-io/kit/errors.ts';
import { atD890ReadMemory } from '@integrations/radio-io/radios/at-d890uv/connection.ts';
import { D890_MAP } from '@integrations/radio-io/radios/at-d890uv/constants.ts';
import { formatAtD890LocalInfoSerial } from '@integrations/radio-io/radios/at-d890uv/identityCheck.ts';
import {
  atD890UploadBankIntentFromOrganisation,
  alignDownAtD890Address,
  getCacheBytes,
  type AtD890DownloadCache,
} from '@integrations/radio-io/radios/at-d890uv/memory.ts';
import { decodeAtD890MasterIdName } from '@integrations/radio-io/radios/at-d890uv/masterIdCodec.ts';
import {
  atD890LanguageLockProblem,
  languageLockFromLocalInfo,
} from '@integrations/radio-io/radios/at-d890uv/settingsCodec.ts';
import {
  AT_D890_RESET_DIGITAL_PROTOCOL_ADDRESS,
  type AtD890RadioSettingsSnapshot,
  type AtD890SettingsOverride,
  type AtD890SettingsTarget,
} from '@integrations/radio-io/radios/at-d890uv/settingsFields.ts';
import type { RadioChannelDto } from '@integrations/radio-io/radioChannelDto.ts';
import {
  pushGeneralInfoWarning,
  pushGeneralWarning,
  type ExportWarning,
} from '@core/import-export/exportWarning.ts';

type RadioFoundryWritePrepared = Omit<RadioFoundryWriteSource, 'warnings'>;

export {
  isRadioSerialSupported,
  isRadioBleSupported,
  isWebSerialSupported,
  getRadioSerialUnsupportedMessage,
  getRadioBleUnsupportedMessage,
  getWebSerialUnsupportedMessage,
};

/** The format/profile pair a radio-io session needs; a build's egress row satisfies it. */
export type RadioEgressProfile = Pick<EgressPath, 'formatId' | 'profileId'>;

export function descriptorsForEgress(egress: RadioEgressProfile): RadioDescriptor[] {
  return listDescriptorsForProfile(egress.formatId, egress.profileId);
}

/** @deprecated Prefer {@link descriptorsForEgress}. */
export function descriptorsForBuild(egress: EgressPath): RadioDescriptor[] {
  return descriptorsForEgress(egress);
}

export function egressHasRadioCloneHydration(egress: EgressPath): boolean {
  return isRadioCloneHydrationBag(egress.hydration);
}

/** @deprecated Prefer {@link egressHasRadioCloneHydration}. */
export const buildHasRadioCloneHydration = egressHasRadioCloneHydration;

export function getRadioCloneHydration(egress: EgressPath): RadioCloneHydrationBag | null {
  return isRadioCloneHydrationBag(egress.hydration) ? egress.hydration : null;
}

export interface OpenRadioSessionResult {
  session: RadioSession;
  descriptor: RadioDescriptor;
}

/** Port picker result — granted during a user gesture, opened later (Write assemble path). */
export type GrantedRadioSerialPort =
  { transport: 'web'; port: SerialPortLike } | { transport: 'capacitor'; device: UsbDeviceLike };

/**
 * Request (or reuse) a serial port without opening it or running a radio handshake.
 * Call from the Write click before CPU-heavy assemble so `requestPort()` keeps user activation.
 */
export async function grantRadioSerialPortForEgress(opts?: {
  forcePortSelection?: boolean;
}): Promise<GrantedRadioSerialPort> {
  if (isCapacitorSerialSupported()) {
    const device = await requestCapacitorSerialPort();
    return { transport: 'capacitor', device };
  }
  const port = await requestWebSerialPort(opts?.forcePortSelection ?? true);
  return { transport: 'web', port };
}

/** How the operator reaches the radio: the cable or a Bluetooth link. */
export type RadioLinkKind = 'serial' | 'ble';

/** A granted link: a serial port or a Bluetooth device with the specs it was requested with. */
export type GrantedRadioLink =
  | GrantedRadioSerialPort
  | { transport: 'ble'; device: GrantedBleDevice; specs: readonly BleLinkSpec[] };

/**
 * Request (or reuse) a link without opening it. Call inside the click so the chooser keeps user activation.
 * `serial` is today's {@link grantRadioSerialPortForEgress}; `ble` asks for the descriptor's Bluetooth links.
 */
export async function grantRadioLink(
  kind: RadioLinkKind,
  descriptor: Pick<RadioDescriptor, 'bleLinks' | 'label'>,
  opts?: { forcePortSelection?: boolean },
): Promise<GrantedRadioLink> {
  if (kind === 'serial') return grantRadioSerialPortForEgress(opts);
  const specs = descriptor.bleLinks;
  if (!specs || specs.length === 0) {
    throw new Error(`${descriptor.label} has no Bluetooth link.`);
  }
  const device = isCapacitorBleSupported()
    ? await requestCapacitorBleDevice(specs)
    : await requestWebBluetoothDevice(specs);
  return { transport: 'ble', device, specs };
}

/** The backup manifest's `capturedVia` for a pipe. */
export function capturedViaForPipe(
  pipe: Pick<BytePipe, 'link'>,
): 'web-serial' | 'android-usb-serial' | 'web-bluetooth' | 'android-ble' {
  if (pipe.link?.kind === 'ble') {
    return isCapacitorBleSupported() ? 'android-ble' : 'web-bluetooth';
  }
  return isCapacitorSerialSupported() ? 'android-usb-serial' : 'web-serial';
}

/** The hydration bag's `capturedVia` for a pipe. */
export function hydrationCapturedViaForPipe(pipe: Pick<BytePipe, 'link'>): 'ble' | 'web-serial' {
  return pipe.link?.kind === 'ble' ? 'ble' : 'web-serial';
}

export function withBaudsTriedMessage(err: unknown, baudsTried: readonly number[]): Error {
  const list = baudsTried.join(', ');
  if (err instanceof Error) {
    // The stun/kill refusals are not connect failures: keep their class and wording (#1288).
    if (err instanceof AtD890StunKillError || err.message === AT_D890_STUN_KILL_UNKNOWN_MESSAGE) {
      return err;
    }
    if (err.message.includes('tried baud')) {
      return err;
    }
    const next = new Error(`${err.message} (tried baud: ${list})`);
    next.name = err.name;
    const src = err as Error & {
      code?: string;
      retry?: RadioRetryAdvice;
      sent?: RadioSentState;
      debugText?: string;
    };
    if (src.code !== undefined && !(next as { code?: string }).code) {
      (next as { code?: string }).code = src.code;
    }
    if (src.retry !== undefined) (next as { retry?: RadioRetryAdvice }).retry = src.retry;
    if (src.sent !== undefined) (next as { sent?: RadioSentState }).sent = src.sent;
    if (src.debugText !== undefined) (next as { debugText?: string }).debugText = src.debugText;
    return next;
  }
  return new Error(`Radio connect failed (tried baud: ${list})`);
}

/** Re-wrap an encode refusal as a blocked write with nothing sent and no retry. */
export function encodeRefusal(err: unknown): RadioWriteBlockedError {
  const message = err instanceof Error ? err.message : String(err);
  return new RadioWriteBlockedError(message, undefined, { retry: 'none', sent: 'nothing-sent' });
}

/**
 * A failed upload that doesn't say what the radio holds. `dataSent` is what the driver last reported
 * (`ProgressUpdate.dataSent`): `false` is certain; unset is a driver that can't tell, and counts as sent.
 */
function markUploadSentIfUnset(err: unknown, dataSent: boolean | undefined): void {
  if (err instanceof RadioIoError || err instanceof RadioWriteBlockedError) {
    if (err.sent === undefined) err.sent = dataSent === false ? 'nothing-sent' : 'may-hold-part';
  }
}

/** Open Web Serial for the first compatible descriptor (or explicit modelId). */
export async function openRadioSessionForEgress(
  egress: RadioEgressProfile,
  opts?: {
    modelId?: string;
    forcePortSelection?: boolean;
    signal?: AbortSignal;
    /** When set, skip requestPort / requestPermission — use a prior {@link grantRadioSerialPortForEgress}. */
    grantedPort?: GrantedRadioLink;
    /** Which link to open when nothing is granted yet. Default `serial`; `ble` needs the descriptor's `bleLinks`. */
    link?: RadioLinkKind;
    /**
     * Restore opens without read handshake; restoreFromBackup supplies upload handshake.
     * Write uses the read handshake so ident runs before in-session pre-write download
     * (UV-17Pro / RT95). Assemble already finished before this open (#1247).
     */
    purpose?: 'read' | 'write' | 'restore';
    /**
     * DM-32UV backup sets this so connect reads the factory sector.
     * Write and Restore leave it unset. Other radios ignore it.
     */
    captureFactorySector?: boolean;
    /**
     * The operator confirmed that the radio on this grant runs stock firmware, past the link's `writeConfirm`
     * refusal. Write and Restore over Bluetooth only.
     */
    confirmedStockFirmware?: boolean;
    /** Called with a Bluetooth grant made here, so the caller can reuse the same device even if the open fails. */
    onGrant?: (grant: GrantedRadioLink) => void;
  },
): Promise<OpenRadioSessionResult> {
  const candidates = descriptorsForEgress(egress);
  if (candidates.length === 0) {
    throw new Error(
      `No Web Serial radio adapter is registered for ${egress.formatId}/${egress.profileId}.`,
    );
  }
  const descriptor =
    (opts?.modelId ? candidates.find((d) => d.modelIds.includes(opts.modelId!)) : undefined) ??
    candidates[0]!;

  const wantsBle = opts?.grantedPort ? opts.grantedPort.transport === 'ble' : opts?.link === 'ble';
  const bleWrite = wantsBle && (opts?.purpose === 'write' || opts?.purpose === 'restore');
  const otherFirmware = otherFirmwareOffered(descriptor);
  const handshake = async (pipe: BytePipe): Promise<OpenRadioSessionResult> => {
    const radio = descriptor.protocolFactory();
    // A Bluetooth Restore that has to check the firmware first opens with the read handshake, as Write does.
    const checksFirmware = bleWrite && radio.assertBluetoothWriteFirmware !== undefined;
    await radio.connect(pipe, {
      signal: opts?.signal,
      handshake: opts?.purpose === 'restore' && !checksFirmware ? 'none' : 'read',
      ...(opts?.captureFactorySector ? { captureFactorySector: true as const } : {}),
      ...(otherFirmware.length > 0 ? { otherFirmware } : {}),
    });
    const session = createRadioSession({ descriptor, pipe, radio });
    if (checksFirmware) {
      await radio.assertBluetoothWriteFirmware!({
        profileId: egress.profileId,
        signal: opts?.signal,
        confirmedStockFirmware: opts?.confirmedStockFirmware,
      });
    }
    if (radio instanceof AtD890uvProtocol && radio.mustNotEnd()) {
      // #1288: END would clear a stun/kill flag and rewrite LocalInfo, and an unreadable LocalInfo
      // leaves the state unknown. `disconnect()` leaves without END; nothing is read or written.
      try {
        radio.assertNoStunKillFlag();
      } finally {
        await closeRadioSession(session).catch(() => undefined);
      }
    }
    return { session, descriptor };
  };

  if (wantsBle) {
    // One open, no baud ladder: a Bluetooth link has no line rate.
    const granted: Extract<GrantedRadioLink, { transport: 'ble' }> =
      opts?.grantedPort?.transport === 'ble'
        ? opts.grantedPort
        : ((await grantRadioLink('ble', descriptor)) as Extract<
            GrantedRadioLink,
            { transport: 'ble' }
          >);
    if (!opts?.grantedPort) opts?.onGrant?.(granted);
    const pipe = await openBleLink(granted.device, granted.specs).catch((err: unknown) => {
      // No link the radio could use was ever open: the error copy says "couldn't open", not "dropped".
      const name = (err as { name?: unknown } | null)?.name;
      if (name === 'RadioClosedError' || name === 'NetworkError') {
        Object.assign(err as object, { linkNeverOpened: true });
      }
      throw err;
    });
    try {
      return await handshake(pipe);
    } catch (err) {
      await pipe.close().catch(() => undefined);
      throw err;
    }
  }

  const grantedSerial =
    opts?.grantedPort && opts.grantedPort.transport !== 'ble' ? opts.grantedPort : undefined;

  const bauds = descriptor.baudRateFallback
    ? ([descriptor.baudRate, descriptor.baudRateFallback] as const)
    : ([descriptor.baudRate] as const);

  const isNative = isCapacitorSerialSupported();
  let nativeDevice: UsbDeviceLike | null = null;
  let webPort: SerialPortLike | null = null;
  if (grantedSerial) {
    if (grantedSerial.transport === 'capacitor') {
      nativeDevice = grantedSerial.device;
    } else {
      webPort = grantedSerial.port;
    }
  } else {
    nativeDevice = isNative ? await requestCapacitorSerialPort() : null;
    webPort = isNative ? null : await requestWebSerialPort(opts?.forcePortSelection ?? true);
  }

  const { result } = await openWithBaudFallback({
    bauds,
    open: async (baud) => {
      if (isNative && nativeDevice) return openCapacitorSerialPipe(nativeDevice, baud);
      if (webPort) return openWebSerialPipe(webPort, baud);
      throw new Error('No available serial transport found.');
    },
    handshake,
    mapError: withBaudsTriedMessage,
  });
  return result;
}

/** How long a Bluetooth reopen waits for the radio to restart after a Write, and how often it retries. */
export const BLE_RESTART_WAIT_MS = 20_000;
export const BLE_RESTART_RETRY_MS = 2_000;

function isRestartRetryable(err: unknown): boolean {
  if (err instanceof RadioClosedError || err instanceof RadioTimeoutError) return true;
  return (
    typeof DOMException !== 'undefined' &&
    err instanceof DOMException &&
    err.name === 'NetworkError'
  );
}

/**
 * Open a session on a link granted earlier, after the radio restarted (Check write). A serial grant opens as today.
 * A Bluetooth grant retries until the radio is back or {@link BLE_RESTART_WAIT_MS} runs out, then throws the last
 * error. Abort stops it.
 */
export async function openRadioSessionAfterRestart(
  egress: RadioEgressProfile,
  grant: GrantedRadioLink,
  opts: {
    purpose?: 'read' | 'write' | 'restore';
    onProgress?: ProgressFn;
    signal?: AbortSignal;
    confirmedStockFirmware?: boolean;
  },
): Promise<OpenRadioSessionResult> {
  const open = () =>
    openRadioSessionForEgress(egress, {
      grantedPort: grant,
      confirmedStockFirmware: opts.confirmedStockFirmware,
      purpose: opts.purpose,
      signal: opts.signal,
    });
  if (grant.transport !== 'ble') return open();
  const started = Date.now();
  const maxSeconds = BLE_RESTART_WAIT_MS / 1000;
  for (;;) {
    opts.signal?.throwIfAborted();
    try {
      return await open();
    } catch (err) {
      opts.signal?.throwIfAborted();
      const elapsed = Date.now() - started;
      if (!isRestartRetryable(err) || elapsed + BLE_RESTART_RETRY_MS > BLE_RESTART_WAIT_MS) {
        throw err;
      }
      opts.onProgress?.({
        waiting: true,
        cur: Math.min(maxSeconds, Math.round(elapsed / 1000)),
        max: maxSeconds,
        msg: 'Waiting for the radio to restart…',
      });
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          opts.signal?.removeEventListener('abort', onAbort);
          resolve();
        }, BLE_RESTART_RETRY_MS);
        const onAbort = () => {
          clearTimeout(timer);
          reject(opts.signal!.reason);
        };
        opts.signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }
}

/** @deprecated Prefer {@link openRadioSessionForEgress}. */
export async function openRadioSessionForBuild(
  egress: EgressPath,
  opts?: { modelId?: string; forcePortSelection?: boolean; signal?: AbortSignal },
): Promise<OpenRadioSessionResult> {
  return openRadioSessionForEgress(egress, opts);
}

export interface ReadRadioHydrationResult {
  hydration: RadioCloneHydrationBag;
  firmware?: string;
  channelCountOccupied: number;
}

/**
 * Download clone image and return egress hydration bag (does not mutate library).
 * Uses {@link RadioDescriptor.hydration} — no per-radio imports in this module.
 */
export async function readRadioHydrationForBuild(
  session: RadioSession,
  opts?: { onProgress?: ProgressFn; signal?: AbortSignal },
): Promise<ReadRadioHydrationResult> {
  const image = await session.radio.download({
    onProgress: opts?.onProgress,
    signal: opts?.signal,
  });
  setCachedImage(session, image);
  const firmware = session.radio.readFirmware(image);
  const channels = session.radio.decodeChannels(image);
  const occupied = channels.filter((c) => !c.empty).length;

  const modelId = session.descriptor.modelIds[0] ?? 'radio';
  const hydration = session.descriptor.hydration.extractHydration(image, {
    sourceFileName: `web-serial:${modelId}`,
    protocol: session.radio,
    capturedVia: hydrationCapturedViaForPipe(session.pipe),
  });

  return {
    hydration,
    firmware: firmware ?? hydration.retain.firmware,
    channelCountOccupied: occupied,
  };
}

/** Structured capacity info for a blocked write — lets the UI format design-exact copy (§9). */
export interface RadioWriteBlockedCapacity {
  /** Count the operator selected/enabled. */
  selected: number;
  /** The radio's hard cap for this record type. */
  max: number;
  /** Human label for the target radio, e.g. `descriptor.label`. */
  radioLabel: string;
}

/**
 * The operator cancelled at the pause before the first `W` frame (AT-D890UV settings overrides).
 * Nothing was written; release the session as a Read-only session is released.
 */
export class RadioWriteCancelledError extends Error {
  constructor(message = 'Write cancelled before anything was sent to the radio.') {
    super(message);
    this.name = 'RadioWriteCancelledError';
  }
}

/** What the app shows at the pause: the radio's identity and settings, and what will change. */
export interface AtD890PreTransmitContext {
  /** LocalInfo serial of the connected radio. */
  serial: string;
  /** Master radio ID name as the radio holds it. */
  masterIdName: string;
  /** Settings spans from the in-session read (no extra reads). */
  snapshot: AtD890RadioSettingsSnapshot;
  overrides: readonly AtD890SettingsOverride[];
  target: AtD890SettingsTarget;
  /**
   * MM9PDY with NXDN enabled on the radio and a default NXDN Digital ID: what the Write sets the
   * radio's NXDN ID to ("Base (1234)"). Unset: the radio's NXDN ID is left alone.
   */
  nxdnOwnIdLabel?: string;
  /**
   * A copy of the in-session download cache taken at the pause, before `upload()` can touch it, so
   * Review's "Save backup now" packs what the radio held. Absent for a settings-only Write, which
   * reads only the settings.
   */
  downloadCache?: AtD890DownloadCache;
}

/** RT95 settings at the pause: snapshot from the pre-write read (or settings-only read). */
export interface Rt95PreTransmitContext {
  bandlimit: number;
  snapshot: Rt95RadioSettingsSnapshot;
  overrides: readonly Rt95SettingsOverride[];
  target: ReturnType<typeof rt95SettingsTargetForProfile>;
}

export type Rt95PreTransmitResult =
  AtD890PreTransmitDecision | { decision: 'apply'; overrides: readonly Rt95SettingsOverride[] };

/** Same rules as {@link atD890PauseOutcome} for RT95 overrides. */
export function rt95PauseOutcome(
  result: Rt95PreTransmitResult | void,
  startOverrides: readonly Rt95SettingsOverride[],
): { decision: AtD890PreTransmitDecision; overrides: readonly Rt95SettingsOverride[] } {
  if (result === undefined) return { decision: 'keep', overrides: startOverrides };
  if (typeof result === 'string') return { decision: result, overrides: startOverrides };
  return { decision: result.decision, overrides: result.overrides };
}

/** `'apply'` writes the overrides, `'keep'` writes without them, `'cancel'` stops before any frame. */
export type AtD890PreTransmitDecision = 'apply' | 'keep' | 'cancel';

/**
 * What the pause may resolve with. `'apply'` writes the overrides given when the Write started;
 * the object form writes the overrides the user ended with at the pause (Review can add some, for
 * example through the step-key nudge). Both are refused before any frame if a field is unknown,
 * duplicated or out of range.
 */
export type AtD890PreTransmitResult =
  AtD890PreTransmitDecision | { decision: 'apply'; overrides: readonly AtD890SettingsOverride[] };

/** Normalise a pause result to its decision and the overrides it applies. */
export function atD890PauseOutcome(
  result: AtD890PreTransmitResult | void,
  startOverrides: readonly AtD890SettingsOverride[],
): { decision: AtD890PreTransmitDecision; overrides: readonly AtD890SettingsOverride[] } {
  if (result === undefined) return { decision: 'keep', overrides: startOverrides };
  if (typeof result === 'string') return { decision: result, overrides: startOverrides };
  return { decision: result.decision, overrides: result.overrides };
}

/** Shown once when a Write skips NXDN because the radio does not report it enabled. */
export const ATD890_NXDN_NOT_WRITTEN_NOTICE =
  'NXDN not written: this radio does not have NXDN enabled';

/** Shown when a Write replaced a non-zero Reset Digital Protocol (`+0x154`) on an NXDN-enabled radio. */
export const ATD890_RESET_PROTOCOL_OFF_NOTICE = 'Reset Digital Protocol set to Off';

/**
 * The AT-D890UV MM9PDY projection with NXDN output on. {@link prepareRadioWriteImage} builds it
 * beside the standard projection when the build has NXDN content or a default NXDN Digital ID,
 * because the radio is not read until the upload starts; the upload keeps it only if the
 * in-session read says NXDN is enabled.
 */
export interface AtD890NxdnWriteVariant {
  channelSettings?: ChannelBehaviourSummary;
  channels: readonly RadioChannelDto[];
  organisation: RadioWriteOrganisation;
  warnings: ExportWarning[];
}

export class RadioWriteBlockedError extends Error {
  /** Present when the block reason is a cardinality overage (#859 §9) — absent otherwise. */
  readonly capacity?: RadioWriteBlockedCapacity;
  retry?: RadioRetryAdvice;
  sent?: RadioSentState;

  constructor(
    message: string,
    capacity?: RadioWriteBlockedCapacity,
    advice?: { retry?: RadioRetryAdvice; sent?: RadioSentState },
  ) {
    super(message);
    this.name = 'RadioWriteBlockedError';
    this.capacity = capacity;
    if (advice?.retry !== undefined) this.retry = advice.retry;
    if (advice?.sent !== undefined) this.sent = advice.sent;
  }
}

/**
 * Assemble build → encode into hydrated image (no serial I/O).
 * Call before opening a Web Serial session on Write so the radio is not left
 * in program mode during CPU-heavy assemble (UV-5R Mini times out quickly).
 */
export async function prepareRadioWriteImage(
  build: RadioBuild,
  egress: EgressPath,
  library: LibrarySlice,
  opts?: {
    dualBank?: DualBankRadioWritePrepareOptions;
    persistence?: ProjectPersistence;
    projectId?: string;
    onProgress?: ProgressFn;
    signal?: AbortSignal;
  },
): Promise<{
  image?: MemoryMap;
  warnings: ExportWarning[];
  /** Directory / contact-slice warnings only (not the full codeplug projection). */
  contactWarnings: ExportWarning[];
  channelSettings?: ChannelBehaviourSummary;
  organisation: RadioWriteOrganisation;
  channels: readonly RadioChannelDto[];
  /** An assembled channel has an M17 mode profile. Vendor-neutral; not a radio wire field. */
  includesM17?: boolean;
  /** An assembled channel has an NXDN mode profile. Vendor-neutral; not a radio wire field. */
  includesNxdn?: boolean;
  /** An assembled channel has a P25 mode profile. */
  includesP25?: boolean;
  /** An assembled channel has a dPMR mode profile. */
  includesDpmr?: boolean;
  /** An assembled channel has a YSF mode profile. */
  includesYsf?: boolean;
  /** M17 contacts the write would store, when the radio keeps them. */
  m17ContactCount?: number;
  /** AT-D890UV MM9PDY with NXDN content or a default NXDN ID: the projection to use if the radio has NXDN enabled. */
  nxdn?: AtD890NxdnWriteVariant;
  /** DM-32 RadioFoundry: serialised codeplug and the addresses that serialiser stored. */
  radioFoundryWrite?: RadioFoundryWritePrepared;
}> {
  const descriptor = descriptorsForEgress(egress)[0];
  if (descriptor && resolveRadioWriteGate(descriptor, undefined, egress.profileId) === 'hidden') {
    throw new RadioWriteBlockedError(
      resolveRadioWriteProdDisabledMessage(egress.profileId, descriptor),
      undefined,
      {
        retry: 'none',
        sent: 'nothing-sent',
      },
    );
  }

  opts?.signal?.throwIfAborted();

  const assembled = assemble(build, library, {
    formatId: egress.formatId,
    profileId: egress.profileId,
  });

  let projectionContext: BuildRadioWriteProjectionContext | undefined;
  const projectionWarnings: ExportWarning[] = [];
  let directorySlice: DualBankDirectorySlice = { radioIds: [], digitalContacts: [] };
  if (opts?.dualBank) {
    const maxDirectoryContacts = digitalIdDatabaseCap(
      egress.formatId as FormatId,
      egress.profileId,
    );
    directorySlice =
      opts.persistence && opts.projectId
        ? await collectDualBankDirectorySlice({
            store: opts.persistence,
            projectId: opts.projectId,
            library,
            egressProfileId: egress.profileId,
            options: opts.dualBank.options,
            maxDirectoryContacts,
            // AT-D890: skip directory rows for this build's contacts, not every library contact.
            ...(isAtD890RadioIoProfileId(egress.profileId)
              ? {
                  libraryDigitalIds: dmrContactDigitalIdSet(assembled.digitalContacts),
                }
              : {}),
            warnings: projectionWarnings,
            onProgress: opts.onProgress,
            signal: opts.signal,
          })
        : { radioIds: [], digitalContacts: [] };
    projectionContext = {
      dualBank: {
        mode: opts.dualBank.mode,
        options: opts.dualBank.options,
        directorySlice,
      },
    };
  }

  const radioFoundryOptions = opts?.dualBank?.options;
  const radioFoundry = isRadioFoundryRadioIoProfileId(egress.profileId)
    ? radioFoundryWriteSourceFromAssembled(assembled, {
        board: radioFoundryCableBoardForProfileId(egress.profileId),
        codeplug: opts?.dualBank?.mode !== 'digitalIdList',
        includeLibraryContacts: radioFoundryOptions?.includeLibraryContacts ?? true,
        directoryRows: radioFoundryOptions?.includeDigitalIdDirectory
          ? directorySlice.digitalContacts
          : [],
        exportOptions: mergeExportOptions(
          build,
          egress.formatId,
          { profileId: egress.profileId },
          library,
        ),
      })
    : undefined;

  opts?.signal?.throwIfAborted();

  const projection = buildRadioWriteProjection(
    assembled,
    build,
    library,
    egress,
    projectionContext,
  );
  // The same "left out / skipped" notes a file export shows, as info: what the radio did not get.
  // With them, the build defaults in place and the channels that keep their own setting.
  const behaviour = outputReport(
    build,
    library,
    assembled,
    channelsInCableWrite(assembled, build, library, egress).map((row) => row.entity),
  );
  function choicesFor(plan: typeof projection) {
    const summary = { ...behaviour.summary, choices: [...(behaviour.summary.choices ?? [])] };
    const bySlot = new Map(plan.channels.map((row) => [row.slotIndex, row]));
    const expanded = recordExpansion(summary);
    for (const [sourceChannelId, slots] of plan.numbersBySourceChannelId) {
      if (slots.length < 2) continue;
      expanded(
        slots.flatMap((slot) => {
          const row = bySlot.get(slot);
          return row
            ? [
                {
                  sourceChannelId,
                  key: sourceChannelId + ':' + slot,
                  mode: row.mode ?? 'Channel',
                  wireName: row.wireName,
                },
              ]
            : [];
        }),
      );
    }

    return summary;
  }
  const droppedNotes = [...exportChannelEligibilityWarnings(build, library), ...behaviour.notes];
  const warnings = [
    ...projectionWarnings,
    ...reconcileNameWarnings(projection.warnings, radioFoundry?.warnings ?? []),
    ...droppedNotes,
  ];
  const contactStoreOnly = writesOnlyContactStore(egress.profileId, opts?.dualBank);
  const contactTable = contactTableWrite(egress.profileId, opts?.dualBank);
  const organisation: RadioWriteOrganisation = {
    ...projection.organisation,
    ...(contactStoreOnly ? { contactStoreOnly } : {}),
    ...(contactTable ? { contactTable } : {}),
  };
  if (radioFoundry && radioFoundryOptions) {
    const reviewed = radioFoundryReviewContacts(
      assembled,
      directorySlice.digitalContacts,
      radioFoundryOptions,
    );
    if (reviewed !== undefined) organisation.digitalContacts = reviewed;
  }
  if (build.radioTargetId === 'anytone-at-d890uv') {
    organisation.atD890ScanListTiming = resolveAtD890ScanListTiming(
      build.exportSettings,
    ).deciseconds;
  }
  let nxdn: AtD890NxdnWriteVariant | undefined;
  const contactsOnly = contactStoreOnly || contactTable === 'merge';
  // A default NXDN Digital ID alone is NXDN output too: the radio's NXDN ID is written from it.
  if (
    !contactsOnly &&
    isMm9pdyAtD890RadioIoProfileId(egress.profileId) &&
    (assembledHasNxdnContent(assembled) ||
      defaultOwnDigitalId(assembled.ownDigitalIds ?? [], 'nxdn') !== null)
  ) {
    const withNxdn = buildRadioWriteProjection(assembled, build, library, egress, {
      ...projectionContext,
      atD890Nxdn: true,
    });
    nxdn = {
      channelSettings: choicesFor(withNxdn),
      channels: withNxdn.channels,
      organisation: { ...withNxdn.organisation },
      warnings: [...projectionWarnings, ...withNxdn.warnings, ...droppedNotes],
    };
  }
  return {
    warnings,
    channelSettings: choicesFor(projection),
    // The contact encoders can leave rows out; without the codeplug that is the whole Write.
    contactWarnings:
      radioFoundry && opts?.dualBank?.mode === 'digitalIdList'
        ? [...projectionWarnings, ...radioFoundry.warnings]
        : projectionWarnings,
    organisation,
    channels: projection.channels,
    includesM17: assembledHasM17Channels(assembled),
    includesNxdn: assembled.channels.some((row) =>
      row.entity.modeProfiles.some((profile) => profile.mode === 'nxdn'),
    ),
    includesP25: assembled.channels.some((row) =>
      row.entity.modeProfiles.some((profile) => profile.mode === 'p25'),
    ),
    includesDpmr: assembled.channels.some((row) =>
      row.entity.modeProfiles.some((profile) => profile.mode === 'dpmr'),
    ),
    includesYsf: assembled.channels.some((row) =>
      row.entity.modeProfiles.some((profile) => profile.mode === 'ysf'),
    ),
    ...(radioFoundry?.m17ContactCount ? { m17ContactCount: radioFoundry.m17ContactCount } : {}),
    ...(nxdn ? { nxdn } : {}),
    ...(radioFoundry
      ? {
          radioFoundryWrite: {
            bytes: radioFoundry.bytes,
            owned: radioFoundry.owned,
            ...(radioFoundry.settings ? { settings: radioFoundry.settings } : {}),
            ...(radioFoundry.idDatabaseOnly ? { idDatabaseOnly: true } : {}),
            ...(radioFoundry.contactTable ? { contactTable: radioFoundry.contactTable } : {}),
            ...(radioFoundry.area2
              ? { area2: radioFoundry.area2, area2Owned: radioFoundry.area2Owned }
              : {}),
          },
        }
      : {}),
  };
}

/**
 * Digital contacts ticked without Codeplug, from a source the radio keeps apart from its channels:
 * the DM-32UV address book (either source), or the ID directory anywhere. Library contacts on the
 * other radios share a table that channels and RX lists point into.
 */
function writesOnlyContactStore(
  profileId: string,
  dualBank: DualBankRadioWritePrepareOptions | undefined,
): boolean {
  if (dualBank?.mode !== 'digitalIdList') return false;
  const { includeLibraryContacts, includeDigitalIdDirectory } = dualBank.options;
  if (isDm32RadioIoProfileId(profileId)) return includeLibraryContacts || includeDigitalIdDirectory;
  return includeDigitalIdDirectory && !includeLibraryContacts;
}

/** A radio with the generic hook reads and encodes itself; radio errors keep their advice, encode errors refuse. */
async function prepareWriteImageFromHook(
  session: RadioSession,
  prepared: { channels: readonly RadioChannelDto[]; organisation: RadioWriteOrganisation },
  opts: { onProgress?: ProgressFn; signal?: AbortSignal },
) {
  if (!session.radio.prepareWriteImage) return null;
  try {
    return await session.radio.prepareWriteImage(prepared, opts);
  } catch (err) {
    if (err instanceof RadioIoError) throw err;
    throw encodeRefusal(err);
  }
}

/**
 * Web Serial Write encode onto the in-session radio image (not persisted stash,
 * not a virgin 0xff map). Empty session prior → operator error after a download attempt.
 * RT95 restore reuses {@link Rt95Protocol.upload} — pre-write read lives here, not in upload().
 */
async function resolveRadioWriteImageForUpload(
  session: RadioSession,
  egress: EgressPath,
  prepared: {
    image?: MemoryMap;
    channels: readonly RadioChannelDto[];
    organisation: RadioWriteOrganisation;
    radioFoundryWrite?: RadioFoundryWritePrepared;
  },
  opts?: { onProgress?: ProgressFn; signal?: AbortSignal },
): Promise<MemoryMap> {
  if (session.radio instanceof AtD890uvProtocol) {
    let cache = session.radio.getDownloadCache();
    if (!cache || cache.blocks.size === 0) {
      await session.radio.download({
        onProgress: opts?.onProgress,
        signal: opts?.signal,
      });
      cache = session.radio.getDownloadCache();
    }
    try {
      return encodeAtD890WriteImageFromDownloadCache(
        cache,
        prepared.channels,
        prepared.organisation,
      );
    } catch (err) {
      throw encodeRefusal(err);
    }
  }
  if (session.radio instanceof OpenGd77Protocol) {
    session.radio.armWriteProjection(prepared.channels, prepared.organisation);
    let prior = session.radio.getPriorImage();
    if (!prior) {
      await session.radio.download({
        onProgress: opts?.onProgress,
        signal: opts?.signal,
        progressStage: 'Pre-write read',
      });
      prior = session.radio.getPriorImage();
    }
    try {
      return encodeOpenGd77WriteImageFromPrior(prior, prepared.channels, prepared.organisation, {
        powerSteps: session.radio.getPowerSteps(),
      });
    } catch (err) {
      throw encodeRefusal(err);
    }
  }
  if (session.radio instanceof Uv17ProProtocol) {
    const prior = await session.radio.download({
      onProgress: opts?.onProgress,
      signal: opts?.signal,
      progressStage: 'Pre-write read',
    });
    try {
      return session.radio.encodeChannels(prior, prepared.channels);
    } catch (err) {
      throw encodeRefusal(err);
    }
  }
  if (session.radio instanceof Dm32uvProtocol) {
    await session.radio.download({
      onProgress: opts?.onProgress,
      signal: opts?.signal,
      progressStage: 'Pre-write read',
    });
    try {
      return encodeDm32uvWriteImageFromDownloadCache(
        session.radio.getDownloadCache(),
        prepared.channels,
        prepared.organisation,
      );
    } catch (err) {
      throw encodeRefusal(err);
    }
  }
  if (isRadioFoundryCableRadio(session.radio)) {
    if (!prepared.radioFoundryWrite) {
      throw new RadioWriteBlockedError(
        'RadioFoundry write needs the serialised codeplug image.',
        undefined,
        {
          retry: 'none',
          sent: 'nothing-sent',
        },
      );
    }
    session.radio.armWriteSource({ ...prepared.radioFoundryWrite, warnings: [] });
    if (!session.radio.hasReadImage() || !session.radio.hasDirectoryImage()) {
      await session.radio.download({
        onProgress: opts?.onProgress,
        signal: opts?.signal,
        progressStage: 'Pre-write read',
      });
    }
    await session.radio.refreshSettingsForWrite(opts?.signal);
    return session.radio.overlayWriteImage();
  }
  if (session.radio instanceof Rt95Protocol) {
    const prior = await session.radio.download({
      onProgress: opts?.onProgress,
      signal: opts?.signal,
      progressStage: 'Pre-write read',
    });
    if (session.radio.getModDataIntent()) {
      // MM9PDY: refuse a 16 KiB chip (or an unreadable one) before the pause and before any W.
      const guard = await session.radio.probeChipGuard();
      if (!guard.ok) {
        throw new RadioWriteBlockedError(rt95ChipGuardRefusalText(guard.reason), undefined, {
          retry: rt95ChipGuardRetry(guard.reason),
          sent: 'nothing-sent',
        });
      }
    }
    try {
      return session.radio.encodeChannels(prior, prepared.channels);
    } catch (err) {
      throw encodeRefusal(err);
    }
  }
  if (!prepared.image) {
    throw new RadioWriteBlockedError(
      isAtD890RadioIoProfileId(egress.profileId)
        ? 'Read this radio in the current session before Write. The AT-D890UV write encode needs the in-session download cache as its prior — it will not fall back to a blank 0xff image.'
        : 'Missing radio clone write image.',
    );
  }
  return prepared.image;
}

export function openGd77WriteWarnings(session: RadioSession): ExportWarning[] {
  if (!(session.radio instanceof OpenGd77Protocol)) return [];
  const warnings: ExportWarning[] = [];
  if (
    session.radio.getLastDirtySectorCount() === 0 &&
    !session.radio.wasLastUploadContactStoreOnly()
  ) {
    pushGeneralInfoWarning(warnings, OPENGD77_ZERO_DIRTY_SECTORS_MESSAGE, 'Radio settings');
  }
  for (const userDb of session.radio.getLastUserDatabaseWarnings()) {
    pushGeneralWarning(warnings, userDb, 'Contacts and directories');
  }
  return warnings;
}

/**
 * What the Write dialog says about a codeplug before anything is read: the note about MM9PDY channel
 * positions (#1383), and whether the build has DMR talk groups or contacts. `null` for other radios.
 * Runs the same assemble + Write projection as Write, without contacts or a session.
 */
export function codeplugNotesForWrite(
  build: RadioBuild,
  egress: EgressPath,
  library: LibrarySlice,
): { channelLocation: string | null; contacts: 'some' | 'none' } | null {
  if (!isAtD890RadioIoProfileId(egress.profileId) && !isDm32RadioIoProfileId(egress.profileId)) {
    return null;
  }
  const assembled = assemble(build, library, {
    formatId: egress.formatId,
    profileId: egress.profileId,
  });
  const projection = buildRadioWriteProjection(assembled, build, library, egress);
  return {
    channelLocation: channelLocationWriteRadioNote(
      build.radioTargetId,
      projection.channelLocations,
    ),
    // On the AT-D890UV `talkGroups` is the whole Contacts list (DMR only), the library's contacts included.
    contacts: projection.organisation.talkGroups?.length ? 'some' : 'none',
  };
}

/**
 * Assemble build → overlay onto this PROGRAM session → upload.
 */
export async function writeBuildToRadio(
  session: RadioSession,
  build: RadioBuild,
  egress: EgressPath,
  library: LibrarySlice,
  opts?: { onProgress?: ProgressFn; signal?: AbortSignal },
): Promise<{ warnings: ExportWarning[] }> {
  const hydration = getRadioCloneHydration(egress);
  const prepared = await prepareRadioWriteImage(build, egress, library);
  session.descriptor.hydration.seedProtocolForUpload?.(
    session.radio,
    hydration ?? undefined,
    prepared.organisation,
    prepared.channels,
  );
  const image = await resolveRadioWriteImageForUpload(session, egress, prepared, opts);
  setCachedImage(session, image);
  // Pack and validate the contacts before the first W: nothing below can then fail for a reason
  // known up front, which would leave a half-written session (#1406).
  const isD890 = isAtD890RadioIoProfileId(egress.profileId);
  const contactWrite = isD890
    ? prepareAtD890DigitalContactsForWrite(
        prepared.organisation.digitalContacts,
        prepared.organisation.idDatabaseFields,
      )
    : undefined;
  declareAtD890ContactUnitsForWrite(session, contactWrite);
  await session.radio.upload(image, {
    onProgress: opts?.onProgress,
    signal: opts?.signal,
  });
  if (isD890) {
    await writePreparedAtD890DigitalContactsForWrite(session, contactWrite, opts);
  }
  return { warnings: [...prepared.warnings, ...openGd77WriteWarnings(session)] };
}

/** What Studio knows about the connected radio at the pause before transmit. */
export type RadioWriteIdentity = import('@integrations/radio-io/types.ts').RadioPreflightIdentity;

/**
 * Passed to `beforeTransmit` once the in-session read is done and nothing has been sent. Radio
 * neutral: radios that need more (the AT-D890UV settings overrides, PR 1 of #1393) extend it.
 */
export interface BeforeTransmitContext {
  identity: RadioWriteIdentity;
  /** Channels in the Write projection. */
  channelCount: number;
  /** The channels this Write will send, when that differs from the prepared ones (NXDN gate). */
  channels?: readonly RadioChannelDto[];
  /** The write plan sized from the session (after the in-session read). */
  plan?: PlannedStage[];
  /**
   * True when this radio reads inside `upload()` rather than before it, so the pause has only the
   * ident (Review says "Studio reads the rest while writing").
   */
  identityOnly: boolean;
  /** AT-D890UV only: the settings spans from the in-session read, for Review and the fleet choice. */
  atD890?: AtD890PreTransmitContext;
  /** RT95 MM9PDY only: the chip-size check that passed before the pause (a failure never reaches it). */
  rt95?: { chipGuard: Rt95ChipGuardResult };
  /** RT95: settings snapshot and overrides for Review and the fleet choice. */
  rt95Settings?: Rt95PreTransmitContext;
  /** What the Write does to the radio's own contact list, when it keeps that list. */
  contactList?: ContactListOutcome;
  /** Radio-derived warnings known at the pause (NXDN gate, reset protocol, …). */
  radioWarnings?: ExportWarning[];
}

/** Whether `resolveRadioWriteImageForUpload` reads the radio itself (every protocol but the generic path). */
export function writeReadsBeforeTransmit(session: RadioSession): boolean {
  const radio = session.radio;
  return (
    typeof radio.prepareWriteImage === 'function' ||
    radio instanceof AtD890uvProtocol ||
    radio instanceof OpenGd77Protocol ||
    radio instanceof Uv17ProProtocol ||
    radio instanceof Dm32uvProtocol ||
    isRadioFoundryCableRadio(radio) ||
    radio instanceof Rt95Protocol
  );
}

/** Identity from what the session already read; never sends a frame. */
export function radioWriteIdentityFromSession(session: RadioSession): RadioWriteIdentity {
  const identity: RadioWriteIdentity = { model: session.descriptor.label };
  if (session.radio instanceof AtD890uvProtocol) {
    const cache = session.radio.getDownloadCache();
    const serial = cache
      ? formatAtD890LocalInfoSerial(
          getCacheBytes(cache, D890_MAP.LocalInfo, D890_MAP.LocalInfoLength),
        )
      : '';
    if (serial) identity.serial = serial;
    if (cache?.firmware) identity.firmware = cache.firmware;
  }
  if (isRadioFoundryCableRadio(session.radio)) {
    const summary = summariseRadioFoundryBuild(session.radio.firmwareVersion());
    identity.firmware = summary.label;
    if (summary.notes.length > 0) identity.firmwareNotes = summary.notes;
  }
  return identity;
}

/** Context for the pause, built from the in-session download cache: no extra reads. */
function buildAtD890PreTransmitContext(
  radio: AtD890uvProtocol,
  organisation: RadioWriteOrganisation,
): AtD890PreTransmitContext {
  const cache = radio.getDownloadCache() ?? { blocks: new Map<number, Uint8Array>() };
  const localInfo = getCacheBytes(cache, D890_MAP.LocalInfo, D890_MAP.LocalInfoLength);
  const masterId = getCacheBytes(cache, D890_MAP.MasterIdData, D890_MAP.MasterIdLength);
  return {
    serial: formatAtD890LocalInfoSerial(localInfo),
    masterIdName: decodeAtD890MasterIdName(masterId),
    snapshot: {
      localInfo,
      main: getCacheBytes(
        cache,
        D890_MAP.OptionalSettingsMain,
        D890_MAP.OptionalSettingsMainLength,
      ),
      ext: getCacheBytes(cache, D890_MAP.OptionalSettingsExt, D890_MAP.OptionalSettingsExtLength),
      masterId,
      bandCode: radio.getIdentBandCode(),
    },
    overrides: organisation.atD890SettingsOverrides ?? [],
    target: organisation.atD890SettingsTarget ?? 'stock',
    ...(organisation.atD890SettingsTarget === 'mm9pdy' &&
    organisation.nxdnOwnId !== undefined &&
    organisation.nxdnOwnIdLabel !== undefined
      ? { nxdnOwnIdLabel: organisation.nxdnOwnIdLabel }
      : {}),
    downloadCache: {
      ...(cache.firmware !== undefined ? { firmware: cache.firmware } : {}),
      ...(cache.modelString !== undefined ? { modelString: cache.modelString } : {}),
      blocks: new Map([...cache.blocks].map(([addr, data]) => [addr, data.slice()])),
    },
  };
}

function buildRt95PreTransmitContext(
  image: MemoryMap,
  overrides: readonly Rt95SettingsOverride[],
  profileId: string,
): Rt95PreTransmitContext {
  const bandlimit = readBandlimitFromImage(image);
  return {
    bandlimit,
    snapshot: { image: image.bytes.slice(), bandlimit },
    overrides,
    target: rt95SettingsTargetForProfile(profileId),
  };
}

/** Upload a prepared clone image after {@link prepareRadioWriteImage} and session connect. */
export async function uploadPreparedRadioWrite(
  session: RadioSession,
  egress: EgressPath,
  image: MemoryMap | undefined,
  opts?: {
    onProgress?: ProgressFn;
    signal?: AbortSignal;
    organisation?: RadioWriteOrganisation;
    channels?: readonly RadioChannelDto[];
    /** Parts being written, to size the plan handed to `beforeTransmit`. */
    parts?: RadioPlanContext['parts'];
    /**
     * Pause point (#1393): called after the in-session read and before the first frame is sent
     * (`session.radio.upload`). Resolve to transmit; reject to stop (nothing is sent). Omitted:
     * the path is unchanged. On the AT-D890UV the callback may resolve `'apply'` (write the session
     * settings overrides), `'keep'` or nothing (write without them), or `'cancel'` (stop).
     */
    beforeTransmit?: (
      ctx: BeforeTransmitContext,
    ) => Promise<void | AtD890PreTransmitResult | Rt95PreTransmitResult>;
    /** AT-D890UV session settings overrides. Empty or unset: today's Write, byte for byte. */
    settingsOverrides?: readonly AtD890SettingsOverride[];
    /** RT95 session settings overrides. Empty or unset: settings bytes stay as the pre-write read. */
    rt95SettingsOverrides?: readonly Rt95SettingsOverride[];
    /**
     * AT-D890UV MM9PDY: the projection with NXDN on, from {@link prepareRadioWriteImage}. Used only
     * when the in-session read says the radio has NXDN enabled; otherwise `channels` and
     * `organisation` are written and `warnings` gains one notice.
     */
    nxdn?: AtD890NxdnWriteVariant;
    /** DM-32 RadioFoundry serialised image from {@link prepareRadioWriteImage}. */
    radioFoundryWrite?: RadioFoundryWritePrepared;
    /** Warnings of the standard projection, used with `nxdn` to build the Write's warning list. */
    warnings?: readonly ExportWarning[];
  },
): Promise<{
  writeVerifyPending?: WriteVerifyCaptureResult;
  /** What was done to the radio's own contact list, when the Write kept it. */
  contactList?: ContactListOutcome;
  warnings?: ExportWarning[];
  /** The projection warnings that apply to what was sent; set only when `opts.nxdn` was given. */
  projectionWarnings?: ExportWarning[];
  channelSettings?: ChannelBehaviourSummary;
  /** The channels sent; set only when `opts.nxdn` was given. */
  channels?: readonly RadioChannelDto[];
  /** AT-D890UV: the `[d890-write-timing]` console line (#1406), for the Done step's copy button. */
  timings?: string;
}> {
  // Defence behind the hidden UI: a Bluetooth link whose spec hides Write on prod refuses here.
  if (
    session.pipe.link?.kind === 'ble' &&
    resolveRadioWriteGate(
      session.descriptor,
      undefined,
      egress.profileId,
      undefined,
      session.pipe.link.spec,
    ) === 'hidden'
  ) {
    throw new RadioWriteBlockedError(
      resolveRadioWriteProdDisabledMessage(egress.profileId, session.descriptor),
      undefined,
      { retry: 'none', sent: 'nothing-sent' },
    );
  }
  // Per-stage timings with frame counts; the Review pause is excluded (#1406).
  const timing = startAtD890WriteTiming(session, opts?.onProgress);
  const onProgress = timing ? timing.timeline.onProgress : opts?.onProgress;
  let nxdnOutcome:
    | {
        channelSettings?: ChannelBehaviourSummary;
        channels: readonly RadioChannelDto[];
        warnings: ExportWarning[];
      }
    | undefined;
  try {
    // AT-D890UV MM9PDY: the NXDN gate is the radio's own settings-store record, so it is decided
    // here, from the in-session read, before anything is seeded, reviewed or sent.
    let resetProtocolReplaced = false;
    if (
      session.radio instanceof AtD890uvProtocol &&
      !opts?.organisation?.contactStoreOnly &&
      opts?.organisation?.contactTable !== 'merge' &&
      (opts?.nxdn || isMm9pdyAtD890RadioIoProfileId(egress.profileId))
    ) {
      let cache = session.radio.getDownloadCache();
      if (!cache || cache.blocks.size === 0) {
        await session.radio.download({ onProgress, signal: opts?.signal });
        cache = session.radio.getDownloadCache();
      }
      const nxdnEnabled = isAtD890Mm9pdyNxdnEnabled(cache);
      if (opts?.nxdn) {
        if (nxdnEnabled) {
          nxdnOutcome = {
            channelSettings: opts.nxdn.channelSettings,
            channels: opts.nxdn.channels,
            warnings: opts.nxdn.warnings,
          };
          opts = { ...opts, channels: opts.nxdn.channels, organisation: opts.nxdn.organisation };
        } else {
          const notice: ExportWarning[] = [];
          pushGeneralWarning(notice, ATD890_NXDN_NOT_WRITTEN_NOTICE, 'Channel modes');
          nxdnOutcome = {
            channels: opts.channels ?? [],
            warnings: [...(opts.warnings ?? []), ...notice],
          };
        }
      }
      // Same gate: on an NXDN-enabled MM9PDY radio the firmware applies +0x154 to the protocol at
      // every boot, so the Write sets it to Off. Any other radio keeps it as read.
      if (nxdnEnabled && isMm9pdyAtD890RadioIoProfileId(egress.profileId) && cache) {
        opts = {
          ...opts,
          organisation: { ...(opts?.organisation ?? {}), atD890ResetDigitalProtocolOff: true },
        };
        // Say so only when the in-session read holds the byte and it is non-zero.
        resetProtocolReplaced =
          cache.blocks.has(alignDownAtD890Address(AT_D890_RESET_DIGITAL_PROTOCOL_ADDRESS)) &&
          getCacheBytes(cache, AT_D890_RESET_DIGITAL_PROTOCOL_ADDRESS, 1)[0] !== 0;
      }
    }
    const hydration = getRadioCloneHydration(egress);
    const rt95Overrides = opts?.rt95SettingsOverrides ?? [];
    let effectiveRt95Overrides = rt95Overrides;
    session.descriptor.hydration.seedProtocolForUpload?.(
      session.radio,
      hydration ?? undefined,
      {
        ...(opts?.organisation ?? {}),
        ...(rt95Overrides.length > 0 ? { rt95SettingsOverrides: rt95Overrides } : {}),
      },
      opts?.channels,
    );
    const hooked = await prepareWriteImageFromHook(
      session,
      { channels: opts?.channels ?? [], organisation: opts?.organisation ?? {} },
      { onProgress, signal: opts?.signal },
    );
    const resolved = hooked
      ? hooked.image
      : await resolveRadioWriteImageForUpload(
          session,
          egress,
          {
            image,
            channels: opts?.channels ?? [],
            organisation: opts?.organisation ?? {},
            ...(opts?.radioFoundryWrite ? { radioFoundryWrite: opts.radioFoundryWrite } : {}),
          },
          { ...opts, onProgress },
        );
    setCachedImage(session, resolved);
    if (
      session.radio instanceof Rt95Protocol &&
      isRt95RadioIoProfileId(egress.profileId) &&
      rt95Overrides.length > 0
    ) {
      resolveRt95SettingsPatches(rt95Overrides, rt95SettingsTargetForProfile(egress.profileId), {
        existingPasswordDigits: session.radio.rt95PasswordDigitsFromPrePauseImage(resolved),
      });
    }
    // A flagged radio is refused at open; this is the backstop before the pause and any frame.
    if (session.radio instanceof AtD890uvProtocol) session.radio.assertNoStunKillFlag();
    const overrides = opts?.settingsOverrides ?? [];
    const isAtD890 = session.radio instanceof AtD890uvProtocol;
    const withOverrides: RadioWriteOrganisation = {
      ...(opts?.organisation ?? {}),
      ...(overrides.length > 0 ? { atD890SettingsOverrides: overrides } : {}),
    };
    if (isAtD890 && overrides.length > 0) {
      // Resolve now so a refused override (unknown field, duplicate, out of range) fails before the
      // pause and before any frame.
      atD890UploadBankIntentFromOrganisation(withOverrides, opts?.channels);
    }
    // Pack and validate the contacts before the pause and before the first W (#1406).
    const isD890 = isAtD890RadioIoProfileId(egress.profileId);
    const contactWrite = isD890
      ? prepareAtD890DigitalContactsForWrite(
          opts?.organisation?.digitalContacts,
          opts?.organisation?.idDatabaseFields,
        )
      : undefined;
    const aprsFindings = isRadioFoundryCableRadio(session.radio)
      ? session.radio.aprsWriteFindings()
      : [];
    const radioWarnings: ExportWarning[] = [...aprsFindings];
    if (hooked) radioWarnings.push(...hooked.findings);
    if (nxdnOutcome) {
      for (const w of nxdnOutcome.warnings) {
        if (w.kind === 'general' && w.message === ATD890_NXDN_NOT_WRITTEN_NOTICE) {
          radioWarnings.push(w);
        }
      }
    }
    if (resetProtocolReplaced) {
      pushGeneralInfoWarning(radioWarnings, ATD890_RESET_PROTOCOL_OFF_NOTICE, 'Radio settings');
    }
    const contactList = session.radio.contactOutcome?.() ?? undefined;
    if (!opts?.beforeTransmit && contactList && losesContacts(contactList)) {
      throw new RadioWriteBlockedError(
        'This Write would remove contacts from the radio or leave some out, and nobody was asked. Nothing was sent.',
        undefined,
        { retry: 'none', sent: 'nothing-sent' },
      );
    }
    if (opts?.beforeTransmit) {
      timing?.timeline.markPauseStart();
      const result = await opts.beforeTransmit({
        identity: radioWriteIdentityFromSession(session),
        channelCount: opts.channels?.length ?? 0,
        identityOnly: !writeReadsBeforeTransmit(session),
        ...(nxdnOutcome ? { channels: nxdnOutcome.channels } : {}),
        plan: planForOperation(session.descriptor, 'write', {
          prepared: {
            channels: opts.channels ?? [],
            organisation: opts.organisation ?? {},
            ...(contactWrite
              ? { digitalContactBytes: preparedContactWriteBytes(contactWrite) }
              : {}),
          },
          session,
          ...(opts.parts ? { parts: opts.parts } : {}),
        }),
        ...(session.radio instanceof AtD890uvProtocol
          ? { atD890: buildAtD890PreTransmitContext(session.radio, withOverrides) }
          : {}),
        ...(session.radio instanceof Rt95Protocol && session.radio.getLastChipGuard()
          ? { rt95: { chipGuard: session.radio.getLastChipGuard()! } }
          : {}),
        ...(session.radio instanceof Rt95Protocol && rt95Overrides.length > 0
          ? {
              rt95Settings: buildRt95PreTransmitContext(resolved, rt95Overrides, egress.profileId),
            }
          : {}),
        ...(contactList ? { contactList } : {}),
        ...(radioWarnings.length > 0 ? { radioWarnings } : {}),
      });
      timing?.timeline.markPauseEnd();
      const outcome = atD890PauseOutcome(result as AtD890PreTransmitResult | void, overrides);
      if (outcome.decision === 'cancel') throw new RadioWriteCancelledError();
      if (session.radio instanceof Rt95Protocol && rt95Overrides.length > 0) {
        const rt95Outcome = rt95PauseOutcome(result as Rt95PreTransmitResult | void, rt95Overrides);
        if (rt95Outcome.decision === 'cancel') throw new RadioWriteCancelledError();
        effectiveRt95Overrides = rt95Outcome.decision === 'apply' ? rt95Outcome.overrides : [];
      }
      if (outcome.decision === 'apply' && isAtD890 && outcome.overrides.length > 0) {
        const chosen: RadioWriteOrganisation = {
          ...(opts?.organisation ?? {}),
          atD890SettingsOverrides: outcome.overrides,
        };
        // The radio re-forces its language from LocalInfo at every load: refuse one its region forbids.
        const languageCache = session.radio.getDownloadCache();
        // Fail closed: a language change with no LocalInfo in the cache cannot be checked against the lock.
        if (
          outcome.overrides.some((o) => o.fieldId === 'language') &&
          !languageCache?.blocks.has(alignDownAtD890Address(D890_MAP.LocalInfo))
        ) {
          throw new RadioWriteBlockedError(
            "Studio can't check this radio's language lock because its LocalInfo was not read; the Language change was not written.",
            undefined,
            { retry: 'none', sent: 'nothing-sent' },
          );
        }
        const languageProblem = atD890LanguageLockProblem(
          outcome.overrides,
          languageLockFromLocalInfo(
            getCacheBytes(
              languageCache ?? { blocks: new Map<number, Uint8Array>() },
              D890_MAP.LocalInfo,
              D890_MAP.LocalInfoLength,
            ),
          ),
        );
        if (languageProblem) {
          throw new RadioWriteBlockedError(languageProblem, undefined, {
            retry: 'none',
            sent: 'nothing-sent',
          });
        }
        // Resolve again: the overrides may have changed at the pause. Refused ones fail here, before upload.
        atD890UploadBankIntentFromOrganisation(chosen, opts?.channels);
        session.descriptor.hydration.seedProtocolForUpload?.(
          session.radio,
          hydration ?? undefined,
          chosen,
          opts?.channels,
        );
      }
    }
    if (session.radio instanceof Rt95Protocol) {
      session.descriptor.hydration.seedProtocolForUpload?.(
        session.radio,
        hydration ?? undefined,
        {
          ...(opts?.organisation ?? {}),
          ...(effectiveRt95Overrides.length > 0
            ? { rt95SettingsOverrides: effectiveRt95Overrides }
            : {}),
        },
        opts?.channels,
      );
    }
    declareAtD890ContactUnitsForWrite(session, contactWrite);
    let dataSent: boolean | undefined;
    try {
      await session.radio.upload(resolved, {
        onProgress: (p) => {
          dataSent = p.dataSent ?? dataSent;
          onProgress?.(p);
        },
        signal: opts?.signal,
      });
      if (isD890) {
        await writePreparedAtD890DigitalContactsForWrite(session, contactWrite, {
          ...opts,
          onProgress,
        });
      }
    } catch (uploadErr) {
      markUploadSentIfUnset(uploadErr, dataSent);
      throw uploadErr;
    }
    const captured = session.descriptor.writeVerify?.captureAfterUpload(session);
    const warnings = [...openGd77WriteWarnings(session), ...aprsFindings];
    if (resetProtocolReplaced)
      pushGeneralInfoWarning(warnings, ATD890_RESET_PROTOCOL_OFF_NOTICE, 'Radio settings');
    const timings = timing?.finish({
      profileId: egress.profileId,
      contacts: opts?.organisation?.digitalContacts?.length ?? 0,
    });
    return {
      ...(captured ? { writeVerifyPending: captured } : {}),
      ...(contactList ? { contactList } : {}),
      ...(warnings.length ? { warnings } : {}),
      ...(nxdnOutcome
        ? {
            ...(nxdnOutcome.channelSettings && { channelSettings: nxdnOutcome.channelSettings }),
            projectionWarnings: nxdnOutcome.warnings,
            channels: nxdnOutcome.channels,
          }
        : {}),
      ...(timings ? { timings } : {}),
    };
  } catch (err) {
    // A failed or cancelled Write keeps its partial timings in the console (#1406).
    timing?.finish({
      profileId: egress.profileId,
      contacts: opts?.organisation?.digitalContacts?.length ?? 0,
      outcome:
        err instanceof RadioWriteCancelledError || opts?.signal?.aborted ? 'aborted' : 'failed',
    });
    throw err;
  }
}

/** Cross-session write verify — delegates to descriptor {@link WriteVerifyHooks}. */
export async function verifyRadioWrite(
  session: RadioSession,
  pending: WriteVerifyPendingPayload,
  opts?: { onProgress?: ProgressFn; signal?: AbortSignal },
): Promise<WriteVerifyResult> {
  const hooks = session.descriptor.writeVerify;
  if (!hooks) {
    throw new Error(`Write verify is not supported for ${session.descriptor.label}.`);
  }
  return hooks.runVerify(session, pending, opts);
}

export async function closeRadioSession(session: RadioSession): Promise<void> {
  try {
    await session.radio.disconnect();
  } finally {
    await session.pipe.close();
  }
}

/** Read LocalInfo serial from a connected AT-D890UV session (Restore identity vs zip). */
export async function readAtD890ConnectedRadioIdentity(
  session: RadioSession,
  opts?: { signal?: AbortSignal },
): Promise<{ serial: string; localInfo: Uint8Array }> {
  if (!(session.radio instanceof AtD890uvProtocol)) {
    throw new Error('Connected radio is not an AT-D890UV protocol instance.');
  }
  const raw = await atD890ReadMemory(
    session.pipe,
    D890_MAP.LocalInfo,
    D890_MAP.LocalInfoLength,
    opts?.signal,
    session.radio.getNegotiatedReadBlockSize(),
  );
  return { serial: formatAtD890LocalInfoSerial(raw), localInfo: raw };
}
