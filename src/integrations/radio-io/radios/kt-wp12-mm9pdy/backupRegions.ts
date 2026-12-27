/**
 * The 16 KB image as named backup regions. They cover every byte once, so the image can be put together again.
 *
 * Studio doesn't put a backup back on this radio: the adapter has no restore. The roles say what a restore could ever
 * send: everything below the calibration, which is never written.
 */
import type { MemoryMap } from '../../types.ts';
import { IMAGE_SIZE } from './layout.ts';

export interface Mm9pdyBackupPart {
  id: string;
  label: string;
  address: number;
  bytes: Uint8Array;
  restoreRole: 'restorable' | 'inspect-only';
}

const PARTS = [
  { id: 'header', label: 'Header', start: 0x0000 },
  { id: 'radio-page', label: 'This radio’s calibration check and trims', start: 0x0080 },
  { id: 'journal', label: 'Edit in progress', start: 0x0100 },
  { id: 'settings', label: 'Radio settings and transmit ranges', start: 0x0200 },
  { id: 'zones', label: 'Zones', start: 0x0300 },
  { id: 'fm-presets', label: 'FM presets', start: 0x0400 },
  { id: 'dtmf', label: 'DTMF memories', start: 0x0500 },
  { id: 'working-state', label: 'Working state', start: 0x0600 },
  { id: 'spare', label: 'Unused, and the stock firmware’s settings', start: 0x0a00 },
  { id: 'channels', label: 'Channels', start: 0x1000 },
  { id: 'gap', label: 'Unused', start: 0x3000 },
  { id: 'factory', label: 'Calibration, identity and factory data (never written)', start: 0x3100 },
] as const;

export function ktWp12Mm9pdyBackupParts(image: MemoryMap): Mm9pdyBackupPart[] {
  if (image.size !== IMAGE_SIZE) {
    throw new RangeError(`The image is ${image.size} bytes; a backup needs ${IMAGE_SIZE}.`);
  }
  return PARTS.map(({ id, label, start }, i) => ({
    id,
    label,
    address: start,
    bytes: image.get(start, (PARTS[i + 1]?.start ?? IMAGE_SIZE) - start),
    restoreRole: id === 'factory' ? 'inspect-only' : 'restorable',
  }));
}
