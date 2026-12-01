import { describe, expect, it, vi } from 'vitest';
import type { BytePipe } from '../../types.ts';
import { RadioProtocolError } from '../errors.ts';
import {
  makeBtechReadFrame,
  makeBtechWriteFrame,
  parseBtechReadReply,
  readBtechWriteAck,
} from './btechClone.ts';

function reply(addr: number, len: number, ack = 0x06, cmd = 0x58): Uint8Array {
  const r = new Uint8Array(len + 5);
  r.set([ack, cmd, (addr >> 8) & 0xff, addr & 0xff, len]);
  r.fill(0xab, 5);
  return r;
}

function pipeOf(bytes: number[]): BytePipe {
  const q = [...bytes];
  return {
    write: async () => {},
    readExact: async (n: number) => Uint8Array.from(q.splice(0, n)),
    close: async () => {},
  } as BytePipe;
}

describe('btechClone frames', () => {
  it('builds read and write frames', () => {
    expect([...makeBtechReadFrame(0x3fc0, 0x40)]).toEqual([0x06, 0x53, 0x3f, 0xc0, 0x40]);
    const w = makeBtechWriteFrame(0x3fc0, 16, new Uint8Array(16).fill(1));
    expect(w.length).toBe(21);
    expect([...w.subarray(0, 5)]).toEqual([0x06, 0x58, 0x3f, 0xc0, 0x10]);
    expect(() => makeBtechWriteFrame(0, 16, new Uint8Array(3))).toThrow(RangeError);
  });

  it('parses a read reply, accepting ACK 0x05', () => {
    expect(parseBtechReadReply(reply(0x40, 0x40), 0x40, 0x40).length).toBe(0x40);
    expect(parseBtechReadReply(reply(0x40, 0x40, 0x05), 0x40, 0x40)[0]).toBe(0xab);
  });

  it('refuses bad replies naming the block', () => {
    expect(() => parseBtechReadReply(reply(0x40, 0x40, 0x15), 0x40, 0x40)).toThrow(
      /Bad ACK 0x15 in block 0x0040/,
    );
    expect(() => parseBtechReadReply(reply(0x40, 0x40, 0x06, 0x53), 0x40, 0x40)).toThrow(
      /Invalid header for block 0x0040/,
    );
    expect(() => parseBtechReadReply(reply(0x80, 0x40), 0x40, 0x40)).toThrow(/Invalid header/);
    expect(() => parseBtechReadReply(reply(0x40, 0x10), 0x40, 0x40)).toThrow(/Short read/);
    expect(() => parseBtechReadReply(reply(0x40, 0x40).slice(0, 68), 0x40, 0x40)).toThrow(
      /Short read of block 0x0040/,
    );
  });

  it('reads the write ACK', async () => {
    await readBtechWriteAck(pipeOf([0x06]), 10, 0x10);
    const stray = vi.fn();
    await readBtechWriteAck(pipeOf([0x05, 0x06]), 10, 0x10, stray);
    expect(stray).toHaveBeenCalledTimes(1);
    expect(stray).toHaveBeenCalledWith(0x05);
    await expect(readBtechWriteAck(pipeOf([0x05, 0x05]), 10, 0x10)).rejects.toThrow(
      RadioProtocolError,
    );
  });
});
