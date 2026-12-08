/**
 * A UV-5R Mini clone read through the real `BlePipe` with a fake GATT link: writes are cut into 20-byte chunks and
 * replies arrive as 20-byte notifications, yet the whole image reads back intact.
 */
import { describe, expect, it } from 'vitest';
import { openBlePipe } from '../../transport/ble/blePipe.ts';
import { FAKE_DEVICE } from '../../transport/ble/__fixtures__/fakeGattBackend.ts';
import { FakeMiniRadio } from '../uv5r-mini/__fixtures__/fakeMiniRadio.ts';
import { createFakeMiniGatt } from '../uv5r-mini/__fixtures__/fakeMiniGatt.ts';
import { UV5R_MINI_FFE0_LINK } from '../uv5r-mini/bleLinks.ts';
import { UV5R_MINI_LAYOUT } from './layout.ts';
import { packedOffsetForRadioAddr, Uv17ProProtocol } from './protocol.ts';

describe('UV-5R Mini read over a fake Bluetooth link', () => {
  it.each([20, 7])('reads the whole clone with %i-byte notifications', async (notifyBytes) => {
    const radio = new FakeMiniRadio();
    for (let i = 0; i < radio.flash.length; i++) radio.flash[i] = (i * 31 + (i >> 8)) & 0xff;
    const backend = createFakeMiniGatt(radio, { notifyBytes });
    const pipe = await openBlePipe(backend, FAKE_DEVICE, [UV5R_MINI_FFE0_LINK], {
      interChunkDelayMs: 0,
    });
    expect(pipe.link).toEqual({ kind: 'ble', spec: UV5R_MINI_FFE0_LINK });
    expect(pipe.link.kind === 'ble' && pipe.link.spec.id).toBe('uv5r-mini-ffe0');

    const protocol = new Uv17ProProtocol(UV5R_MINI_LAYOUT);
    await protocol.connect(pipe, { settleScale: 0 });
    const image = await protocol.download({});

    const blockSize = UV5R_MINI_LAYOUT.blockSize;
    const addrs = radio.rAddresses();
    expect(addrs).toHaveLength(UV5R_MINI_LAYOUT.cloneBlockCount);
    for (const addr of addrs) {
      const packed = packedOffsetForRadioAddr(UV5R_MINI_LAYOUT, addr);
      expect(image.bytes.slice(packed, packed + blockSize)).toEqual(
        radio.flash.slice(addr, addr + blockSize),
      );
    }
    expect(backend.writes.length).toBeGreaterThan(addrs.length);
    for (const w of backend.writes) {
      expect(w.chunk.length).toBeLessThanOrEqual(20);
      expect(w.withResponse).toBe(true);
    }
    await pipe.close();
  });
});
