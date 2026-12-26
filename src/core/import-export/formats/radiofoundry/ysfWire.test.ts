import { describe, expect, it } from 'vitest';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import { newChannel, newOwnDigitalId } from '@core/domain/factories.ts';
import type { AssembledBuild, AssembledChannel } from '@core/services/assemble.ts';
import type { Channel, ChannelModeProfileYsf, OwnDigitalId } from '@core/models/library.ts';
import { radiofoundryExportAdapter } from './adapter.ts';
import { writeRadioFoundryChannelTag } from './channelTags.ts';
import {
  SETTINGS_AREA_ADDRESS,
  ZONE_BITMAP,
  ZONE_BITMAP_SIZE,
  channelSlotAddress,
} from './layout.ts';
import { parseRadioFoundryCodeplug } from './parse.ts';
import {
  RADIOFOUNDRY_YSF_FIRMWARE_NOTE,
  RADIOFOUNDRY_YSF_NO_CALLSIGN_FILE_NOTE,
  RADIOFOUNDRY_YSF_NO_CALLSIGN_NOTE,
  serialiseRadioFoundryCodeplug,
} from './serialise.ts';
import {
  firstSettingsEntry,
  readRadioFoundrySettingsArea,
  settingsAreaSector,
} from './settingsArea.ts';
import { encodeRadioFoundrySettingsSector } from './settingsAreaWrite.ts';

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

function ysfProfile(partial: Partial<ChannelModeProfileYsf> = {}): ChannelModeProfileYsf {
  return { mode: 'ysf', dgId: null, wiresDtmfId: '', ...partial };
}

function ysfId(callsign = 'N0CALL'): OwnDigitalId {
  return { ...newOwnDigitalId('p', 'ysf', 'Home', callsign), isDefault: true };
}

function tagOf(image: ReturnType<typeof serialiseRadioFoundryCodeplug>, number: number) {
  return [...image.modeSettings!.channelTags.get(number)!];
}

describe('RadioFoundry YSF export', () => {
  // `T3 Ops` has the name check 0x1687 in RadioFoundry's tests/vectors/channel-modes.txt.
  it('writes a receive-only DMR stand-in and a kind-103 tag', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [channel('T3 Ops', [ysfProfile({ dgId: 12 })])],
        ownDigitalIds: [dmrId(), ysfId()],
      }),
    );
    const record = recordOf(image.bytes, 1);
    expect(nameOf(record)).toBe('T3 Ops');
    expect(record[0x18]).toBe(1);
    expect(record[0x33]! & 0x04).toBe(0x04);
    // No contact, per-channel ID or RX list.
    expect([record[0x2e], record[0x2f], record[0x26], record[0x2b]]).toEqual([0, 0, 0, 0]);
    expect(tagOf(image, 1)).toEqual([0x67, 0xff, 0x87, 0x16, 0x01, 0x0c, 0x00, 0x00]);
    expect(image.modeSettings).toMatchObject({ hasYsf: true, hasM17: false });
    expect(messages(image).filter((line) => /YSF|DG-ID/.test(line))).toEqual([]);
  });

  it('writes the RX DG-ID and the PTT voice', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [
          channel('Both', [ysfProfile({ dgId: 1, rxDgId: 2, voiceMode: 'dn' })]),
          channel('Wide', [ysfProfile({ rxDgId: 99, voiceMode: 'vw' })]),
          channel('Unset', [ysfProfile()]),
        ],
      }),
    );
    expect([1, 2, 3].map((n) => tagOf(image, n).slice(5))).toEqual([
      [1, 2, 0],
      [0, 0x63, 1],
      [0, 0, 0],
    ]);
  });

  it('clears the transmit flag for a receive-only channel', () => {
    const row = channel('Listen', [ysfProfile()]);
    row.entity.forbidTransmit = 'forbid';
    expect(tagOf(serialiseRadioFoundryCodeplug(assembled({ channels: [row] })), 1)[4]).toBe(0);
  });

  it('writes a DG-ID it cannot hold as 0, with a warning', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('Bad', [ysfProfile({ dgId: 100, rxDgId: -1 })])] }),
    );
    expect(tagOf(image, 1).slice(5)).toEqual([0, 0, 0]);
    expect(messages(image)).toContain(
      'Channel "Bad" TX DG-ID 100 is outside 0-99 and was written as 0.',
    );
    expect(messages(image)).toContain(
      'Channel "Bad" RX DG-ID -1 is outside 0-99 and was written as 0.',
    );
  });

  it('says a WIRES-X DTMF ID is left out', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('Node', [ysfProfile({ wiresDtmfId: '12345' })])] }),
    );
    expect(messages(image)).toContain(
      'Channel "Node": this codeplug does not store a WIRES-X DTMF ID, so it was left out.',
    );
  });

  it('splits a multi-mode channel into one channel per mode, in its zone', () => {
    const hotspot = channel('Hotspot', [FM, ysfProfile()]);
    const image = serialiseRadioFoundryCodeplug(
      assembled({
        channels: [hotspot],
        zones: [{ zoneId: 'z', wireName: 'Home', memberChannelIds: [hotspot.entity.id] }],
      }),
    );
    expect([1, 2].map((n) => nameOf(recordOf(image.bytes, n)))).toEqual(['Hotspot-F', 'Hotspot-Y']);
    expect([...image.modeSettings!.channelTags.keys()]).toEqual([2]);
    const zone = ZONE_BITMAP + ZONE_BITMAP_SIZE + 16;
    expect([0, 2, 4].map((at) => image.bytes[zone + at])).toEqual([1, 2, 0]);
  });

  it('keeps YSF when it is the main mode and modes are not split', () => {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('Hub', [FM, ysfProfile()], 'ysf')] }),
      { expandModes: false },
    );
    expect(tagOf(image, 1)[0]).toBe(103);
    expect(messages(image)).toContain('Channel "Hub" has more than one mode; kept YSF.');
  });
});

