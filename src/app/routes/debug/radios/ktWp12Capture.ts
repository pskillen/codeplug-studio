import { packRadioBackupZip } from '@integrations/radio-io/backup/index.ts';
import { backupLiveRadioSession } from '@app/services/radioBackupRead.ts';
import { openWithBaudFallback } from '@app/services/serialBaudFallback.ts';
import { BtechCloneProtocol } from '@integrations/radio-io/radios/btech-family/protocol.ts';
import { KT_WP12_DESCRIPTOR } from '@integrations/radio-io/radios/kt-wp12/descriptor.ts';
import { throwIfAborted } from '@integrations/radio-io/kit/progress.ts';
import { createRadioSession } from '@integrations/radio-io/kit/session.ts';
import {
  isCapacitorSerialSupported,
  openCapacitorSerialPipe,
  openWebSerialPipe,
  requestCapacitorSerialPort,
  requestWebSerialPort,
} from '@integrations/radio-io/transport/index.ts';
import type { BytePipe, ProgressFn } from '@integrations/radio-io/types.ts';
import { openDebugArchive, type DebugArchive } from './captureArchive.ts';

export const KT_WP12_STAGE_CONNECT = 'Connect';
export const KT_WP12_STAGE_CLONE = 'Clone image';
export const KT_WP12_STAGE_FINISH = 'Finishing';
/** Stage labels of a KT-WP12 debug read, in order. */
export const KT_WP12_CAPTURE_STAGES = [
  KT_WP12_STAGE_CONNECT,
  KT_WP12_STAGE_CLONE,
  KT_WP12_STAGE_FINISH,
] as const;

/** Reuses the build backup's download and packing path, then adds the ident as a sidecar. */
export async function captureKtWp12Pipe(
  pipe: BytePipe,
  opts?: { signal?: AbortSignal; onProgress?: ProgressFn },
): Promise<DebugArchive> {
  const radio = KT_WP12_DESCRIPTOR.protocolFactory();
  let capture: DebugArchive;
  try {
    if (!(radio instanceof BtechCloneProtocol))
      throw new Error('KT-WP12 descriptor returned an unexpected protocol.');
    opts?.onProgress?.({ cur: 0, max: 0, msg: 'Connecting…', stage: KT_WP12_STAGE_CONNECT });
    const ident = await radio.connect(pipe, { handshake: 'read', signal: opts?.signal });
    const backup = await backupLiveRadioSession(
      createRadioSession({ descriptor: KT_WP12_DESCRIPTOR, pipe, radio }),
      { ...opts, download: false, progressStage: KT_WP12_STAGE_CLONE },
    );
    const original = openDebugArchive(backup.zipBytes, KT_WP12_DESCRIPTOR.modelIds[0]!);
    opts?.onProgress?.({
      cur: 0,
      max: 0,
      msg: 'Packing the capture…',
      stage: KT_WP12_STAGE_FINISH,
    });
    const zip = packRadioBackupZip(original.manifest, original.regions, {
      ...original.sidecars,
      'debug/ident.bin': ident.raw,
    });
    capture = { ...openDebugArchive(zip, KT_WP12_DESCRIPTOR.modelIds[0]!), source: 'live-read' };
  } finally {
    try {
      await radio.disconnect();
    } finally {
      await pipe.close();
    }
  }
  throwIfAborted(opts?.signal);
  return capture;
}

export async function captureKtWp12(opts?: {
  signal?: AbortSignal;
  onProgress?: ProgressFn;
}): Promise<DebugArchive> {
  const native = isCapacitorSerialSupported();
  const device = native ? await requestCapacitorSerialPort() : null;
  const port = native ? null : await requestWebSerialPort(true);
  const { result } = await openWithBaudFallback({
    bauds: [KT_WP12_DESCRIPTOR.baudRate],
    open: async (baud) =>
      device ? openCapacitorSerialPipe(device, baud) : openWebSerialPipe(port!, baud),
    handshake: (pipe) => captureKtWp12Pipe(pipe, opts),
  });
  return result;
}
