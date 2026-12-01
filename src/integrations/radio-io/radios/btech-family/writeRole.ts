/** KT-WP12 write roles, computed from the layout: what Write replaces, keeps and never touches. */
import type { WriteVerifyRegionManifestEntry } from '../../writeVerifyCompare.ts';
import type { BtechLayout } from './layout.ts';

export function buildBtechRegionManifest(layout: BtechLayout): WriteVerifyRegionManifestEntry[] {
  const recordsEnd = layout.channelCount * layout.channelRecordSize;
  const namesEnd = layout.namesOffset + layout.channelCount * layout.nameStride;
  return [
    {
      id: 'channel-records',
      label: 'Channel records',
      group: 'replaced',
      start: 0,
      length: recordsEnd,
    },
    {
      id: 'settings',
      label: 'Settings, VFO and messages',
      group: 'kept',
      start: recordsEnd,
      length: layout.namesOffset - recordsEnd,
    },
    {
      id: 'channel-names',
      label: 'Channel names',
      group: 'replaced',
      start: layout.namesOffset,
      length: namesEnd - layout.namesOffset,
    },
    {
      id: 'signalling',
      label: 'Signalling and unmapped memory',
      group: 'kept',
      start: namesEnd,
      length: layout.uploadEnd - namesEnd,
    },
    {
      id: 'never-written',
      label: 'Band limits, fingerprint and factory data',
      group: 'never-written',
      start: layout.uploadEnd,
      length: layout.imageSize - layout.uploadEnd,
    },
  ];
}
