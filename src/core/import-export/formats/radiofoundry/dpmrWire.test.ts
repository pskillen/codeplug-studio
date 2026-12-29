import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import { describe, expect, it } from 'vitest';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import { newChannel, newOwnDigitalId } from '@core/domain/factories.ts';
import type { AssembledBuild, AssembledChannel } from '@core/services/assemble.ts';
import type { Channel, ChannelModeProfileDpmr, OwnDigitalId } from '@core/models/library.ts';
import { radiofoundryExportAdapter } from './adapter.ts';
import { radioFoundryNameCheck } from './channelTags.ts';
import { ZONE_BITMAP, ZONE_BITMAP_SIZE, channelSlotAddress } from './layout.ts';
import { RADIOFOUNDRY_KIND_DPMR } from './dpmr.ts';
import { parseRadioFoundryCodeplug } from './parse.ts';
import { RADIOFOUNDRY_DPMR_FIRMWARE_NOTE, serialiseRadioFoundryCodeplug } from './serialise.ts';
import {
  firstSettingsEntry,
  readRadioFoundrySettingsArea,
  settingsAreaSector,
} from './settingsArea.ts';

const FM = {
  mode: 'fm',
  squelch: null,
  rxTone: 'none',
  txTone: 'none',
  bandwidthKHz: 12.5,
} as const;

function channel(
  name: string,
  profiles: Channel['modeProfiles'],
  primary?: Channel['primaryMode'],
): AssembledChannel {
  const entity: Channel = {
    ...newChannel('p', name),
    rxFrequency: 434_000_000,
    txFrequency: 434_000_000,
    primaryMode: primary,
    modeProfiles: profiles,
  };
  return { entity, wireName: name };
}

function dmrId(): OwnDigitalId {
  return { ...newOwnDigitalId('p', 'dmr', 'MM9PDY', 2_351_234), isDefault: true };
}

function assembled(overrides: Partial<AssembledBuild> = {}): AssembledBuild {
  return {
    buildId: 'b',
    formatId: 'radiofoundry',
    profileId: 'radiofoundry-dm32uv',
    buildName: 'DM-32',
    channels: [],
    zones: [],
    scanLists: [],
    talkGroups: [],
    digitalContacts: [],
    analogContacts: [],
    rxGroupLists: [],
    ownDigitalIds: [dmrId()],
    ...overrides,
  };
}

function recordOf(bytes: Uint8Array, number: number): Uint8Array {
  const at = channelSlotAddress(number).record;
  return bytes.subarray(at, at + 56);
}

function nameOf(record: Uint8Array): string {
  const end = record.subarray(0, 16).indexOf(0xff);
  return new TextDecoder().decode(record.subarray(0, end < 0 ? 16 : end));
}

function messages(image: { warnings: Parameters<typeof formatExportWarning>[0][] }): string[] {
  return image.warnings.map(formatExportWarning);
}

function dpmrProfile(partial: Partial<ChannelModeProfileDpmr> = {}): ChannelModeProfileDpmr {
  return {
    mode: 'dpmr',
    addressing: null,
    channelCode: null,
    commonId: null,
    calledId: null,
    ownId: null,
    squelchMode: null,
    ...partial,
  };
}

