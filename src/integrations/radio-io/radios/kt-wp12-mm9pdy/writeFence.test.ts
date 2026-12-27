import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RadioInterlockError } from '../../kit/errors.ts';
import { FIXTURE_SETTINGS, sealBlock } from './__fixtures__/syntheticImage.ts';
import { encodeSettings } from './blocks.ts';
import { COMMAND } from './commands.ts';
import { RESTORE_PAGE_ADDRESSES, TABLE_PAGE_ADDRESSES } from './layout.ts';
import { assertCommandAllowed } from './writeFence.ts';

const at = (address: number, ...rest: number[]) =>
  Uint8Array.of(address >> 8, address & 0xff, ...rest);
const page = (address: number, length = 64) => at(address, ...new Uint8Array(length));
const refused = (type: number, payload: Uint8Array) =>
  expect(() => assertCommandAllowed(type, payload)).toThrow(RadioInterlockError);

describe('KT-WP12 MM9PDY write fence', () => {
  it('lets a WRITE through at exactly the 140 table pages of all 65536 addresses', () => {
    const allowed: number[] = [];
    for (let address = 0; address <= 0xffff; address++) {
      try {
        assertCommandAllowed(COMMAND.WRITE, page(address));
        allowed.push(address);
      } catch (err) {
        if (!(err instanceof RadioInterlockError)) throw err;
      }
    }
    expect(allowed).toEqual(TABLE_PAGE_ADDRESSES);
    expect(allowed).toHaveLength(140);
    expect(Math.max(...allowed)).toBe(0x2fc0);
  });

  it.each([0x0000, 0x0080, 0x0100, 0x0200, 0x0600, 0x3000, 0x3100, 0x3200, 0x3fc0])(
    'refuses a WRITE at %i',
    (address) => refused(COMMAND.WRITE, page(address)),
  );

  it('refuses a WRITE that is not one page', () => {
    refused(COMMAND.WRITE, page(0x1000, 63));
    refused(COMMAND.WRITE, page(0x1000, 65));
    refused(COMMAND.WRITE, page(0x1000, 126));
  });

  it('refuses every command but the nine Studio uses, whatever it carries', () => {
    const used = new Set<number>(Object.values(COMMAND));
    for (let type = 0; type <= 0xff; type++) {
      if (used.has(type)) continue;
      for (const length of [0, 1, 4, 66]) refused(type, new Uint8Array(length));
    }
    for (let never = 0x40; never <= 0x4f; never++) expect(used.has(never)).toBe(false);
  });

  it('lets a RESTORE through at exactly the 196 pages below 3100, of all 65536 addresses', () => {
    const allowed: number[] = [];
    for (let address = 0; address <= 0xffff; address++) {
      try {
        assertCommandAllowed(COMMAND.RESTORE, page(address));
        allowed.push(address);
      } catch (err) {
        if (!(err instanceof RadioInterlockError)) throw err;
      }
    }
    expect(allowed).toEqual(Array.from({ length: 196 }, (_, i) => i * 64));
    expect(Math.max(...allowed)).toBe(0x30c0);
    expect(RESTORE_PAGE_ADDRESSES).toEqual(allowed.reverse());
  });

  it('refuses a RESTORE that is not one page, and a SEAL that is not one checksum', () => {
    for (const length of [0, 63, 65, 126]) refused(COMMAND.RESTORE, page(0x1000, length));
    assertCommandAllowed(COMMAND.SEAL, new Uint8Array(4));
    for (const length of [0, 3, 5, 66]) refused(COMMAND.SEAL, new Uint8Array(length));
  });

  it('refuses a READ outside the memory', () => {
    assertCommandAllowed(COMMAND.READ, at(0x3fc0, 64));
    refused(COMMAND.READ, at(0x3fc1, 64));
    refused(COMMAND.READ, at(0, 0));
    refused(COMMAND.READ, at(0, 65));
  });

  it.each([2, 3])('refuses settings with reserved byte %i set, their CRC right', (reserved) => {
    const block = encodeSettings(FIXTURE_SETTINGS).bytes;
    assertCommandAllowed(COMMAND.SETTINGS, sealBlock(block.slice()));
    block[reserved] = 1;
    refused(COMMAND.SETTINGS, sealBlock(block));
  });

  it('refuses a damaged settings block, unknown BEGIN flags and a short COMMIT', () => {
    const block = encodeSettings(FIXTURE_SETTINGS).bytes;
    assertCommandAllowed(COMMAND.SETTINGS, block);
    block[8]! ^= 1;
    refused(COMMAND.SETTINGS, block);
    refused(COMMAND.BEGIN, Uint8Array.of(2));
    refused(COMMAND.COMMIT, new Uint8Array(23));
  });
});

describe('the one sender', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const sources = readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map((f) => ({ file: f, text: readFileSync(join(dir, f), 'utf8') }));

  it('writes to the pipe in one place, after the fence', () => {
    const writers = sources.filter((s) => s.text.includes('.write('));
    expect(writers.map((s) => s.file)).toEqual(['link.ts']);
    const { text } = writers[0]!;
    expect(text.match(/\.write\(/g)).toHaveLength(1);
    const sender = text.slice(text.indexOf('async function sendFrame'), text.indexOf('.write('));
    expect(sender).toContain('assertCommandAllowed(type, payload)');
    expect(sender).not.toContain('\n}');
  });
});
