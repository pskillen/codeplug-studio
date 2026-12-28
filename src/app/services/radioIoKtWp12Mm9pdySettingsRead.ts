/** KT-WP12 MM9PDY radio settings page: read a connected radio. It changes nothing in the build. */
import type { EgressPath } from '@core/models/egressPath.ts';
import { readKtWp12Mm9pdySettings } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/readSettings.ts';
import type { ProgressFn } from '@integrations/radio-io/types.ts';
import type { KtWp12Mm9pdySettingsRead } from '../state/ktWp12Mm9pdyRadioSettingsSession.ts';
import {
  closeRadioSession,
  grantRadioSerialPortForEgress,
  openRadioSessionForEgress,
} from './radioIoSession.ts';

export async function readKtWp12Mm9pdySettingsFromRadio(
  egress: EgressPath,
  opts: { signal?: AbortSignal; onConnecting?: () => void; onProgress?: ProgressFn } = {},
): Promise<KtWp12Mm9pdySettingsRead> {
  const { signal, onProgress } = opts;
  const grantedPort = await grantRadioSerialPortForEgress({ forcePortSelection: true });
  opts.onConnecting?.();
  const { session } = await openRadioSessionForEgress(egress, {
    grantedPort,
    purpose: 'read',
    signal,
  });
  try {
    const read = await readKtWp12Mm9pdySettings(session, { signal, onProgress });
    return { ...read, readAt: Date.now() };
  } finally {
    await closeRadioSession(session);
  }
}
