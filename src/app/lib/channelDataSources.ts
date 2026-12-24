import type { TablerIcon } from '@tabler/icons-react';
import {
  IconAntenna,
  IconBroadcast,
  IconGlobe,
  IconPlane,
  IconPlaylistAdd,
  IconRadio,
  IconTower,
} from '@tabler/icons-react';
import type { BadgeCardBadge } from '../lib/badgeCardTypes.ts';

export interface ChannelDataSource {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  path: string;
  badges: readonly BadgeCardBadge[];
  Icon: TablerIcon;
}

function channelSetDescription(dpmrOffered: boolean): string {
  const grids = ['PMR446', ...(dpmrOffered ? ['dPMR446'] : []), 'UK CB'].join(', ');
  return `Import curated frequency grids such as ${grids}, and UK simplex calling channels into your library.`;
}

export const CHANNEL_SET_SOURCE: ChannelDataSource = {
  id: 'channel-set',
  title: 'Channel set',
  subtitle: 'Built-in grids',
  description: channelSetDescription(true),
  path: '/library/channels/add-channel-set',
  badges: [{ label: 'PMR446' }, { label: 'CB' }, { label: 'Simplex' }],
  Icon: IconPlaylistAdd,
};

export const PUBLIC_SERVICE_SOURCE: ChannelDataSource = {
  id: 'public-services',
  title: 'Public services',
  subtitle: 'Built-in datasets',
  description:
    'Receive-only memories for published, unencrypted service allocations near the amateur bands.',
  path: '/library/channels/add-public-services',
  badges: [{ label: 'RX only' }, { emoji: '🇬🇧', label: 'UK' }, { emoji: '🇮🇪', label: 'Ireland' }],
  Icon: IconBroadcast,
};

/** External directory and API sources (ukrepeater, OpenAIP, BrandMeister). */
export const CHANNEL_DATA_SOURCES: readonly ChannelDataSource[] = [
  {
    id: 'ukrepeater',
    title: 'ukrepeater.net',
    subtitle: 'UK repeaters',
    description:
      'Search the RSGB ETCC directory for UK repeaters by callsign, locator, or town. Import DMR, FM, and other modes.',
    path: '/library/channels/add-from-ukrepeater',
    badges: [{ emoji: '🇬🇧', label: 'UK' }, { label: 'DMR' }, { label: 'FM' }, { label: 'Verify' }],
    Icon: IconRadio,
  },
  {
    id: 'openaip',
    title: 'OpenAIP',
    subtitle: 'Aviation',
    description:
      'Search worldwide airports and import RX-only AM airband frequencies. Requires an API key in Settings.',
    path: '/library/channels/add-from-openaip',
    badges: [{ emoji: '✈️', label: 'Airband' }, { label: 'AM' }, { label: 'RX only' }],
    Icon: IconPlane,
  },
  {
    id: 'brandmeister',
    title: 'BrandMeister',
    subtitle: 'DMR network',
    description:
      'Look up BrandMeister-connected repeaters by callsign. Optionally import talk groups and RX group lists.',
    path: '/library/channels/add-from-brandmeister',
    badges: [{ label: 'DMR' }, { label: 'Talk groups' }, { label: 'RX lists' }],
    Icon: IconAntenna,
  },
  {
    id: 'repeaterbook',
    title: 'RepeaterBook',
    subtitle: 'NA & worldwide',
    description:
      'Search RepeaterBook for analogue and digital repeaters by callsign, US/Canada state, or country. Requires your token in Settings.',
    path: '/library/channels/add-from-repeaterbook',
    badges: [
      { label: 'NA' },
      { label: 'ROW' },
      { label: 'FM' },
      { label: 'DMR' },
      { label: 'Verify' },
    ],
    Icon: IconGlobe,
  },
  {
    id: 'irts',
    title: 'IRTS',
    subtitle: 'Ireland repeaters',
    description:
      'Browse the IRTS Republic of Ireland repeater catalogue. Import FM and DMR listings by callsign or location.',
    path: '/library/channels/add-from-irts',
    badges: [
      { emoji: '🇮🇪', label: 'Ireland' },
      { label: 'FM' },
      { label: 'DMR' },
      { label: 'Verify' },
    ],
    Icon: IconTower,
  },
] as const;

/** All entries shown in the Library **Add from…** picker modal. */
export const CHANNEL_ADD_SOURCES: readonly ChannelDataSource[] = [
  ...CHANNEL_DATA_SOURCES,
  CHANNEL_SET_SOURCE,
  PUBLIC_SERVICE_SOURCE,
];

/** {@link CHANNEL_ADD_SOURCES} with copy that names only what this build offers. */
export function channelAddSources(dpmrOffered: boolean): readonly ChannelDataSource[] {
  return CHANNEL_ADD_SOURCES.map((source) =>
    source.id === CHANNEL_SET_SOURCE.id
      ? { ...source, description: channelSetDescription(dpmrOffered) }
      : source,
  );
}
