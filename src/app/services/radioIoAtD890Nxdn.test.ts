import { describe, expect, it } from 'vitest';
import { newChannel, newRadioBuildForProfile, newZone } from '@core/domain/factories.ts';
import { withExportEligibleDefaults } from '@core/domain/channelTestHelpers.ts';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import type {
  Channel,
  ChannelModeProfile,
  NumericOwnDigitalId,
  OwnDigitalId,
} from '@core/models/library.ts';
import { assemble, type LibrarySlice } from '@core/services/assemble.ts';
import { encodeAtD890ChannelRecord } from '@integrations/radio-io/radios/at-d890uv/channelCodec.ts';
import {
  ATD890_NXDN_OWN_ID_NOT_WRITTEN_NOTICE,
  buildRadioWriteProjection,
} from './radioIoWriteProjection.ts';

const PROJECT = 'p1';

const DMR: ChannelModeProfile = {
  mode: 'dmr',
  dmrMode: null,
  colourCode: 3,
  timeslot: 2,
  ownDigitalIdId: null,
  contactRef: null,
  rxGroupListId: null,
  sendTalkerAlias: 'default',
};
const FM: ChannelModeProfile = {
  mode: 'fm',
  rxTone: 'none',
  txTone: 'none',
  squelch: null,
  bandwidthKHz: 12.5,
  analogSquelchMode: 'default',
};
function nxdn(over: Partial<Extract<ChannelModeProfile, { mode: 'nxdn' }>> = {}) {
  return {
    mode: 'nxdn' as const,
    rxRan: 7,
    txRan: 5,
    ownDigitalIdId: null,
    contactRef: null,
    rxGroupListId: null,
    nxdnRate: 'nxdn96' as const,
    ...over,
  };
}

function channel(id: string, rxHz: number, profiles: ChannelModeProfile[]): Channel {
  return withExportEligibleDefaults({
    ...newChannel(PROJECT, id),
    id,
    rxFrequency: rxHz,
    txFrequency: rxHz,
    modeProfiles: profiles,
  });
}

function libraryOf(channels: Channel[], zoneChannels: Channel[] = channels): LibrarySlice {
  const zone = {
    ...newZone(PROJECT, 'Z'),
    id: 'zone-z',
    members: zoneChannels.map((ch) => ({ kind: 'channel' as const, channelId: ch.id })),
  };
  return {
    channels,
    zones: [zone],
    scanLists: [],
    talkGroups: [],
    digitalContacts: [],
    analogContacts: [],
    rxGroupLists: [],
    aprsConfiguration: null,
  };
}

/**
 * The same library with every NXDN profile removed and NXDN-only channels dropped from the channel
 * list: what the base wrote. The zone keeps every original member, so a dropped NXDN-only channel
 * stays in the zone's member list (as it would on the base) and the comparison covers that path.
 */
function withoutNxdn(library: LibrarySlice): LibrarySlice {
  const channels = library.channels
    .map((ch) => ({ ...ch, modeProfiles: ch.modeProfiles.filter((p) => p.mode !== 'nxdn') }))
    .filter((ch) => ch.modeProfiles.length > 0);
  const out = libraryOf(channels);
  return { ...out, zones: library.zones };
}

function project(
  profileId: 'radio-io-at-d890uv-mm9pdy' | 'radio-io-at-d890uv',
  library: LibrarySlice,
  atD890Nxdn?: boolean,
) {
  const { build, egress } = newRadioBuildForProfile(PROJECT, profileId);
  const assembled = assemble(build, library, {
    formatId: egress.formatId,
    profileId: egress.profileId,
  });
  return buildRadioWriteProjection(
    assembled,
    build,
    library,
    egress,
    atD890Nxdn === undefined ? undefined : { atD890Nxdn },
  );
}

const dmrNxdn = channel('dmr-nxdn', 430_125_000, [DMR, nxdn()]);
const nxdnOnly = channel('nxdn-only', 430_250_000, [nxdn({ rxRan: 12, txRan: 13 })]);
const fmNxdn = channel('fm-nxdn', 145_500_000, [FM, nxdn({ nxdnRate: 'nxdn48' })]);
const plainDmr = channel('plain-dmr', 430_375_000, [DMR]);
const library = libraryOf([dmrNxdn, nxdnOnly, fmNxdn, plainDmr]);

function byName(projection: ReturnType<typeof project>) {
  return new Map(projection.channels.map((ch) => [ch.wireName, ch]));
}

function warningText(projection: ReturnType<typeof project>): string {
  return projection.warnings.map((w) => formatExportWarning(w)).join('\n');
}

