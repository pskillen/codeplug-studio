import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { crc32Ieee } from '../../kit/checksums.ts';
import { RadioBackupError } from '../../backup/types.ts';
import { backupZip } from './__fixtures__/savedFile.ts';
import {
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
  onRadio,
} from './__fixtures__/syntheticImage.ts';
import { SavedBackup } from './savedBackup.ts';

const open = (zip: Uint8Array) => new SavedBackup('backup.zip', zip);
/** Change one part of a file and zip it again, as an archive tool would. */
const repacked = (zip: Uint8Array, path: string, change: (b: Uint8Array) => Uint8Array) => {
  const parts = unzipSync(zip);
  parts[path] = new Uint8Array(change(parts[path]!));
  return zipSync(parts);
};

describe('a backup that may go back on a radio', () => {
  it.each([
    ['this type’s', 'QYT KT-WP12 MM9PDY', false],
    ['the stock type’s', 'QYT KT-WP12', true],
    ['the stock type’s under an old name', 'Anysecu WP-9900', true],
  ])('is %s, and holds what was read', (_, modelId, fromStockType) => {
    const image = buildForeignImage();
    const file = open(backupZip(image, { modelId }));
    expect(file.image).toEqual(image);
    expect(file).toMatchObject({ fromStockType, capturedAt: '2026-12-01T10:00:00.000Z' });
    expect(file.calibrationCrc).toBe(crc32Ieee(image.subarray(0x3c00, 0x3e00)));
  });

  it.each([
    ['good', buildMm9pdyImage()],
    ['half-loaded', buildMm9pdyImage({ header: { complete: false } })],
    ['other-version', buildMm9pdyImage({ header: { major: 2 } })],
    ['blank', onRadio(buildBlankImage(), buildMm9pdyImage())],
    ['unknown', onRadio(buildForeignImage(), buildMm9pdyImage())],
  ])('knows that its memory is %s, whichever type made it', (memory, image) => {
    for (const modelId of ['QYT KT-WP12 MM9PDY', 'QYT KT-WP12']) {
      expect(open(backupZip(image, { modelId })).memory).toBe(memory);
    }
  });

  it.each<[string, RegExp, () => Uint8Array]>([
    [
      'of another radio',
      /another kind of radio/,
      () => backupZip(buildMm9pdyImage(), { manifest: () => ({ radioModelId: 'QYT KT-8900' }) }),
    ],
    [
      'that wasn’t read over a cable',
      /wasn’t read from a radio/,
      () => backupZip(buildMm9pdyImage(), { manifest: () => ({ capturedVia: 'file' }) }),
    ],
    [
      'that says it is partial',
      /whole memory/,
      () => backupZip(buildMm9pdyImage(), { manifest: () => ({ coverage: 'partial' }) }),
    ],
    [
      'of another size',
      /whole memory/,
      () => backupZip(buildMm9pdyImage(), { manifest: () => ({ imageByteLength: 0x3000 }) }),
    ],
    [
      'with a part missing',
      /exactly once/,
      () =>
        backupZip(buildMm9pdyImage(), {
          manifest: (m) => ({ regions: m.regions.filter((r) => r.id !== 'zones') }),
        }),
    ],
    [
      'without its last part',
      /exactly once/,
      () =>
        backupZip(buildMm9pdyImage(), { manifest: (m) => ({ regions: m.regions.slice(0, -1) }) }),
    ],
    [
      'with two parts in one place',
      /exactly once/,
      () =>
        backupZip(buildMm9pdyImage(), {
          manifest: (m) => ({
            regions: m.regions.map((r) => (r.id === 'zones' ? { ...r, address: 0x0200 } : r)),
          }),
        }),
    ],
    [
      'that is cut short',
      /could not be read|damaged/,
      () => backupZip(buildMm9pdyImage()).slice(0, -500),
    ],
    [
      'with a part cut short',
      /expected/,
      () => repacked(backupZip(buildMm9pdyImage()), 'regions/channels.bin', (b) => b.slice(1)),
    ],
    ['of a blank radio', /belongs to one radio is blank/, () => backupZip(buildBlankImage())],
    [
      'with a blank calibration',
      /calibration in it is blank/,
      () => {
        const image = buildForeignImage();
        return backupZip(image.fill(0, 0x3c00, 0x3e00));
      },
    ],
    ['that is no archive', /could not be read/, () => new Uint8Array(100)],
  ])('is not one %s', (_, why, zip) => {
    expect(() => open(zip())).toThrow(RadioBackupError);
    expect(() => open(zip())).toThrow(why);
  });

  it('is not one with a changed byte in it, wherever that is', () => {
    // Bytes the archive can't squeeze lie in it as they are, so one of them can be changed in place.
    const noise = onRadio(buildForeignImage(), buildMm9pdyImage());
    let seed = 1;
    for (let i = 0; i < 0x3100; i++) {
      seed = (seed * 48_271) % 2_147_483_647;
      noise[i] = seed & 0xff;
    }
    const zip = backupZip(noise);
    const page = noise.subarray(0x1200, 0x1210);
    const at = zip.findIndex((_, i) => page.every((v, k) => zip[i + k] === v));
    expect(at).toBeGreaterThan(0);
    expect(() => open(zip)).not.toThrow();
    zip[at]! ^= 1;
    expect(() => open(zip)).toThrow(/damaged/);
  });

  it('can’t be changed from outside', () => {
    const file = open(backupZip(buildMm9pdyImage()));
    file.image.fill(0);
    file.page(0x1000).fill(0);
    expect(file.image).toEqual(buildMm9pdyImage());
  });

  it('is not made from a manifest alone', () => {
    const zip = unzipSync(backupZip(buildMm9pdyImage()));
    const manifest = strToU8(strFromU8(zip['manifest.json']!));
    expect(() => open(zipSync({ 'manifest.json': manifest }))).toThrow(/missing region file/);
  });
});
