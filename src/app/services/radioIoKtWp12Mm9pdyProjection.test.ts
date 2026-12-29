import { describe, expect, it } from 'vitest';
import { withExportEligibleDefaults } from '@core/domain/channelTestHelpers.ts';
import { newChannel, newRadioBuildForProfile, newZone } from '@core/domain/factories.ts';
import { upsertOverride } from '@core/domain/formatBuildOverrides.ts';
import { seedZoneGroupingFromLibrary } from '@core/domain/zoneGroupingLayout.ts';
import { getFormatProfiles } from '@core/import-export/formatProfiles.ts';
import {
  DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS,
  type ChannelBehaviourDefaults,
} from '@core/models/channelBehaviourDefaults.ts';
import type { BuildExportSettings } from '@core/models/radioBuild.ts';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import type { Channel, Zone } from '@core/models/library.ts';
import {
  assemble,
  exportChannelEligibilityWarnings,
  type LibrarySlice,
} from '@core/services/assemble.ts';
import { buildBlankImage } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/__fixtures__/syntheticImage.ts';
import { ADDRESS, CHANNEL_SIZE } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/layout.ts';
import { buildLoad } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/loadImage.ts';
import { decodeChannel } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/records.ts';
import { buildRadioWriteProjection } from './radioIoWriteProjection.ts';

const PROFILE = 'radio-io-kt-wp12-mm9pdy';

function ch(id: string, mhz: number, over: Partial<Channel> = {}): Channel {
  return withExportEligibleDefaults({
    ...newChannel('p1', `Name ${id}`, `GB3${id.toUpperCase()}`),
    id,
    rxFrequency: Math.round(mhz * 1e6),
    txFrequency: Math.round(mhz * 1e6),
    ...over,
  });
}
const zone = (id: string, name: string, ids: string[]): Zone => ({
  ...newZone('p1', name),
  id,
  members: ids.map((channelId) => ({ kind: 'channel' as const, channelId })),
});

interface ProjectOptions {
  profileId?: string;
  libraryDefaults?: Partial<ChannelBehaviourDefaults>;
  settings?: BuildExportSettings;
}

function project(
  channels: Channel[],
  zones: Zone[] = [],
  pins: Record<string, number> = {},
  { profileId = PROFILE, libraryDefaults, settings }: ProjectOptions = {},
) {
  const library: LibrarySlice = {
    channels,
    zones,
    scanLists: [],
    talkGroups: [],
    digitalContacts: [],
    analogContacts: [],
    rxGroupLists: [],
    aprsConfiguration: null,
    ...(libraryDefaults
      ? { channelDefaults: { ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS, ...libraryDefaults } }
      : {}),
  };
  const { build, egress } = newRadioBuildForProfile('p1', profileId);
  build.layout = { sections: [seedZoneGroupingFromLibrary(library)] };
  // The build normally leaves these out before the projection; it may be told not to.
  build.exportSettings = {
    ...build.exportSettings,
    hideChannelsOutsideFrequencyRange: false,
    ...settings,
  };
  for (const [id, orderOrSlot] of Object.entries(pins)) {
    build.channelOverrides = upsertOverride(build.channelOverrides, id, { orderOrSlot });
  }
  const assembled = assemble(build, library, {
    formatId: egress.formatId,
    profileId: egress.profileId,
  });
  const out = buildRadioWriteProjection(assembled, build, library, egress);
  const warnings = [...out.warnings, ...exportChannelEligibilityWarnings(build, library)];
  return { ...out, texts: warnings.map(formatExportWarning) };
}

const dmr = {
  modeProfiles: [{ ...(newChannel('p1', 'x', '').modeProfiles[0] as object), mode: 'dmr' }],
  primaryMode: 'dmr',
} as unknown as Partial<Channel>;

