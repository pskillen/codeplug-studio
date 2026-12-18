/**
 * The UV-5R Mini debug page's full clone read, over Web Serial in a browser or the USB-serial plugin in the Android app,
 * or over the Mini's Bluetooth link (Web Bluetooth, or the app's Bluetooth plugin).
 * The port goes through the flasher's seam (`grantFirmwareLinkPort` / `openFirmwareLinkPipe`) with the radio report
 * read's link, so both platforms open it as the codeplug session and the report read do: 115200 baud, 8N1, DTR and RTS
 * raised after the open, and when the handshake gets no answer at 115200, once more at 38400. A Bluetooth grant goes
 * through the codeplug session's `grantRadioLink('ble', …)` and opens once with `openBleLink` (no baud ladder). The read
 * itself is the integration's read-only session (its sender refuses anything but the handshake, `R` and `E`). Always
 * closes.
 *
 * Developer mode also offers the Bluetooth write probe ({@link probeUv5rMiniBluetoothWrite}): one 128-byte `W` of the
 * bytes just read, through the probe's own allow-list. This module is the only app code that may reach it.
 */

import {
  openUv5rMiniDebugSession,
  type Uv5rMiniFullRead,
} from '@integrations/radio-io/radios/uv5r-mini/debugRead/index.ts';
import {
  runUv5rMiniBleProbe,
  type Uv5rMiniBleProbeResult,
} from '@integrations/radio-io/radios/uv5r-mini/bleProbe/runProbe.ts';
import {
  UV5R_MINI_BAUD_RATE,
  UV5R_MINI_BAUD_RATE_FALLBACK,
} from '@integrations/radio-io/radios/uv5r-mini/constants.ts';
import { UV5RMINI_RADIO_REPORT_LINK } from '@integrations/radio-io/radios/uv5r-mini/radioReportRead.ts';
import type { RadioBackupCapturedVia } from '@integrations/radio-io/backup/types.ts';
import {
  isCapacitorBleSupported,
  openBleLink,
  UV5R_MINI_DESCRIPTOR,
} from '@integrations/radio-io/index.ts';
import type { BytePipe, ProgressFn } from '@integrations/radio-io/types.ts';

import {
  closeUnopenedFirmwarePort,
  grantFirmwareLinkPort,
  isCapacitorFirmwarePort,
  openFirmwareLinkPipe,
  type FirmwarePort,
} from './firmwarePort.ts';
import { grantRadioLink, type GrantedRadioLink, type RadioLinkKind } from './radioIoSession.ts';
import { openWithBaudFallback } from './serialBaudFallback.ts';

/** A granted Bluetooth device with the Mini's link specs. */
export type Uv5rMiniBleGrant = Extract<GrantedRadioLink, { transport: 'ble' }>;

/** What the debug read runs over: the cable's port, or a Bluetooth grant. */
export type Uv5rMiniDebugGrant = FirmwarePort | Uv5rMiniBleGrant;

/** The probe's result: ACK time, the 128 bytes before and after, and whether they match. */
export type Uv5rMiniBluetoothProbeResult = Uv5rMiniBleProbeResult;

/** Tests only: open a Bluetooth grant on something other than the real backends. */
export type Uv5rMiniOpenBle = (
  grant: Uv5rMiniBleGrant,
  opts: { interChunkDelayMs?: number },
) => Promise<BytePipe>;

export function isUv5rMiniBleGrant(grant: Uv5rMiniDebugGrant): grant is Uv5rMiniBleGrant {
  return (
    grant != null && typeof grant === 'object' && 'transport' in grant && grant.transport === 'ble'
  );
}

/** The capture's `capturedVia` for a grant. */
export function uv5rMiniDebugCapturedVia(grant: Uv5rMiniDebugGrant): RadioBackupCapturedVia {
  if (isUv5rMiniBleGrant(grant)) return isCapacitorBleSupported() ? 'android-ble' : 'web-bluetooth';
  return isCapacitorFirmwarePort(grant) ? 'android-usb-serial' : 'web-serial';
}

const openBleGrant: Uv5rMiniOpenBle = (grant, opts) =>
  openBleLink(grant.device, grant.specs, { interChunkDelayMs: opts.interChunkDelayMs });

/**
 * Pick the Mini's cable (CH340): Web Serial's picker, or in the Android app the one attached device matching it. Call
 * from a user gesture.
 */
export async function grantUv5rMiniDebugPort(): Promise<FirmwarePort> {
  return grantFirmwareLinkPort(UV5RMINI_RADIO_REPORT_LINK);
}

/**
 * Grant the link the operator chose, inside the click: `serial` is {@link grantUv5rMiniDebugPort}; `ble` asks for the
 * Mini's Bluetooth link through the codeplug session's chooser.
 */
