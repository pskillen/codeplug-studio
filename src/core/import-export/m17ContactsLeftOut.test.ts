import { describe, expect, it } from 'vitest';
import {
  emptyLibrary,
  newDigitalContact,
  newRadioBuildForProfile,
  newRxGroupList,
} from '@core/domain/factories.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import { assemble } from '@core/services/assemble.ts';
import { exportBuildAll } from '@core/services/exportBuild.ts';
import { formatExportWarning } from './exportWarning.ts';
import {
  formatWritesM17Contacts,
  leaveOutM17Contacts,
  m17ContactsLeftOutNote,
} from './dmrContactBanks.ts';
import type { ExportWarning } from './exportWarning.ts';

const paddy = { ...newDigitalContact('p', 'Paddy M17', 0, 'm17'), callsign: 'MM9PDY' };
const alice = { ...newDigitalContact('p', 'Alice DMR', 2_340_001, 'dmr'), callsign: 'GM0AAA' };
const list = {
  ...newRxGroupList('p', 'Mixed'),
  members: [
    { ref: { kind: 'digitalContact' as const, id: paddy.id } },
    { ref: { kind: 'digitalContact' as const, id: alice.id } },
  ],
};
const library: LibrarySlice = {
  ...emptyLibrary(),
  digitalContacts: [paddy, alice],
  rxGroupLists: [list],
};

describe('leaveOutM17Contacts', () => {
  it('drops M17 contacts and their RX list members with one info note', () => {
    const { build } = newRadioBuildForProfile('p', 'opengd77-1701');
    const assembled = assemble(build, library, {
      formatId: 'opengd77',
      profileId: 'opengd77-1701',
    });
    const warnings: ExportWarning[] = [];
    const out = leaveOutM17Contacts(assembled, warnings);
    expect(out.digitalContacts.map((row) => row.entity.name)).toEqual(['Alice DMR']);
    expect(out.rxGroupLists[0]!.entity.members.map((member) => member.ref.id)).toEqual([alice.id]);
    expect(warnings).toEqual([
      {
        kind: 'general',
        severity: 'info',
        topic: 'Contacts and directories',
        message: m17ContactsLeftOutNote(1),
      },
    ]);
  });

  it('returns the same build and no note when there is no M17 contact', () => {
    const { build } = newRadioBuildForProfile('p', 'opengd77-1701');
    const assembled = assemble(
      build,
      { ...library, digitalContacts: [alice], rxGroupLists: [] },
      { formatId: 'opengd77', profileId: 'opengd77-1701' },
    );
    const warnings: ExportWarning[] = [];
    expect(leaveOutM17Contacts(assembled, warnings)).toBe(assembled);
    expect(warnings).toEqual([]);
  });

  it('knows which formats hold a callsign contact', () => {
    expect(formatWritesM17Contacts('radiofoundry')).toBe(true);
    for (const format of ['opengd77', 'dm32', 'anytone', 'neonplug', 'chirp']) {
      expect(formatWritesM17Contacts(format)).toBe(false);
    }
  });
});

const PROFILES = ['opengd77-1701', 'dm32-baofeng-dm32uv', 'anytone-at-d890uv'] as const;

describe('file exports and M17 contacts', () => {
  it.each(PROFILES)('%s leaves the M17 contact out and says so', (profileId) => {
    const { build, egress } = newRadioBuildForProfile('p', profileId);
    const { files, warnings } = exportBuildAll({ build, egress, library });
    const text = Object.values(files).join('\n');
    expect(text).toContain('Alice DMR');
    expect(text).not.toContain('Paddy M17');
    expect(warnings.map(formatExportWarning)).toContain(m17ContactsLeftOutNote(1));
  });
});
