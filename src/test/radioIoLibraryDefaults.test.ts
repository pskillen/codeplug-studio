/**
 * Library defaults on a cable Write: channel, build and library settings resolve as they do in a
 * file export, on every registered radio-io profile, down to the encoded channel record. A new
 * profile fails here until `recordForbidsTransmit` knows its codec.
 */
import { describe, expect, it } from 'vitest';
import {
  emptyLibrary,
  newChannel,
  newOwnDigitalId,
  newRadioBuildForProfile,
  newZone,
} from '@core/domain/factories.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import {
  isAtD890RadioIoProfileId,
  isDm32RadioIoProfileId,
  isRt95RadioIoProfileId,
  isUv5rMiniRadioIoProfileId,
} from '@core/import-export/formats/radio-io/profiles.ts';
import { parseRadioFoundryCodeplug } from '@core/import-export/formats/radiofoundry/parse.ts';
import { isRadioFoundryRadioIoProfileId } from '@core/import-export/formats/radiofoundry/profiles.ts';
import {
  DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS,
  type ForbidTransmitOverride,
} from '@core/models/channelBehaviourDefaults.ts';
import type { Channel } from '@core/models/library.ts';
import type { BuildExportSettings } from '@core/models/radioBuild.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import type { RadioChannelDto } from '@integrations/radio-io/radioChannelDto.ts';
import { encodeAtD890ChannelRecord } from '@integrations/radio-io/radios/at-d890uv/channelCodec.ts';
import { encodeAtD890ScanListRecord } from '@integrations/radio-io/radios/at-d890uv/scanListCodec.ts';
import { encodeBtechChannelFresh } from '@integrations/radio-io/radios/btech-family/channelCodec.ts';
import { KT_WP12_LAYOUT } from '@integrations/radio-io/radios/btech-family/layout.ts';
import { encodeDm32ChannelRecord } from '@integrations/radio-io/radios/dm32uv/channelCodec.ts';
import { encodeDm32ScanList } from '@integrations/radio-io/radios/dm32uv/scanListCodec.ts';
import {
  ADDRESS as KT_WP12_MM9PDY_ADDRESS,
  CHANNEL_SIZE as KT_WP12_MM9PDY_CHANNEL_SIZE,
  IMAGE_SIZE as KT_WP12_MM9PDY_IMAGE_SIZE,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/layout.ts';
import { buildLoad as buildKtWp12Mm9pdyLoad } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/loadImage.ts';
import { encodeChannelRecord as encodeOpenGd77 } from '@integrations/radio-io/radios/opengd77/channelCodec.ts';
import {
  decodeChannelRecord as decodeRt95,
  encodeChannelRecord as encodeRt95,
} from '@integrations/radio-io/radios/rt95/channelCodec.ts';
import { encodeChannelRecord as encodeUv17Pro } from '@integrations/radio-io/radios/uv17pro-family/channelCodec.ts';
import {
  UV21_PRO_V2_LAYOUT,
  UV5R_MINI_LAYOUT,
} from '@integrations/radio-io/radios/uv17pro-family/layout.ts';
import { listRadioDescriptors } from '@integrations/radio-io/registry.ts';
import { prepareRadioWriteImage } from '@app/services/radioIoSession.ts';

const PROFILES = listRadioDescriptors().flatMap((descriptor) =>
  descriptor.compatibleProfiles.map(({ profileId }) => ({
    profileId,
    analogOnly: descriptor.capabilities.analogOnly,
  })),
);

/** Short enough for a six-character channel name. */
const NAMES = { default: 'Inh', allow: 'Alw', forbid: 'Fbd' } as const;

function channel(override: ForbidTransmitOverride, mode: 'fm' | 'dmr', rxHz: number): Channel {
  return {
    ...newChannel('p1', `${NAMES[override]} ${mode}`),
    id: `${override}-${mode}`,
    rxFrequency: rxHz,
    txFrequency: rxHz,
    forbidTransmit: override,
    modeProfiles: [defaultModeProfile(mode)],
  };
}

function libraryOf(channels: Channel[], defaults: Partial<LibrarySlice> = {}): LibrarySlice {
  return {
    ...emptyLibrary(),
    ownDigitalIds: [
      { ...newOwnDigitalId('p1', 'dmr', 'Home', 2_351_234), id: 'own', isDefault: true },
    ],
    channels,
    zones: [
      {
        ...newZone('p1', 'Zone'),
        id: 'zone',
        members: channels.map((row) => ({ kind: 'channel' as const, channelId: row.id })),
      },
    ],
    ...defaults,
  };
}

function testChannels(analogOnly: boolean): Channel[] {
  return (['default', 'allow', 'forbid'] as const).flatMap((override, index) => [
    channel(override, 'fm', 145_200_000 + index * 25_000),
    ...(analogOnly ? [] : [channel(override, 'dmr', 433_200_000 + index * 25_000)]),
  ]);
}

function prepare(profileId: string, library: LibrarySlice, exportSettings?: BuildExportSettings) {
  const { build, egress } = newRadioBuildForProfile('p1', profileId);
  return prepareRadioWriteImage(
    { ...build, exportSettings: { ...build.exportSettings, ...exportSettings } },
    egress,
    library,
  );
}

/** A build that asks for a scan list from the library's one zone, whose channel is `allow-fm`. */
function prepareWithZoneScanList(
  profileId: string,
  library: LibrarySlice,
  exportSettings?: BuildExportSettings,
) {
  const { build, egress } = newRadioBuildForProfile('p1', profileId);
  return prepareRadioWriteImage(
    {
      ...build,
      exportSettings: {
        ...build.exportSettings,
        exportZoneDerivedScanLists: true,
        ...exportSettings,
      },
      layout: {
        sections: [
          {
            kind: 'zoneGrouping',
            zones: [{ id: 'zone', name: 'Zone', channelIds: ['allow-fm'], exportScanList: true }],
          },
        ],
      },
    },
    egress,
    library,
  );
}

const allFf = (bytes: Uint8Array) => bytes.every((byte) => byte === 0xff);

/** Whether the bytes sent for this channel stop the radio transmitting on it. */
function recordForbidsTransmit(profileId: string, dto: RadioChannelDto): boolean {
  if (isAtD890RadioIoProfileId(profileId)) {
    const record = encodeAtD890ChannelRecord(dto);
    const pttProhibit = (record[0x09]! & 0x20) !== 0;
    expect((record[0x34]! & 0x08) !== 0).toBe(pttProhibit);
    return pttProhibit;
  }
  if (isDm32RadioIoProfileId(profileId)) return (encodeDm32ChannelRecord(dto)[0x18]! & 0x08) !== 0;
  if (isRt95RadioIoProfileId(profileId)) return decodeRt95(encodeRt95(dto), 1).rxOnly === true;
  if (isUv5rMiniRadioIoProfileId(profileId)) {
    return allFf(encodeUv17Pro(UV5R_MINI_LAYOUT, dto).subarray(4, 8));
  }
  switch (profileId) {
    case 'radio-io-uv21':
      return allFf(encodeUv17Pro(UV21_PRO_V2_LAYOUT, dto).subarray(4, 8));
    case 'radio-io-kt-wp12':
      return allFf(encodeBtechChannelFresh(KT_WP12_LAYOUT, dto).record.subarray(4, 8));
    case 'radio-io-kt-wp12-mm9pdy': {
      const { image } = buildKtWp12Mm9pdyLoad({
        channels: [dto],
        zones: [],
        radioImage: new Uint8Array(KT_WP12_MM9PDY_IMAGE_SIZE).fill(0xff),
        memory: 'blank',
      });
      const at =
        KT_WP12_MM9PDY_ADDRESS.CHANNELS + (dto.slotIndex - 1) * KT_WP12_MM9PDY_CHANNEL_SIZE;
      expect(allFf(image.subarray(at, at + KT_WP12_MM9PDY_CHANNEL_SIZE))).toBe(false);
      return (image[at + 9]! & 0x03) === 0; // 1 allows transmitting
    }
    case 'radio-io-opengd77-1701':
    case 'radio-io-opengd77-md9600':
      return (encodeOpenGd77(dto)[0x33]! & 0x04) !== 0;
    default:
      throw new Error(`No channel codec for ${profileId}: add it to this test`);
  }
}

/** Written channels by name: true when receive only. */
async function writtenForbid(
  profileId: string,
  library: LibrarySlice,
  exportSettings?: BuildExportSettings,
): Promise<Map<string, boolean>> {
  const prepared = await prepare(profileId, library, exportSettings);
  if (isRadioFoundryRadioIoProfileId(profileId)) {
    const parsed = parseRadioFoundryCodeplug(prepared.radioFoundryWrite!.bytes);
    return new Map(parsed.channels.map((row) => [row.name, row.forbidTransmit === 'forbid']));
  }
  return new Map(
    prepared.channels
      .filter((dto) => !dto.empty)
      .map((dto) => [dto.wireName, recordForbidsTransmit(profileId, dto)]),
  );
}

const CASES: {
  name: string;
  libraryForbids: boolean;
  exportSettings?: BuildExportSettings;
  /** Receive only, by the channel's own setting. */
  expected: Record<ForbidTransmitOverride, boolean>;
}[] = [
  {
    name: 'library allows',
    libraryForbids: false,
    expected: { default: false, allow: false, forbid: true },
  },
  {
    name: 'library forbids',
    libraryForbids: true,
    expected: { default: true, allow: false, forbid: true },
  },
  {
    name: 'library forbids, build allows',
    libraryForbids: true,
    exportSettings: { defaultForbidTransmit: 'allow' },
    expected: { default: false, allow: false, forbid: true },
  },
  {
    name: 'library allows, build forbids',
    libraryForbids: false,
    exportSettings: { defaultForbidTransmit: 'forbid' },
    expected: { default: true, allow: false, forbid: true },
  },
];

describe.each(PROFILES)('$profileId cable Write', ({ profileId, analogOnly }) => {
  it.each(CASES)(
    'forbid transmit: $name',
    async ({ libraryForbids, exportSettings, expected }) => {
      const channels = testChannels(analogOnly);
      const written = await writtenForbid(
        profileId,
        libraryOf(channels, {
          channelDefaults: {
            ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS,
            forbidTransmit: libraryForbids,
          },
        }),
        exportSettings,
      );
      expect(written.size).toBe(channels.length);
      for (const [override, receiveOnly] of Object.entries(expected)) {
        const name = NAMES[override as ForbidTransmitOverride];
        const rows = [...written].filter(([wireName]) =>
          wireName.toLowerCase().startsWith(name.toLowerCase()),
        );
        expect(rows).toHaveLength(analogOnly ? 1 : 2);
        for (const [wireName, forbids] of rows) {
          expect({ wireName, forbids }).toEqual({ wireName, forbids: receiveOnly });
        }
      }
    },
    60_000,
  );

  it('says which channels keep transmitting in a receive-only build', async () => {
    const prepared = await prepare(profileId, libraryOf(testChannels(analogOnly)), {
      defaultForbidTransmit: 'forbid',
    } as BuildExportSettings);
    const notes = prepared.warnings.filter((row) => row.kind === 'build_default');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ field: 'transmit', severity: 'problem' });
    expect(notes[0]!.kept.every((row) => row.channelId.startsWith('allow-'))).toBe(true);
    expect(notes[0]!.kept.length).toBeGreaterThan(0);
  });

  it('factory library defaults write the same as none stored', async () => {
    const channels = testChannels(analogOnly);
    const factory = await prepare(profileId, libraryOf(channels));
    const unset = await prepare(
      profileId,
      libraryOf(channels, { channelDefaults: undefined, zoneDefaults: undefined }),
    );
    expect(factory).toEqual(unset);
  }, 60_000);
});