describe('KT-WP12 MM9PDY projection', () => {
  it('writes zones by channel number and a scan flag on each channel', () => {
    const { channels, organisation } = project(
      [ch('a', 145.5), ch('b', 433.5, { scanInclusion: 'skip' } as Partial<Channel>)],
      [zone('z1', 'Local', ['b', 'a']), zone('z2', 'UHF', ['b'])],
    );
    expect(channels.map((c) => [c.slotIndex, c.scanAdd])).toEqual([
      [1, true],
      [2, false],
    ]);
    expect(organisation).toEqual({
      zones: [
        { wireName: 'Local', channelNumbers: [2, 1] },
        { wireName: 'UHF', channelNumbers: [2] },
      ],
    });
  });

  it('leaves out and names what the radio can’t hold, and closes the gap', () => {
    const { channels, organisation, texts } = project(
      [ch('a', 145.5), ch('dv', 145.6, dmr), ch('air', 121.5), ch('b', 433.5)],
      [zone('z1', 'Local', ['dv', 'b']), zone('z2', 'Digital', ['dv'])],
    );
    expect(channels.map((c) => [c.slotIndex, c.rxHz])).toEqual([
      [1, 145_500_000],
      [2, 433_500_000],
    ]);
    expect(organisation.zones).toEqual([{ wireName: 'Local', channelNumbers: [2] }]);
    expect(texts).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/unsupported mode\(s\): Name dv$/),
        expect.stringMatching(/^GB3AIR — Name air was left out: .*outside 134 to 174/),
      ]),
    );
  });

  it('names the channels past 256, whether counted there or pinned there', () => {
    const many = Array.from({ length: 258 }, (_, i) => ch(`c${i + 1}`, 145.5));
    const over = project(many);
    expect(over.channels).toHaveLength(256);
    expect(over.texts.filter((t) => /holds 256 channels/.test(t))).toHaveLength(2);

    const pinned = project([ch('a', 145.5), ch('b', 145.6)], [], { a: 1, b: 300 });
    expect(pinned.channels.map((c) => c.slotIndex)).toEqual([1]);
    expect(pinned.texts).toContainEqual(expect.stringMatching(/^GB3B — Name b was left out/));
  });

  it('names the zones past 16 and still writes their channels', () => {
    const zones = Array.from({ length: 17 }, (_, i) =>
      zone(`z${i}`, `Zone ${String(i + 1).padStart(2, '0')}`, ['a']),
    );
    const { organisation, channels, texts } = project([ch('a', 145.5)], zones);
    expect(organisation.zones).toHaveLength(16);
    expect(channels).toHaveLength(1);
    expect(texts).toContainEqual(expect.stringMatching(/^Zone "Zone 17" was left out/));
  });

  it('writes names the radio can show, and says which changed', () => {
    const { channels, organisation, texts } = project(
      [ch('a', 145.5, { name: 'Café', callsign: '' })],
      [zone('z1', 'A very long zone name', ['a'])],
    );
    expect(channels[0]!.wireName).toMatch(/^[ -~]+$/);
    expect(organisation.zones![0]!.wireName.length).toBeLessThanOrEqual(12);
    expect(texts.some((t) => t.includes('Caf'))).toBe(true);
    expect(texts.some((t) => t.includes('A very long zone name'))).toBe(true);
  });

  describe('forbid transmit and busy lock', () => {
    /** As the record sent to the radio has them. */
    const both = (over: Partial<Channel>, opts: ProjectOptions) => {
      const { channels } = project([ch('a', 145.5, over)], [], {}, opts);
      const { image } = buildLoad({
        channels,
        zones: [],
        radioImage: buildBlankImage(),
        memory: 'blank',
      });
      const record = decodeChannel(
        0,
        image.subarray(ADDRESS.CHANNELS, ADDRESS.CHANNELS + CHANNEL_SIZE),
      );
      if (record.state !== 'ok') throw new Error(`The channel's record is ${record.state}`);
      return [!record.value.transmitAllowed, record.value.busyLock === 'carrier'];
    };
    const forbidAndLock = { forbidTransmit: true, txPermit: 'busyLock' } as const;

    it('come from the library when neither the channel nor the build says', () => {
      expect(both({}, {})).toEqual([false, false]);
      expect(both({}, { libraryDefaults: forbidAndLock })).toEqual([true, true]);
    });

    it('come from the channel over the library', () => {
      expect(both({ forbidTransmit: 'forbid', txPermit: 'busyLock' }, {})).toEqual([true, true]);
      expect(
        both(
          { forbidTransmit: 'allow', txPermit: 'permitAlways' },
          { libraryDefaults: forbidAndLock },
        ),
      ).toEqual([false, false]);
    });

    it('come from the build over the library', () => {
      const forbidAndLockBuild = {
        defaultForbidTransmit: 'forbid',
        defaultTxPermit: 'busyLock',
      } as const;
      const openBuild = {
        defaultForbidTransmit: 'allow',
        defaultTxPermit: 'permitAlways',
      } as const;
      expect(both({}, { settings: forbidAndLockBuild })).toEqual([true, true]);
      expect(both({}, { libraryDefaults: forbidAndLock, settings: openBuild })).toEqual([
        false,
        false,
      ]);
      // The channel's own setting beats the build, both ways round.
      expect(
        both({ forbidTransmit: 'forbid', txPermit: 'busyLock' }, { settings: openBuild }),
      ).toEqual([true, true]);
      expect(
        both(
          { forbidTransmit: 'allow', txPermit: 'permitAlways' },
          { settings: forbidAndLockBuild },
        ),
      ).toEqual([false, false]);
    });

    // The library's defaults on the other radios' writes: src/test/radioIoLibraryDefaults.test.ts.
    it.each(
      getFormatProfiles('radio-io')
        .map((p) => p.profileId)
        .filter((id) => id !== PROFILE),
    )('put no busy lock in a write to %s', (profileId) => {
      const channels = [ch('a', 145.5), ch('b', 145.6, { txPermit: 'busyLock' })];
      const written = project(
        channels,
        [zone('z1', 'Local', ['a', 'b'])],
        {},
        { profileId, libraryDefaults: forbidAndLock },
      ).channels;
      expect(written.length).toBeGreaterThan(0);
      expect(written.some((c) => 'busyLock' in c)).toBe(false);
    });
  });
});
