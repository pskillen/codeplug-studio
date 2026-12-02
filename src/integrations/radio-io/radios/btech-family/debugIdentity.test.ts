import { describe, expect, it } from 'vitest';
import type { DebugIdentityArchive } from '../../debugView/index.ts';
import { buildSyntheticBtechImage } from './__fixtures__/syntheticImage.ts';
import { btechImageFromArchiveRegions, ktWp12IdentityRows } from './debugIdentity.ts';
import { KT_WP12_LAYOUT as L } from './layout.ts';

function archive(opts: { image: Uint8Array; ident?: Uint8Array }): DebugIdentityArchive {
  return {
    manifest: { radioModelId: 'QYT KT-WP12' },
    regions: {
      clone: opts.image.slice(0, L.uploadEnd),
      factory: opts.image.slice(L.uploadEnd),
    },
    sidecars: opts.ident ? { 'debug/ident.bin': opts.ident } : {},
    source: 'live-read',
  } as unknown as DebugIdentityArchive;
}

const ident = () => {
  const b = new Uint8Array(50);
  b[0] = 0x06;
  for (let i = 0; i < 6; i++) b[16 + i] = 'WP3094'.charCodeAt(i);
  return b;
};
const rows = (a?: DebugIdentityArchive) =>
  Object.fromEntries(
    ktWp12IdentityRows({ archive: a, connection: 'Not connected', family: 'QYT' }),
  );

describe('ktWp12IdentityRows', () => {
  it('shows the fingerprint, 50-byte ident and all four band pairs', () => {
    const r = rows(archive({ image: buildSyntheticBtechImage(L), ident: ident() }));
    expect(r['Ident fingerprint']).toContain('WP3094');
    expect(r['Ident [hex]']!.split(' ')).toHaveLength(50);
    expect(r['Image fingerprint (0x3F70)']).toBe('WP3094');
    expect(r['Band limits VHF']).toBe('136–174 MHz');
    expect(r['Band limits VHF (second pair)']).toBe('136–174 MHz');
    expect(r['Band limits UHF']).toBe('400–480 MHz');
    expect(r['Band limits UHF (second pair)']).toBe('400–520 MHz');
    expect(r['Model · archive']).toBe('QYT KT-WP12');
  });

  it('says Not readable for a garbage band block', () => {
    const r = rows(archive({ image: buildSyntheticBtechImage(L, { bands: 'garbage' }) }));
    expect(r['Band limits VHF']).toBe('Not readable');
    expect(r['Band limits UHF (second pair)']).toBe('Not readable');
  });

  it('says Not captured with no ident sidecar', () => {
    const r = rows(archive({ image: buildSyntheticBtechImage(L) }));
    expect(r['Ident fingerprint']).toBe('Not captured');
    expect(r['Ident [hex]']).toBe('Not captured');
  });

  it('rebuilds the image only from both full regions', () => {
    const img = buildSyntheticBtechImage(L);
    expect(btechImageFromArchiveRegions(L, { clone: img.slice(0, L.uploadEnd) })).toBeNull();
    expect([
      ...btechImageFromArchiveRegions(L, {
        clone: img.slice(0, L.uploadEnd),
        factory: img.slice(L.uploadEnd),
      })!,
    ]).toEqual([...img]);
  });
});