describe('library defaults that change more than the channel record', () => {
  const forbidAll = {
    channelDefaults: { ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS, forbidTransmit: true },
  };

  it.each(['radio-io-at-d890uv', 'radio-io-at-d890uv-mm9pdy'])(
    '%s puts an airband channel made receive only by the library in the AM airband bank',
    async (profileId) => {
      const airband: Channel = {
        ...channel('default', 'fm', 118_800_000),
        name: 'Tower',
        modeProfiles: [defaultModeProfile('am')],
      };
      const prepared = await prepare(
        profileId,
        libraryOf([airband, channel('allow', 'fm', 145_500_000)], forbidAll),
      );
      expect(prepared.organisation.amAirChannels?.map((row) => row.wireName)).toEqual(['Tower']);
      expect(prepared.organisation.amZones).toHaveLength(1);
      expect(prepared.channels.map((row) => row.wireName)).not.toContain('Tower');
    },
  );

  it('does not count a broadcast FM channel the AT-D890UV cable Write leaves out', async () => {
    const library = libraryOf([
      channel('default', 'fm', 98_000_000),
      { ...channel('default', 'fm', 145_500_000), id: 'two-metres' },
    ]);
    const prepared = await prepare('radio-io-at-d890uv', library, {
      defaultForbidTransmit: 'forbid',
    } as BuildExportSettings);
    expect(prepared.warnings.find((row) => row.kind === 'build_default')).toMatchObject({
      changedCount: 1,
    });
  });

  it.each([
    { profileId: 'radio-io-dm32uv', include: true },
    { profileId: 'radio-io-dm32uv', include: false },
    { profileId: 'radio-io-at-d890uv', include: true },
    { profileId: 'radio-io-at-d890uv', include: false },
  ])(
    '$profileId zone scan list follows the library zone default (include: $include)',
    async ({ profileId, include }) => {
      const prepared = await prepareWithZoneScanList(
        profileId,
        libraryOf([channel('allow', 'fm', 145_500_000)], {
          zoneDefaults: { includeInZoneDerivedScanList: include },
        }),
      );
      // With no zone list, both radios still get one placeholder list under another name.
      const names = (prepared.organisation.scanLists ?? []).map((list) => list.wireName);
      expect(names.includes('Zone')).toBe(include);
    },
  );
});