describe('AT-D890 MM9PDY NXDN channel projection', () => {
  describe('radio reports NXDN enabled', () => {
    const projection = project('radio-io-at-d890uv-mm9pdy', library, true);
    const channels = byName(projection);

    it('keeps the NXDN-only channel as a digital channel with NXDN fields', () => {
      const ch = channels.get('nxdn-only');
      expect(ch).toBeDefined();
      expect(ch!.mode).toBe('digital');
      expect(ch!.nxdn).toEqual({ rxRan: 12, txRan: 13, rate: 'nxdn96' });
      expect(ch!.colorCode).toBeUndefined();
      expect(ch!.txContactId).toBeUndefined();
    });

    it('splits a channel with DMR and NXDN profiles into a DMR record and an NXDN record', () => {
      // The radio's protocol switch picks one; a record never holds both (D126).
      const dmr = channels.get('dmr-nxdn-D');
      expect(dmr!.mode).toBe('digital');
      expect(dmr!.colorCode).toBe(3);
      expect(dmr!.timeslot).toBe(2);
      expect(dmr!.nxdn).toBeUndefined();
      const nx = channels.get('dmr-nxdn-NX');
      expect(nx!.mode).toBe('digital');
      expect(nx!.colorCode).toBeUndefined();
      expect(nx!.nxdn).toEqual({ rxRan: 7, txRan: 5, rate: 'nxdn96' });
      expect(channels.has('dmr-nxdn')).toBe(false);
    });

    it('splits an FM + NXDN channel into an FM record and a D-Digital NXDN record', () => {
      // The firmware reads an A+D / D+A record as DMR, so an NXDN record never holds FM (#2092).
      const fm = channels.get('fm-nxdn-F');
      expect(fm!.mode).toBe('analog');
      expect(fm!.nxdn).toBeUndefined();
      expect(fm!.digitalProtocol).toBeUndefined();
      const nx = channels.get('fm-nxdn-NX');
      expect(nx!.mode).toBe('digital');
      expect(nx!.nxdn).toEqual({ rxRan: 7, txRan: 5, rate: 'nxdn48' });
      expect(nx!.digitalProtocol).toBe('nxdn');
      expect(channels.has('fm-nxdn')).toBe(false);
    });

    it('keeps FM with the DMR record of an FM + DMR + NXDN channel', () => {
      const fmDmrNxdn = channel('fm-dmr-nxdn', 430_625_000, [FM, DMR, nxdn()]);
      const out = byName(project('radio-io-at-d890uv-mm9pdy', libraryOf([fmDmrNxdn]), true));
      expect(out.get('fm-dmr-nxdn-D')!.mode).toBe('fixed-analog');
      expect(out.get('fm-dmr-nxdn-D')!.digitalProtocol).toBe('dmr');
      expect(out.get('fm-dmr-nxdn-NX')!.mode).toBe('digital');
      expect(out.get('fm-dmr-nxdn-NX')!.digitalProtocol).toBe('nxdn');
      expect([...out.keys()]).toHaveLength(2);
    });

    it('marks every digital record DMR or NXDN, and no analogue one', () => {
      expect(channels.get('nxdn-only')!.digitalProtocol).toBe('nxdn');
      expect(channels.get('dmr-nxdn-NX')!.digitalProtocol).toBe('nxdn');
      expect(channels.get('dmr-nxdn-D')!.digitalProtocol).toBe('dmr');
      expect(channels.get('plain-dmr')!.digitalProtocol).toBe('dmr');
    });

    it('encodes the marker at 0x7F: 0x52 NXDN, 0x51 DMR', () => {
      expect(encodeAtD890ChannelRecord(channels.get('nxdn-only')!)[0x7f]).toBe(0x52);
      expect(encodeAtD890ChannelRecord(channels.get('fm-nxdn-NX')!)[0x7f]).toBe(0x52);
      expect(encodeAtD890ChannelRecord(channels.get('dmr-nxdn-D')!)[0x7f]).toBe(0x51);
      expect(encodeAtD890ChannelRecord(channels.get('plain-dmr')!)[0x7f]).toBe(0x51);
      expect(encodeAtD890ChannelRecord(channels.get('fm-nxdn-F')!)[0x7f]).toBe(0);
    });

    it('leaves channels with no NXDN profile without nxdn', () => {
      expect(channels.get('plain-dmr')!.nxdn).toBeUndefined();
    });

    it('no longer warns that NXDN-only channels act as DMR; notes the FM + NXDN split', () => {
      const text = warningText(projection);
      expect(text).not.toContain('NXDN settings only');
      expect(text).toContain('1 channel(s) have analogue and NXDN settings');
      expect(text).toContain('separate analogue and NXDN channels');
    });

    it('omits a RAN outside 0-63 with a warning instead of failing', () => {
      const bad = channel('bad-ran', 430_500_000, [DMR, nxdn({ rxRan: 99, txRan: 4 })]);
      const out = project('radio-io-at-d890uv-mm9pdy', libraryOf([bad]), true);
      expect(out.channels.find((ch) => ch.nxdn)!.nxdn).toEqual({ txRan: 4, rate: 'nxdn96' });
      expect(warningText(out)).toContain('1 NXDN RAN value(s) are outside 0-63');
    });

    it('encodes the RAN and rate into the channel record', () => {
      const dto = channels.get('dmr-nxdn-NX')!;
      const record = encodeAtD890ChannelRecord(dto);
      expect(record[0x66]! & 1).toBe(1);
      expect(record[0x68]).toBe(5);
      expect(record[0x69]).toBe(7);
    });
  });

  describe('radio does not report NXDN enabled (gate off)', () => {
    const baseline = project('radio-io-at-d890uv-mm9pdy', withoutNxdn(library));

    for (const [label, flag] of [
      ['no context', undefined],
      ['explicitly false', false],
    ] as const) {
      it(`projects exactly what the base wrote (${label})`, () => {
        const off = project('radio-io-at-d890uv-mm9pdy', library, flag);
        expect(off.channels).toEqual(baseline.channels);
        expect(off.organisation).toEqual(baseline.organisation);
        expect([...off.numbersBySourceChannelId]).toEqual([...baseline.numbersBySourceChannelId]);
        expect(off.warnings).toEqual(baseline.warnings);
        for (const ch of off.channels) {
          expect(ch.nxdn).toBeUndefined();
          expect(ch.digitalProtocol).toBeUndefined();
        }
      });
    }

    it('drops the NXDN-only channel and treats FM + NXDN as plain FM', () => {
      const off = byName(project('radio-io-at-d890uv-mm9pdy', library));
      expect(off.has('nxdn-only')).toBe(false);
      expect(off.get('fm-nxdn')!.mode).toBe('analog');
      expect(off.get('dmr-nxdn')!.mode).toBe('digital');
    });

    it('encodes channel records byte for byte as without any NXDN profile', () => {
      const off = project('radio-io-at-d890uv-mm9pdy', library);
      const encodedOff = off.channels.map((ch) => [...encodeAtD890ChannelRecord(ch)]);
      const encodedBase = baseline.channels.map((ch) => [...encodeAtD890ChannelRecord(ch)]);
      expect(encodedOff).toEqual(encodedBase);
    });
  });

  describe('stock AT-D890UV target', () => {
    it('never sets nxdn or the mode marker, even if asked', () => {
      const withFlag = project('radio-io-at-d890uv', library, true);
      for (const ch of withFlag.channels) {
        expect(ch.nxdn).toBeUndefined();
        expect(ch.digitalProtocol).toBeUndefined();
      }
    });

    it('is byte-identical to a library without NXDN profiles', () => {
      const stock = project('radio-io-at-d890uv', library, true);
      const baseline = project('radio-io-at-d890uv', withoutNxdn(library));
      expect(stock.channels).toEqual(baseline.channels);
      expect(stock.organisation).toEqual(baseline.organisation);
    });

    it('does not write an NXDN-only channel (unsupported mode)', () => {
      const stock = byName(project('radio-io-at-d890uv', library, true));
      expect(stock.has('nxdn-only')).toBe(false);
    });
  });
});