export async function grantUv5rMiniDebugLink(kind: RadioLinkKind): Promise<Uv5rMiniDebugGrant> {
  if (kind === 'serial') return grantUv5rMiniDebugPort();
  return (await grantRadioLink('ble', UV5R_MINI_DESCRIPTOR)) as Uv5rMiniBleGrant;
}

export async function runUv5rMiniDebugFullRead(input: {
  /** The cable's port or a Bluetooth grant ({@link grantUv5rMiniDebugLink}). */
  port: Uv5rMiniDebugGrant;
  onProgress?: ProgressFn;
  signal?: AbortSignal;
  /** Bluetooth only: the gap between written chunks, overriding the link's. */
  interChunkDelayMs?: number;
  /** Tests only: scale the handshake's settle delays. */
  settleScale?: number;
  /** Tests only: open a pipe at a rate instead of the granted port. */
  open?: (baud: number) => Promise<BytePipe>;
  /** Tests only: open a Bluetooth grant. */
  openBle?: Uv5rMiniOpenBle;
}): Promise<Uv5rMiniFullRead> {
  const { port, onProgress, signal, settleScale } = input;
  if (isUv5rMiniBleGrant(port)) {
    return runBleFullRead({ ...input, grant: port });
  }
  const open =
    input.open ?? ((baud: number) => openFirmwareLinkPipe(port, baud, UV5RMINI_RADIO_REPORT_LINK));
  let pipe: BytePipe | null = null;
  try {
    onProgress?.({ cur: 0, max: 0, msg: 'Handshaking with the radio…', stage: 'Connect' });
    const opened = await openWithBaudFallback({
      bauds: [UV5R_MINI_BAUD_RATE, UV5R_MINI_BAUD_RATE_FALLBACK],
      open,
      handshake: (p) => openUv5rMiniDebugSession(p, { signal, settleScale }),
    });
    pipe = opened.pipe;
    const session = opened.result;
    const read = await session.readAll({ onProgress, signal });
    onProgress?.({ cur: 0, max: 0, msg: 'Ending the session…', stage: 'Finishing' });
    await session.end().catch(() => undefined);
    return read;
  } finally {
    try {
      await (pipe ? pipe.close() : closeUnopenedFirmwarePort(port));
    } catch {
      /* closing is best effort; the port may never have opened */
    }
  }
}

/** The Bluetooth arm: one open, one handshake, no baud ladder. Always closes. */
async function runBleFullRead(input: {
  grant: Uv5rMiniBleGrant;
  onProgress?: ProgressFn;
  signal?: AbortSignal;
  interChunkDelayMs?: number;
  settleScale?: number;
  openBle?: Uv5rMiniOpenBle;
}): Promise<Uv5rMiniFullRead> {
  const { grant, onProgress, signal, settleScale } = input;
  onProgress?.({ cur: 0, max: 0, msg: 'Connecting over Bluetooth…', stage: 'Connect' });
  const pipe = await (input.openBle ?? openBleGrant)(grant, {
    interChunkDelayMs: input.interChunkDelayMs,
  });
  try {
    onProgress?.({ cur: 0, max: 0, msg: 'Handshaking with the radio…', stage: 'Connect' });
    const session = await openUv5rMiniDebugSession(pipe, { signal, settleScale });
    const read = await session.readAll({ onProgress, signal });
    onProgress?.({ cur: 0, max: 0, msg: 'Ending the session…', stage: 'Finishing' });
    await session.end().catch(() => undefined);
    return read;
  } finally {
    await pipe.close().catch(() => undefined);
  }
}

/**
 * Developer mode: the Bluetooth write probe. Opens the grant once, reads 0x0080 and 0x00C0, writes the same 128 bytes
 * back in one frame, reads them again and ends the session; always closes. Every frame goes through the probe's own
 * allow-list, never the Write path or its interlock.
 */
export async function probeUv5rMiniBluetoothWrite(
  grant: Uv5rMiniBleGrant,
  opts: {
    interChunkDelayMs?: number;
    signal?: AbortSignal;
    /** Tests only. */
    settleScale?: number;
    /** Tests only. */
    openBle?: Uv5rMiniOpenBle;
  } = {},
): Promise<Uv5rMiniBluetoothProbeResult> {
  const pipe = await (opts.openBle ?? openBleGrant)(grant, {
    interChunkDelayMs: opts.interChunkDelayMs,
  });
  try {
    return await runUv5rMiniBleProbe(pipe, { signal: opts.signal, settleScale: opts.settleScale });
  } finally {
    await pipe.close().catch(() => undefined);
  }
}
