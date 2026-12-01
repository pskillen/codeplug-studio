import { describe, expect, it } from 'vitest';
import {
  emptyLibrary,
  newDigitalContact,
  newRadioBuildForProfile,
  newRxGroupList,
  newTalkGroup,
} from '@core/domain/factories.ts';
import type { DigitalChannelMode } from '@core/models/libraryTypes.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import { assemble } from '@core/services/assemble.ts';
import { exportBuildAll } from '@core/services/exportBuild.ts';
import { formatExportWarning, type ExportWarning } from './exportWarning.ts';
import {
  dmrContactDigitalIdSet,
  hasDmrOnlyContactBanks,
  keepDigitalModeTalkGroupsAndContacts,
  keepDmrTalkGroupsAndContacts,
  leaveOutM17Contacts,
} from './dmrContactBanks.ts';

describe('dmrContactDigitalIdSet (#1438)', () => {
  it('holds DMR contact IDs only, so a directory row sharing an NXDN contact ID is written', () => {
    const rows = [
      { entity: newDigitalContact('p1', 'Alice', 1001, 'dmr') },
      { entity: newDigitalContact('p1', 'NX Carol', 3003, 'nxdn') },
      { entity: newDigitalContact('p1', 'No ID', 0, 'dmr') },
    ];
    expect([...dmrContactDigitalIdSet(rows)]).toEqual([1001]);
  });

  it('takes the DMR ID of a contact that also has other modes', () => {
    const both = {
      ...newDigitalContact('p1', 'Both', 1001, 'dmr'),
      modes: ['dmr', 'nxdn'] as DigitalChannelMode[],
      nxdnId: 3003,
    };
    expect([...dmrContactDigitalIdSet([{ entity: both }])]).toEqual([1001]);
  });
});

// Unique numbers, so a number in a file can only come from the contact that holds it.
const alice = newDigitalContact('p', 'Alice DMR', 2_340_001, 'dmr');
const nxdnOnly = newDigitalContact('p', 'Nora NXDN', 41_234, 'nxdn');
const p25Only = newDigitalContact('p', 'Pete P25', 7_654_321, 'p25');
const both = {
  ...newDigitalContact('p', 'Bo Both', 2_340_002, 'dmr'),
  modes: ['dmr', 'nxdn', 'm17'] as DigitalChannelMode[],
  nxdnId: 45_678,
  callsign: 'MM9PDY',
};
const nxdnGroup = newTalkGroup('p', 'NX Wide', 64_999, 'nxdn');
const dmrGroup = newTalkGroup('p', 'Scotland', 2355, 'dmr');
const list = {
  ...newRxGroupList('p', 'Mixed'),
  members: [alice, nxdnOnly, p25Only, both].map((contact) => ({
    ref: { kind: 'digitalContact' as const, id: contact.id },
  })),
};
const library: LibrarySlice = {
  ...emptyLibrary(),
  talkGroups: [dmrGroup, nxdnGroup],
  digitalContacts: [alice, nxdnOnly, p25Only, both],
  rxGroupLists: [list],
};

function assembledFor(profileId: string, formatId: string) {
  const { build } = newRadioBuildForProfile('p', profileId);
  return assemble(build, library, { formatId, profileId });
}

describe('one-mode cuts of a build whose contacts have several modes', () => {
  it('keeps a contact with DMR as its DMR view, and drops contacts without DMR', () => {
    const warnings: ExportWarning[] = [];
    const out = keepDmrTalkGroupsAndContacts(assembledFor('opengd77-1701', 'opengd77'), warnings);
    expect(out.digitalContacts.map((row) => [row.entity.name, row.entity.digitalId])).toEqual([
      ['Alice DMR', 2_340_001],
      ['Bo Both', 2_340_002],
    ]);
    expect(out.digitalContacts.every((row) => row.entity.modes.join() === 'dmr')).toBe(true);
    expect(out.talkGroups.map((row) => row.entity.name)).toEqual(['Scotland']);
    expect(out.rxGroupLists[0]!.entity.members.map((member) => member.ref.id)).toEqual([
      alice.id,
      both.id,
    ]);
    expect(warnings.map(formatExportWarning)).toEqual([
      "1 talk group(s) and 2 contact(s) are not DMR (e.g. NXDN) and were left out of the radio's DMR contact lists and RX group lists",
    ]);
  });

  it('gives the NXDN bank the same contact with its NXDN ID in digitalId', () => {
    const out = keepDigitalModeTalkGroupsAndContacts(
      assembledFor('opengd77-1701', 'opengd77'),
      'nxdn',
      [],
      { quiet: true },
    );
    expect(out.digitalContacts.map((row) => [row.entity.id, row.entity.digitalId])).toEqual([
      [nxdnOnly.id, 41_234],
      [both.id, 45_678],
    ]);
  });

  it('does not treat a contact with M17 and another mode as an M17-only contact', () => {
    const warnings: ExportWarning[] = [];
    const out = leaveOutM17Contacts(assembledFor('opengd77-1701', 'opengd77'), warnings);
    expect(out.digitalContacts.map((row) => row.entity.name)).toContain('Bo Both');
    expect(warnings).toEqual([]);
  });

  it('knows which formats and cable profiles write contacts as DMR only', () => {
    for (const format of ['anytone', 'dm32', 'opengd77', 'neonplug']) {
      expect(hasDmrOnlyContactBanks(format)).toBe(true);
    }
    for (const profile of [
      'radio-io-at-d890uv',
      'radio-io-at-d890uv-mm9pdy',
      'radio-io-dm32uv',
      'radio-io-dm32uv-mm9pdy',
      'radio-io-opengd77-1701',
      'radio-io-opengd77-md9600',
    ]) {
      expect(hasDmrOnlyContactBanks('radio-io', profile)).toBe(true);
    }
    expect(hasDmrOnlyContactBanks('radiofoundry', 'radiofoundry-dm32uv')).toBe(false);
    expect(hasDmrOnlyContactBanks('chirp')).toBe(false);
    expect(hasDmrOnlyContactBanks('radio-io', 'radio-io-rt95')).toBe(false);
  });
});

describe('DMR-only file exports and contacts of other modes', () => {
  it.each(['dm32-baofeng-dm32uv', 'opengd77-1701'] as const)(
    '%s writes DMR contacts only: never an NXDN or P25 contact as a DMR contact',
    (profileId) => {
      const { build, egress } = newRadioBuildForProfile('p', profileId);
      const { files, warnings } = exportBuildAll({ build, egress, library });
      const text = Object.values(files).join('\n');
      // The DMR contact, and the DMR side of the contact with several modes.
      expect(text).toContain('Alice DMR');
      expect(text).toContain('2340001');
      expect(text).toContain('Bo Both');
      expect(text).toContain('2340002');
      // No NXDN-only or P25-only contact, no NXDN talk group, and no NXDN or P25 number.
      expect(text).not.toContain('Nora NXDN');
      expect(text).not.toContain('Pete P25');
      expect(text).not.toContain('NX Wide');
      for (const number of ['41234', '7654321', '45678', '64999']) {
        expect(text).not.toContain(number);
      }
      expect(warnings.map(formatExportWarning).some((line) => line.includes('are not DMR'))).toBe(
        true,
      );
    },
  );
});
