import { Text } from '@mantine/core';
import { decodeBtechChannels } from '@integrations/radio-io/radios/btech-family/channelCodec.ts';
import {
  KT_WP12_LAYOUT,
  KT_WP12_MODEL_IDS,
} from '@integrations/radio-io/radios/btech-family/layout.ts';
import type { DebugArchive } from '../captureArchive.ts';
import type { RadioDebugCoverageView } from '../descriptors.ts';
import { formatAddress } from '../viewerUtils.ts';

const ROLE_TEXT: Record<string, string> = {
  clone: 'written by Write',
  factory: 'never written: band limits at 0x3D80, fingerprint at 0x3F70, factory data',
};

/** KT-WP12 Backup coverage: the clone span Write sends and the factory span it never touches. */
export function ktWp12Coverage(archive: DebugArchive): RadioDebugCoverageView | undefined {
  if (!(KT_WP12_MODEL_IDS as readonly string[]).includes(archive.manifest.radioModelId))
    return undefined;
  const clone = archive.regions['clone'];
  let summary: RadioDebugCoverageView['summary'];
  if (clone && clone.length === KT_WP12_LAYOUT.uploadEnd) {
    const image = new Uint8Array(KT_WP12_LAYOUT.imageSize).fill(0xff);
    image.set(clone, 0);
    const channels = decodeBtechChannels(KT_WP12_LAYOUT, image);
    const occupied = channels.filter((c) => !c.empty).length;
    summary = (
      <Text>
        Clone summary · {occupied} occupied channels · {channels.length - occupied} empty channels
      </Text>
    );
  }
  return {
    summary,
    body: (
      <>
        {(['clone', 'factory'] as const).map((id) => {
          const region = archive.manifest.regions.find((r) => r.id === id);
          return region ? (
            <Text key={id}>
              {region.label} {formatAddress(region.address)}–
              {formatAddress(region.address + region.byteLength - 1)} · {ROLE_TEXT[id]}
            </Text>
          ) : (
            <Text key={id}>Region {id} · Missing</Text>
          );
        })}
      </>
    ),
  };
}