/** The receive-only bits of a channel record, as [offset, mask, record byte when it can transmit]. */
const SCAN_CHANNEL_CODECS = [
  {
    profileId: 'radio-io-dm32uv',
    encodeChannel: encodeDm32ChannelRecord,
    receiveOnlyBits: [[0x18, 0x08, 0x04]],
  },
  {
    profileId: 'radio-io-at-d890uv',
    encodeChannel: encodeAtD890ChannelRecord,
    receiveOnlyBits: [
      [0x09, 0x20, 0x00],
      [0x34, 0x08, 0x10],
    ],
  },
] as const;

describe.each(SCAN_CHANNEL_CODECS)(
  '$profileId "… Scan" channel',
  ({ profileId, encodeChannel, receiveOnlyBits }) => {
    async function written(libraryForbids?: boolean, exportSettings?: BuildExportSettings) {
      const prepared = await prepareWithZoneScanList(
        profileId,
        libraryOf([channel('allow', 'fm', 145_200_000)], {
          channelDefaults:
            libraryForbids === undefined
              ? undefined
              : { ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS, forbidTransmit: libraryForbids },
        }),
        exportSettings,
      );
      const scanChannels = prepared.channels.filter((row) => row.wireName === 'Zone Scan');
      expect(scanChannels).toHaveLength(1);
      const lists = prepared.organisation.scanLists!;
      expect(lists.map((list) => list.wireName)).toEqual(['Zone']);
      const members = prepared.channels.filter((row) => !row.empty && row !== scanChannels[0]);
      return {
        slot: scanChannels[0]!.slotIndex,
        memberSlots: members.map((row) => row.slotIndex),
        record: encodeChannel(scanChannels[0]!),
        list: lists[0]!,
      };
    }

    it.each([
      { name: 'nothing set', receiveOnly: false },
      { name: 'library allows', libraryForbids: false, receiveOnly: false },
      { name: 'library forbids', libraryForbids: true, receiveOnly: true },
      { name: 'build forbids', build: 'forbid', receiveOnly: true },
      {
        name: 'build allows, library forbids',
        libraryForbids: true,
        build: 'allow',
        receiveOnly: false,
      },
    ] as const)('$name: receive only $receiveOnly', async (row) => {
      const { record } = await written(
        'libraryForbids' in row ? row.libraryForbids : undefined,
        'build' in row ? { defaultForbidTransmit: row.build } : undefined,
      );
      // Only the receive-only bits may differ from what is written with nothing set.
      const expected = (await written()).record.slice();
      for (const [offset, mask, canTransmit] of receiveOnlyBits) {
        expect(expected[offset]).toBe(canTransmit);
        if (row.receiveOnly) expected[offset] = canTransmit | mask;
      }
      expect(record).toEqual(expected);
    });

    it('receive only: its scan list is still written, and is the same', async () => {
      const { slot, memberSlots, record, list } = await written(true);
      expect(list.channelNumbers).toEqual(memberSlots);
      expect(list.designatedTxChannel).toBe(slot);
      const open = await written();
      expect(list).toEqual(open.list);
      if (profileId === 'radio-io-dm32uv') {
        const bytes = encodeDm32ScanList(list);
        // PTT goes out on the channel last heard, under that channel's own transmit setting.
        expect(bytes[0x0c]).toBe(0x13);
        expect(Array.from(bytes.subarray(0x0e, 0x1a))).toEqual(new Array(12).fill(0));
        expect(bytes[0x1a]! | (bytes[0x1b]! << 8)).toBe(memberSlots[0]);
      } else {
        // The AT-D890 list names no transmit channel: the "… Scan" channel's record names the list.
        const bytes = encodeAtD890ScanListRecord(list);
        expect(bytes[0x30]! | (bytes[0x31]! << 8)).toBe(memberSlots[0]! - 1);
        expect(record[0x1b]).toBe(0); // first list
      }
    });
  },
);
