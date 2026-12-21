import { describe, expect, it } from 'vitest';
import { listRadioTargets } from '@core/radio-targets/index.ts';
import {
  expandChannelsForTarget,
  channelRecordRuleForTarget,
  type TargetChannelRow,
} from './targetChannelRows.ts';
import { matrixAssembled, matrixLibrary } from './__testUtils__/multiModeMatrix.ts';

function rowsFor(radioTargetId: string, extra?: { nxdn?: boolean; expandModes?: boolean }) {
  const { library } = matrixLibrary();
  const { assembled, egress } = matrixAssembled(radioTargetId, library);
  const rows = expandChannelsForTarget({
    assembled,
    library,
    radioTargetId,
    options: { profileId: egress.profileId, expandModes: extra?.expandModes },
    nxdn: extra?.nxdn,
  });
  idByName = new Map(library.channels.map((channel) => [channel.name, channel.id]));
  return rows;
}

let idByName = new Map<string, string>();

const names = (rows: TargetChannelRow[]) => rows.map((row) => row.wireName);
const modesOf = (row: TargetChannelRow) => row.recordProfiles.map((p) => p.mode);
const forChannel = (rows: TargetChannelRow[], channelName: string) =>
  rows.filter((row) => row.sourceChannelId === idByName.get(channelName));

describe('channelRecordRuleForTarget', () => {
  it('names a rule for every radio target', () => {
    for (const target of listRadioTargets()) {
      expect(channelRecordRuleForTarget(target.id)).toBeTruthy();
    }
  });
});

describe('FM-only radios (UV-5R Mini, UV-21, RT95)', () => {
  it.each(['baofeng-uv5r-mini', 'baofeng-uv5r-mini-mm9pdy', 'baofeng-uv21'])(
    '%s keeps only the FM half, one record per channel',
    (id) => {
      const rows = rowsFor(id);
      expect(names(rows)).toEqual(['FmDmr', 'DmrFm', 'Hotspot', 'FmMxN', 'FmOnly']);
      for (const row of rows) expect(modesOf(row)).toEqual(['fm']);
    },
  );
});

describe('DM-32UV (FM+DMR on one record, main mode transmits)', () => {
  it.each(['baofeng-dm32uv', 'baofeng-dm32uv-mm9pdy'])('%s: one mixed record', (id) => {
    const rows = rowsFor(id);
    const fmDmr = forChannel(rows, 'FmDmr');
    expect(fmDmr).toHaveLength(1);
    expect(modesOf(fmDmr[0]!)).toEqual(['fm', 'dmr']);
    expect(fmDmr[0]!.txMode).toBe('fm');
    const dmrFm = forChannel(rows, 'DmrFm');
    expect(dmrFm).toHaveLength(1);
    expect(dmrFm[0]!.txMode).toBe('dmr');
    const hotspot = forChannel(rows, 'Hotspot');
    expect(hotspot).toHaveLength(1);
    expect(modesOf(hotspot[0]!)).toEqual(['fm', 'dmr']);
  });

  it('stock fans an RX list out into talk-group copies and a scratch copy', () => {
    const rows = rowsFor('baofeng-dm32uv');
    expect(forChannel(rows, 'MxN').length).toBe(4);
    expect(forChannel(rows, 'FmMxN').every((row) => row.txMode === 'fm')).toBe(true);
  });

  it('MM9PDY keeps one record for an RX-list channel', () => {
    expect(forChannel(rowsFor('baofeng-dm32uv-mm9pdy'), 'MxN')).toHaveLength(1);
  });
});

describe('OpenGD77 radios (one record per mode)', () => {
  it.each(['baofeng-dm1701', 'tyt-md9600'])('%s: FM and DMR records only', (id) => {
    expect(names(rowsFor(id))).toEqual([
      'FmDmr-F',
      'FmDmr-D',
      'DmrFm-D',
      'DmrFm-F',
      'DmrNx',
      'DmrNxM17',
      'Hotspot-F',
      'Hotspot-D',
      'MxN',
      'FmMxN-F',
      'FmMxN-D',
      'FmOnly',
      'DmrOnly',
    ]);
  });
});