describe('RadioFoundry YSF callsign', () => {
  const channels = [channel('YSF', [ysfProfile()])];

  it('writes the default YSF callsign into 0x0A67 of a file', () => {
    const build = assembled({ channels, ownDigitalIds: [dmrId(), ysfId()] });
    const file = radiofoundryExportAdapter.serialise(build);
    const area = readRadioFoundrySettingsArea(settingsAreaSector(file.bytes));
    expect([...firstSettingsEntry(area, 0x0a67)!.value]).toEqual([
      0x4e, 0x30, 0x43, 0x41, 0x4c, 0x4c, 0, 0, 0, 0,
    ]);
    expect(messages(file)).toContain(RADIOFOUNDRY_YSF_FIRMWARE_NOTE);
    expect(messages(file)).not.toContain(RADIOFOUNDRY_YSF_NO_CALLSIGN_FILE_NOTE);
  });

  it('warns without one, and does not take the callsign of another mode', () => {
    const m17 = { ...newOwnDigitalId('p', 'm17', 'Home', 'N0CALL'), isDefault: true };
    const build = assembled({ channels, ownDigitalIds: [dmrId(), m17] });
    const image = serialiseRadioFoundryCodeplug(build);
    expect(image.modeSettings!.ysfCallsignRecord).toBeUndefined();
    const warning = image.warnings.find(
      (row) => row.kind === 'general' && row.message === RADIOFOUNDRY_YSF_NO_CALLSIGN_NOTE,
    );
    expect(warning).toBeDefined();
    // A problem, not an info note.
    expect(warning).not.toMatchObject({ severity: 'info' });

    const file = radiofoundryExportAdapter.serialise(build);
    const area = readRadioFoundrySettingsArea(settingsAreaSector(file.bytes));
    expect(firstSettingsEntry(area, 0x0a67)).toBeUndefined();
    expect(messages(file)).toContain(RADIOFOUNDRY_YSF_NO_CALLSIGN_FILE_NOTE);
    expect(messages(file)).not.toContain(RADIOFOUNDRY_YSF_NO_CALLSIGN_NOTE);
  });

  it('says nothing about YSF when no channel uses it', () => {
    const image = serialiseRadioFoundryCodeplug(assembled({ channels: [channel('FM', [FM])] }));
    expect(messages(image).filter((line) => line.includes('YSF'))).toEqual([]);
  });
});

