import { RadioInterlockError, adviseRadioError } from '../../kit/errors.ts';
import type { BtechLayout } from './layout.ts';

function refuse(layout: BtechLayout, addr: number, why: string): never {
  const hex = Number.isFinite(addr)
    ? `0x${Math.trunc(addr).toString(16).toUpperCase()}`
    : String(addr);
  throw adviseRadioError(
    new RadioInterlockError(
      `Studio refused to write ${hex} on the ${layout.protocolLabel}: ${why}. Nothing was sent.`,
      'btech-write-fence',
    ),
    { retry: 'none', sent: 'nothing-sent' },
  );
}

/**
 * Hard interlock: the KT-WP12 never receives a frame at or above `uploadEnd` (0x3100), a misaligned one,
 * or one that is not a whole write block. Checked for the whole plan first, then again per frame.
 */
export function assertBtechWriteAllowed(layout: BtechLayout, addr: number, len: number): void {
  if (!Number.isInteger(addr) || addr < 0) refuse(layout, addr, 'that is not a valid address');
  if (len !== layout.writeBlockSize)
    refuse(layout, addr, `a write frame must carry exactly ${layout.writeBlockSize} bytes`);
  if (addr % layout.writeBlockSize !== 0)
    refuse(layout, addr, `the address is not aligned to ${layout.writeBlockSize} bytes`);
  if (addr + len > layout.uploadEnd)
    refuse(
      layout,
      addr,
      `band limits and factory data at 0x${layout.uploadEnd.toString(16).toUpperCase()} and above are never written`,
    );
}

export function assertBtechUploadPlan(layout: BtechLayout, addrs: readonly number[]): void {
  for (const addr of addrs) assertBtechWriteAllowed(layout, addr, layout.writeBlockSize);
}