describe('RadioFoundry dPMR export', () => {
  it('writes a receive-only DMR stand-in and a kind-7 tag with the zero block for defaults', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('PMR', [dpmrProfile()])] }),
    );
    const record = recordOf(image.bytes, 1);
    expect(nameOf(record)).toBe('PMR');
    expect(record[0x18]).toBe(1);
    expect(record[0x33]! & 0x04).toBe(0x04);
    const tag = image.modeSettings!.channelTags.get(1)!;
    const check = radioFoundryNameCheck(record.subarray(0, 16));
    expect([...tag]).toEqual([7, 0xff, check & 0xff, check >> 8, 0x01, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
    expect(image.modeSettings).toMatchObject({ hasDpmr: true, hasNxdn: false });
  });

  it('writes initial addressing with an explicit channel code and Common ID', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [channel('PMR', [dpmrProfile({ channelCode: 17, commonId: 255 })])],
      }),
    );
    expect([...image.modeSettings!.channelTags.get(1)!.subarray(5)]).toEqual([
      0x02, 17, 255, 0, 0, 0, 0, 0, 0,
    ]);
  });

  it('writes configured addressing: called and own number as 24-bit addresses', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          channel('Cfg', [
            dpmrProfile({
              addressing: 'configured',
              calledId: '999****',
              ownId: '1234567',
              squelchMode: 'all',
            }),
          ]),
        ],
      }),
    );
    expect([...image.modeSettings!.channelTags.get(1)!.subarray(5)]).toEqual([
      0x05, 0, 0, 0x67, 0x67, 0xdf, 0xfd, 0x91, 0x1b,
    ]);
  });

  it('calls every station when configured with no called ID', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('Cfg', [dpmrProfile({ addressing: 'configured' })])] }),
    );
    expect([...image.modeSettings!.channelTags.get(1)!.subarray(8)]).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('clears the transmit flag for a receive-only channel', () => {
    const row = channel('Listen', [dpmrProfile()]);
    row.entity.forbidTransmit = 'forbid';
    const image = serialiseRadioFoundryCodeplug(assembled({ channels: [row] }));
    expect(image.modeSettings!.channelTags.get(1)![4]).toBe(0x00);
  });

  it('writes a value it cannot hold as not set, with a warning', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          channel('Bad', [
            dpmrProfile({
              addressing: 'configured',
              channelCode: 99,
              calledId: 'abc',
              ownId: '123456*',
            }),
          ]),
        ],
      }),
    );
    expect([...image.modeSettings!.channelTags.get(1)!.subarray(5)]).toEqual([
      0x01, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const lines = messages(image);
    expect(lines.some((line) => line.includes('channel code 99'))).toBe(true);
    expect(lines.some((line) => line.includes('called ID "abc"'))).toBe(true);
    expect(lines.some((line) => line.includes('own ID "123456*"'))).toBe(true);
  });

  it('does not warn about the two IDs of an Initial channel', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          channel('Initial', [
            dpmrProfile({ addressing: 'initial', calledId: '0000000', ownId: 'abc' }),
          ]),
        ],
      }),
    );
    expect(messages(image).filter((line) => line.includes('ID'))).toEqual([]);
  });

  it('warns for a stored 0000000, which the radio reads as every station', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          channel('Zero', [dpmrProfile({ addressing: 'configured', calledId: '0000000' })]),
        ],
      }),
    );
    expect(messages(image).some((line) => line.includes('called ID "0000000"'))).toBe(true);
  });

  it('splits a multi-mode channel into one channel per mode', () => {
    const hotspot = channel('Hotspot', [FM, dpmrProfile()]);
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [hotspot],
        zones: [{ zoneId: 'z', wireName: 'Home', memberChannelIds: [hotspot.entity.id] }],
      }),
    );
    expect([1, 2].map((n) => nameOf(recordOf(image.bytes, n)))).toEqual([
      'Hotspot-F',
      'Hotspot-DP',
    ]);
    expect([...image.modeSettings!.channelTags.entries()].map(([n, tag]) => [n, tag[0]])).toEqual([
      [2, RADIOFOUNDRY_KIND_DPMR],
    ]);
    const zone = ZONE_BITMAP + ZONE_BITMAP_SIZE + 16;
    expect([0, 2, 4].map((at) => image.bytes[zone + at])).toEqual([1, 2, 0]);
  });

  it('keeps dPMR when it is the main mode and modes are not split', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('Hub', [FM, dpmrProfile()], 'dpmr')] }),
      { expandModes: false },
    );
    expect(image.modeSettings!.channelTags.get(1)![0]).toBe(RADIOFOUNDRY_KIND_DPMR);
    expect(messages(image)).toContain('Channel "Hub" has more than one mode; kept dPMR.');
  });

  it.each([true, false])('still drops a mode it does not store, split %s', (expandModes) => {
    const dstar = defaultModeProfile('dstar');
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('D-Star only', [dstar]), channel('Both', [FM, dstar])] }),
      { expandModes },
    );
    expect(messages(image)).toEqual(
      expect.arrayContaining([
        `Channel "D-Star only" was dropped. This codeplug can't store its mode.`,
        `Channel "Both" mode dstar was dropped. This codeplug can't store it.`,
      ]),
    );
  });
});

describe('RadioFoundry dPMR file and import', () => {
  const build = assembled({
    channels: [
      channel('Initial', [dpmrProfile({ channelCode: 5, commonId: 12, squelchMode: 'all' })]),
      channel('Cfg', [
        dpmrProfile({ addressing: 'configured', calledId: '123456*', ownId: '0000042' }),
      ]),
      channel('Stars', [dpmrProfile({ addressing: 'configured', calledId: '*******' })]),
      channel('FM', [FM]),
    ],
  });

  it('writes the tags into the file settings area, with the firmware note', () => {
    const file = radiofoundryExportAdapter.serialise(build);
    const area = readRadioFoundrySettingsArea(settingsAreaSector(file.bytes));
    expect(area.state).toBe('valid');
    expect(firstSettingsEntry(area, 0x0400)?.value[0]).toBe(RADIOFOUNDRY_KIND_DPMR);
    expect(messages(file)).toContain(RADIOFOUNDRY_DPMR_FIRMWARE_NOTE);
  });

  it('reads its own file back as dPMR channels', () => {
    const parsed = parseRadioFoundryCodeplug(radiofoundryExportAdapter.serialise(build).bytes, 'p');
    const [initial, cfg, stars, fm] = parsed.channels;
    expect(initial).toMatchObject({
      name: 'Initial',
      primaryMode: 'dpmr',
      forbidTransmit: 'default',
    });
    expect(initial!.modeProfiles).toEqual([
      dpmrProfile({ channelCode: 5, commonId: 12, squelchMode: 'all' }),
    ]);
    expect(cfg!.modeProfiles).toEqual([
      dpmrProfile({ addressing: 'configured', calledId: '123456*', ownId: '0000042' }),
    ]);
    expect(stars!.modeProfiles).toEqual([
      dpmrProfile({ addressing: 'configured', calledId: '*******' }),
    ]);
    expect(fm!.modeProfiles.map((profile) => profile.mode)).toEqual(['fm']);
    expect(parsed.warnings.some((line) => line.includes('dPMR peer to peer'))).toBe(false);
  });
});