function ownId(
  id: string,
  number: number,
  over: Partial<NumericOwnDigitalId> = {},
): NumericOwnDigitalId {
  return {
    id,
    projectId: PROJECT,
    revision: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    name: '',
    protocol: 'nxdn',
    number,
    isDefault: false,
    ...over,
  };
}

describe('AT-D890 MM9PDY NXDN own ID from the default NXDN Digital ID (#1442)', () => {
  const BASE = ownId('nx-base', 1234, { name: 'Base', isDefault: true });
  const MOBILE = ownId('nx-mobile', 5678, { name: 'Mobile' });
  const DMR_DEFAULT = ownId('dmr-home', 2351234, {
    name: 'Home',
    protocol: 'dmr',
    isDefault: true,
  });
  const onDefault = channel('nx-default', 430_125_000, [nxdn()]);
  const onMobile = channel('nx-mobile', 430_250_000, [nxdn({ ownDigitalIdId: 'nx-mobile' })]);
  const onBaseExplicit = channel('nx-base', 430_375_000, [nxdn({ ownDigitalIdId: 'nx-base' })]);
  const withIds = (ids: OwnDigitalId[], channels = [onDefault, onMobile, onBaseExplicit]) => ({
    ...libraryOf(channels),
    ownDigitalIds: ids,
  });
  const OWN_ID_WARNING = /The radio has one NXDN ID/;

  it('writes the default NXDN ID and warns once about channels that choose another', () => {
    const out = project('radio-io-at-d890uv-mm9pdy', withIds([BASE, MOBILE, DMR_DEFAULT]), true);
    expect(out.organisation.nxdnOwnId).toBe(1234);
    expect(out.organisation.nxdnOwnIdLabel).toBe('Base (1234)');
    const text = warningText(out);
    expect(text).toContain(
      'The radio has one NXDN ID. Studio writes your default, Base (1234); 1 channel chooses another NXDN ID.',
    );
    expect(text.match(new RegExp(OWN_ID_WARNING, 'g'))).toHaveLength(1);
    expect(text).not.toContain(ATD890_NXDN_OWN_ID_NOT_WRITTEN_NOTICE);
  });

  it('counts every channel that chooses another NXDN ID in the one warning', () => {
    const second = channel('nx-mobile-2', 430_500_000, [nxdn({ ownDigitalIdId: 'nx-mobile' })]);
    const out = project(
      'radio-io-at-d890uv-mm9pdy',
      withIds([BASE, MOBILE], [onDefault, onMobile, second]),
      true,
    );
    expect(warningText(out)).toContain('2 channels choose another NXDN ID.');
  });

  it('does not warn when every NXDN channel uses the default', () => {
    const out = project(
      'radio-io-at-d890uv-mm9pdy',
      withIds([BASE, MOBILE], [onDefault, onBaseExplicit]),
      true,
    );
    expect(out.organisation.nxdnOwnId).toBe(1234);
    expect(warningText(out)).not.toMatch(OWN_ID_WARNING);
  });

  it('labels an unnamed default by its number', () => {
    const out = project(
      'radio-io-at-d890uv-mm9pdy',
      withIds([ownId('nx-anon', 4321, { isDefault: true })], [onDefault]),
      true,
    );
    expect(out.organisation.nxdnOwnId).toBe(4321);
    expect(out.organisation.nxdnOwnIdLabel).toBe('NXDN 4321');
  });

  it('with no default NXDN ID leaves the radio ID alone, with one notice', () => {
    const out = project('radio-io-at-d890uv-mm9pdy', withIds([MOBILE, DMR_DEFAULT]), true);
    expect(out.organisation.nxdnOwnId).toBeUndefined();
    expect(out.organisation.nxdnOwnIdLabel).toBeUndefined();
    const text = warningText(out);
    expect(text.split(ATD890_NXDN_OWN_ID_NOT_WRITTEN_NOTICE)).toHaveLength(2);
    expect(text).not.toMatch(OWN_ID_WARNING);
  });

  it('writes the default NXDN ID with no NXDN channels, and changes nothing else', () => {
    const plain = libraryOf([plainDmr]);
    const withId = { ...plain, ownDigitalIds: [BASE] };
    const on = project('radio-io-at-d890uv-mm9pdy', withId, true);
    const onWithoutId = project('radio-io-at-d890uv-mm9pdy', plain, true);
    expect(on.organisation.nxdnOwnId).toBe(1234);
    const { nxdnOwnId, nxdnOwnIdLabel, ...rest } = on.organisation;
    void nxdnOwnId;
    void nxdnOwnIdLabel;
    expect(rest).toEqual(onWithoutId.organisation);
    expect(on.channels).toEqual(onWithoutId.channels);
  });

  it('is absent with NXDN not enabled on the radio, and on the stock target', () => {
    const library = withIds([BASE, MOBILE]);
    for (const out of [
      project('radio-io-at-d890uv-mm9pdy', library),
      project('radio-io-at-d890uv-mm9pdy', library, false),
      project('radio-io-at-d890uv', library, true),
      project('radio-io-at-d890uv', library),
    ]) {
      expect(out.organisation.nxdnOwnId).toBeUndefined();
      expect(out.organisation.nxdnOwnIdLabel).toBeUndefined();
      const text = warningText(out);
      expect(text).not.toMatch(OWN_ID_WARNING);
      expect(text).not.toContain(ATD890_NXDN_OWN_ID_NOT_WRITTEN_NOTICE);
    }
  });
});
