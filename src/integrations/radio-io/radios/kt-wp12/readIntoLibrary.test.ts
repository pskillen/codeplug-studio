import { describe, expect, it } from 'vitest';
import { createRadioSession } from '../../kit/session.ts';
import { FakeBtechRadio } from '../btech-family/__fixtures__/fakeBtechRadio.ts';
import { buildSyntheticBtechImage } from '../btech-family/__fixtures__/syntheticImage.ts';
import { KT_WP12_LAYOUT } from '../btech-family/layout.ts';
import { createBtechCloneProtocol } from '../btech-family/protocol.ts';
import { KT_WP12_DESCRIPTOR } from './descriptor.ts';
import { KT_WP12_READ_DROPPED_FIELDS, readKtWp12IntoLibrary } from './readIntoLibrary.ts';

const layout = {
  ...KT_WP12_LAYOUT,
  settleAfterIdentMs: 0,
  restartMinWaitMs: 0,
  restartQuietMs: 0,
  restartWaitMs: 0,
};
const hex = (s: string) => Uint8Array.from(s.split(' ').map((h) => parseInt(h, 16)));

function patchedImage() {
  const img = buildSyntheticBtechImage(layout);
  const put = (slot: number, rec: string, name: string) => {
    img.set(hex(rec), slot * 16);
    img.set(hex(name), layout.namesOffset + slot * 16);
  };
  // Low power, narrow; RX-only (TX inhibit); DCS 023I both ways.
  put(
    1,
    '00 00 55 14 00 00 55 14 00 00 00 00 00 00 01 00',
    '41 31 FF FF FF FF FF FF FF FF FF FF FF FF FF FF',
  );
  put(
    2,
    '00 00 55 14 00 00 55 14 00 00 00 00 00 00 00 00',
    '41 32 FF FF FF FF FF FF FF FF FF FF FF FF FF FF',
  );
  put(
    4,
    '00 00 55 14 00 00 55 14 6a 00 6a 00 00 00 00 04',
    '41 33 FF FF FF FF FF FF FF FF FF FF FF FF FF FF',
  );
  // Slot 3: a live record (byte 0 not 0xFF) with BCD nibble 0xA in the frequency.
  put(
    3,
    '0a 00 55 14 00 00 55 14 00 00 00 00 00 00 00 00',
    '42 41 44 FF FF FF FF FF FF FF FF FF FF FF FF FF',
  );
  // Record 0 is outside Studio's slots: it holds a channel Read must not import.
  img.set(hex('00 00 55 14 00 00 55 14 00 00 00 00 00 00 00 00'), 0);
  img.set(hex('5a 45 52 4f FF FF FF FF FF FF FF FF FF FF FF FF'), layout.namesOffset);
  return img;
}

describe('readKtWp12IntoLibrary', () => {
  it('reads channels in slot order as FM and names the unreadable slot', async () => {
    const fake = new FakeBtechRadio(patchedImage());
    const radio = createBtechCloneProtocol(layout);
    await radio.connect(fake);
    const session = createRadioSession({ descriptor: KT_WP12_DESCRIPTOR, pipe: fake, radio });
    const read = await readKtWp12IntoLibrary(session, {});
    expect(read.channels.map((c) => c.slotIndex)).toEqual([1, 2, 4]);
    expect(read.channels.every((c) => c.analogMode === 'fm')).toBe(true);
    expect(read.notes).toEqual([
      'Skipped 1 records the radio holds but Studio could not read: slots 3.',
    ]);
    expect(read.droppedFields).toBe(KT_WP12_READ_DROPPED_FIELDS);
    expect(read.profileId).toBe('radio-io-kt-wp12');
    expect(read.zones).toEqual([]);
  });
});