describe('RadioFoundry (one record per mode, every board)', () => {
  it.each([
    'anytone-at-d890uv-radiofoundry',
    'baofeng-dm1701-radiofoundry',
    'baofeng-dm32uv-radiofoundry',
    'retevis-rt84-radiofoundry',
    'retevis-rt90-radiofoundry',
    'tyt-md9600-radiofoundry',
  ])('%s: FM, DMR, NXDN, M17 and P25 records', (id) => {
    expect(names(rowsFor(id))).toEqual([
      'FmDmr-F',
      'FmDmr-D',
      'DmrFm-D',
      'DmrFm-F',
      'DmrNx-D',
      'DmrNx-NX',
      'DmrNxM17-D',
      'DmrNxM17-NX',
      'DmrNxM17-M17',
      'Hotspot-F',
      'Hotspot-D',
      'Hotspot-NX',
      'Hotspot-M17',
      'Hotspot-P25',
      'MxN',
      'FmMxN-F',
      'FmMxN-D',
      'FmOnly',
      'DmrOnly',
    ]);
  });

  it('with modes not expanded, one record per channel by its main mode', () => {
    const rows = rowsFor('baofeng-dm1701-radiofoundry', { expandModes: false });
    expect(forChannel(rows, 'Hotspot')).toHaveLength(1);
  });
});

describe('AT-D890UV stock (FM+DMR mixed; talk-group copies digital-first)', () => {
  it('talk-group copies of an FM-main channel transmit digital; the scratch copy keeps FM', () => {
    const rows = rowsFor('anytone-at-d890uv');
    const fmMxn = forChannel(rows, 'FmMxN');
    const tgCopies = fmMxn.filter((row) => row.rowKind === 'talkGroup');
    expect(tgCopies).toHaveLength(3);
    for (const row of tgCopies) {
      expect(modesOf(row)).toEqual(['fm', 'dmr']);
      expect(row.txMode).toBe('dmr');
    }
    expect(fmMxn.find((row) => row.rowKind === 'scratch')?.txMode).toBe('fm');
  });

  it('a plain FM+DMR channel transmits its main mode', () => {
    const rows = rowsFor('anytone-at-d890uv');
    expect(forChannel(rows, 'FmDmr')[0]!.txMode).toBe('fm');
    expect(forChannel(rows, 'DmrFm')[0]!.txMode).toBe('dmr');
  });
});

describe('AT-D890UV MM9PDY (DMR and NXDN never share a record)', () => {
  it('splits DMR+NXDN into -D and -NX; FM stays with -D, NXDN is alone (#2092)', () => {
    const rows = rowsFor('anytone-at-d890uv-mm9pdy', { nxdn: true });
    expect(forChannel(rows, 'DmrNx').map((row) => row.wireName)).toEqual(['DmrNx-D', 'DmrNx-NX']);
    const hotspot = forChannel(rows, 'Hotspot');
    expect(hotspot.map((row) => row.wireName)).toEqual(['Hotspot-D', 'Hotspot-NX']);
    expect(modesOf(hotspot[0]!)).toEqual(['fm', 'dmr']);
    expect(modesOf(hotspot[1]!)).toEqual(['nxdn']);
    const dmrNx = forChannel(rows, 'DmrNx');
    expect(modesOf(dmrNx[0]!)).toEqual(['dmr']);
    expect(modesOf(dmrNx[1]!)).toEqual(['nxdn']);
  });

  it('writes one DMR record when the radio has NXDN switched off', () => {
    const rows = rowsFor('anytone-at-d890uv-mm9pdy', { nxdn: false });
    expect(forChannel(rows, 'DmrNx')).toHaveLength(1);
    expect(modesOf(forChannel(rows, 'DmrNx')[0]!)).toEqual(['dmr']);
  });

  it('leaves single-mode and FM+DMR channels as one record', () => {
    const rows = rowsFor('anytone-at-d890uv-mm9pdy', { nxdn: true });
    expect(forChannel(rows, 'FmDmr')).toHaveLength(1);
    expect(forChannel(rows, 'FmOnly')).toHaveLength(1);
  });
});