describe('RadioFoundry YSF import', () => {
  /** A file whose first channel is `base` under the tag `flags` + `tail` (all but the header). */
  function fileWithTag(
    flags: number,
    tail: number[],
    options: { base?: Channel['modeProfiles']; callsign?: number[] } = {},
  ): Uint8Array {
    const image = serialiseRadioFoundryCodeplug(
      assembled({ channels: [channel('YSF', options.base ?? [ysfProfile()])] }),
    );
    const tag = writeRadioFoundryChannelTag({
      kind: 103,
      system: null,
      storedName: recordOf(image.bytes, 1).subarray(0, 16),
      txAllowed: false,
      block: Uint8Array.from(tail),
    });
    tag[4] = flags;
    const encoded = encodeRadioFoundrySettingsSector([
      { key: 0x0400, value: tag },
      ...(options.callsign ? [{ key: 0x0a67, value: Uint8Array.from(options.callsign) }] : []),
    ]);
    if (!encoded.ok) throw new Error('overflow');
    const bytes = image.bytes.slice();
    bytes.set(encoded.sector, SETTINGS_AREA_ADDRESS);
    return bytes;
  }

  it('reads its own file back', () => {
    const build = assembled({
      channels: [
        channel('Send 12', [ysfProfile({ dgId: 12 })]),
        channel('Wide', [ysfProfile({ dgId: 1, rxDgId: 2, voiceMode: 'vw' })]),
        channel('FM', [FM]),
      ],
      ownDigitalIds: [dmrId(), ysfId('N0CALL-7')],
    });
    build.channels[1]!.entity.forbidTransmit = 'forbid';
    const parsed = parseRadioFoundryCodeplug(radiofoundryExportAdapter.serialise(build).bytes, 'p');
    const [send, wide, fm] = parsed.channels;
    expect(send).toMatchObject({ name: 'Send 12', primaryMode: 'ysf', forbidTransmit: 'allow' });
    expect(send!.modeProfiles).toEqual([ysfProfile({ dgId: 12, rxDgId: 0, voiceMode: 'dn' })]);
    expect(wide).toMatchObject({ primaryMode: 'ysf', forbidTransmit: 'forbid' });
    expect(wide!.modeProfiles).toEqual([ysfProfile({ dgId: 1, rxDgId: 2, voiceMode: 'vw' })]);
    expect(fm!.primaryMode).toBe('fm');
    expect(parsed.ownDigitalIds.filter((row) => row.protocol === 'ysf')).toMatchObject([
      { callsign: 'N0CALL-7', isDefault: true },
    ]);
    expect(parsed.warnings.filter((line) => line.includes('YSF'))).toEqual([]);
  });

  it.each([
    ['no block', 1, [], { dgId: 0, rxDgId: 0, voiceMode: 'dn' }],
    ['a two-byte block', 1, [7, 0], { dgId: 7, rxDgId: 0, voiceMode: 'dn' }],
    ['a DG-ID above 99', 1, [0x64, 0xff, 0], { dgId: 0, rxDgId: 0, voiceMode: 'dn' }],
    ['unknown flag bits', 1, [1, 2, 0xfe], { dgId: 1, rxDgId: 2, voiceMode: 'dn' }],
    ['a longer block', 1, [1, 2, 1, 0xaa, 0xbb], { dgId: 1, rxDgId: 2, voiceMode: 'vw' }],
    ['a fallback', 5, [9, 9, 9, 9, 1, 2, 1], { dgId: 1, rxDgId: 2, voiceMode: 'vw' }],
  ] as const)('reads a tag with %s', (_what, flags, tail, profile) => {
    const parsed = parseRadioFoundryCodeplug(fileWithTag(flags, [...tail]), 'p');
    expect(parsed.channels[0]!.modeProfiles).toEqual([ysfProfile(profile)]);
  });

  it('reads a lower case callsign record as no callsign', () => {
    const parsed = parseRadioFoundryCodeplug(
      fileWithTag(1, [0, 0, 0], { callsign: [0x6e, 0x30, 0x63] }),
      'p',
    );
    expect(parsed.ownDigitalIds.some((row) => row.protocol === 'ysf')).toBe(false);
  });

  it('reports a YSF tag over a record that is a channel of its own', () => {
    const parsed = parseRadioFoundryCodeplug(fileWithTag(3, [1, 2, 0], { base: [FM] }), 'p');
    expect(parsed.channels[0]!.primaryMode).toBe('fm');
    expect(parsed.warnings.join(' ')).toContain('YSF conventional');
  });
});
