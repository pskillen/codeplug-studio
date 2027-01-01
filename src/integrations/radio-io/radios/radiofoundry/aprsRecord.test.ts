import { expect, it } from 'vitest';
import { recoverAprsSsid } from './aprsRecord.ts';

it.each([
  [65, 0x53, 0, 0],
  [65, 0x52, 16, 0],
  [65, 0x53, 255, 0],
  [65, 0x51, 7, undefined],
  [0, 0x53, 7, undefined],
  [255, 0x53, 16, undefined],
  [255, 0x53, 7, 7],
])(
  'recovers the sender for name byte %i, magic byte %i and SSID %i',
  (name, magic, sender, expected) => {
    const block = new Uint8Array(4096).fill(0xff);
    block[0x588] = name!;
    block[0x590] = sender!;
    block.set([magic!, 0x41], 0x5c6);
    expect(recoverAprsSsid(block)).toBe(expected);
  },
);
