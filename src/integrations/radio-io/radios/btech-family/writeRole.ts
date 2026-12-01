/** KT-WP12 write roles, computed from the layout: what Write replaces, keeps and never touches. */
import type { WriteVerifyRegionManifestEntry } from '../../writeVerifyCompare.ts';
import type { BtechLayout } from './layout.ts';

export function buildBtechRegionManifest(layout: BtechLayout): WriteVerifyRegionManifestEntry[] {
  // Slot N is record N; record 0 (and its name) is kept exactly as read.
  const recordsEnd = (layout.channelCount + 1) * layout.channelRecordSize;
  const namesEnd = layout.namesOffset + (layout.channelCount + 1) * layout.nameStride;
  return [
    {
      id: 'record-0',
      label: 'Record 0 (outside Studio slots)',
      group: 'kept',
      start: 0,
      length: layout.channelRecordSize,
    },
    {
      id: 'channel-records',
      label: 'Channel records',
      group: 'replaced',
      start: layout.channelRecordSize,
      length: recordsEnd - layout.channelRecordSize,
    },
    {
      id: 'settings',
      label: 'Settings, VFO and messages',
      group: 'kept',
      start: recordsEnd,
      length: layout.namesOffset - recordsEnd,
    },
    {
      id: 'name-0',
      label: 'Name of record 0',
      group: 'kept',
      start: layout.namesOffset,
      length: layout.nameStride,
    },
    {
      id: 'channel-names',
      label: 'Channel names',
      group: 'replaced',
      start: layout.namesOffset + layout.nameStride,
      length: namesEnd - layout.namesOffset - layout.nameStride,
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
