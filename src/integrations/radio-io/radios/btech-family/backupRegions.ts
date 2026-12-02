/**
 * Backup regions for a BTech clone image: what Write sends, and the factory span it never writes.
 * Boundary: Write sends bytes below `uploadEnd`; the span above holds band limits, the radio's
 * fingerprint and factory data.
 */

import type { MemoryMap } from '../../types.ts';
import type { BtechLayout } from './layout.ts';

export interface BtechBackupPart {
  id: string;
  label: string;
  address: number;
  bytes: Uint8Array;
  restoreRole: 'restorable' | 'inspect-only';
}

export function btechBackupParts(layout: BtechLayout, image: MemoryMap): BtechBackupPart[] {
  if (image.size < layout.imageSize) {
    throw new RangeError(
      `BTech clone image is ${image.size} bytes; the backup needs ${layout.imageSize}.`,
    );
  }
  return [
    {
      id: 'clone',
      label: 'Clone image (what Write sends)',
      address: 0,
      bytes: image.get(0, layout.uploadEnd),
      restoreRole: 'restorable',
    },
    {
      id: 'factory',
      label: 'Band limits, fingerprint and factory data (never written)',
      address: layout.uploadEnd,
      bytes: image.get(layout.uploadEnd, layout.imageSize - layout.uploadEnd),
      restoreRole: 'inspect-only',
    },
  ];
}
