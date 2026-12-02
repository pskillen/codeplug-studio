import type { DebugIdentityInput, DebugIdentityRows } from '../../debugView/index.ts';
import { decodeBtechBandBlock } from './bands.ts';
import { KT_WP12_LAYOUT, type BtechLayout } from './layout.ts';

/** Rebuilds the clone image from the `clone` and `factory` archive regions; null when either is missing or short. */
export function btechImageFromArchiveRegions(
  layout: BtechLayout,
  regions: Record<string, Uint8Array>,
): Uint8Array | null {
  const clone = regions['clone'];
  const factory = regions['factory'];
  if (!clone || !factory) return null;
  if (clone.length !== layout.uploadEnd) return null;
  if (factory.length !== layout.imageSize - layout.uploadEnd) return null;
  const image = new Uint8Array(layout.imageSize);
  image.set(clone, 0);
  image.set(factory, layout.uploadEnd);
  return image;
}

export const KT_WP12_IDENTITY_NOTE =
  'The ident cannot tell a KT-WP12 from an Anysecu WP-9900 or a QYT KT-9900. Studio uses the first band-block pair, as CHIRP does; the meaning of the second pairs is unknown.';

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');

function hasSequence(haystack: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

const pair = (p?: { low: number; high: number }) => (p ? `${p.low}–${p.high} MHz` : 'Not readable');

/** Overview rows for the KT-WP12: the archive manifest, the captured ident and the image's band block. */
export function ktWp12IdentityRows({
  archive,
  connection,
  family,
}: DebugIdentityInput): DebugIdentityRows {
  const layout = KT_WP12_LAYOUT;
  const ident = archive?.sidecars['debug/ident.bin'];
  const fingerprint = layout.fingerprints[0]!;
  const image = archive ? btechImageFromArchiveRegions(layout, archive.regions) : null;
  const block = image ? decodeBtechBandBlock(layout, image) : null;
  const imageFp = image
    ? String.fromCharCode(
        ...image.subarray(layout.fingerprintOffset, layout.fingerprintOffset + fingerprint.length),
      )
    : null;
  return [
    ['Expected family', family],
    ['Model · archive', archive?.manifest.radioModelId || 'Unknown'],
    [
      'Ident fingerprint',
      ident
        ? hasSequence(ident, fingerprint)
          ? 'WP3094 (shared with Anysecu WP-9900 and QYT KT-9900)'
          : 'Not found'
        : 'Not captured',
    ],
    ['Ident [hex]', ident ? hex(ident) : 'Not captured'],
    [
      `Image fingerprint (0x${layout.fingerprintOffset.toString(16).toUpperCase()})`,
      imageFp ?? 'Not captured',
    ],
    ['Band limits VHF', image ? pair(block?.vhf) : 'Not captured'],
    ['Band limits VHF (second pair)', image ? pair(block?.vhf2) : 'Not captured'],
    ['Band limits UHF', image ? pair(block?.uhf) : 'Not captured'],
    ['Band limits UHF (second pair)', image ? pair(block?.uhf2) : 'Not captured'],
    ['Band block text', image ? block?.asciiModel || 'Not readable' : 'Not captured'],
    ['Evidence', archive ? 'Archive manifest and clone image' : 'No radio identity observed'],
    ['Connection', connection],
  ];
}
