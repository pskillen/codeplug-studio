/**
 * Cable writes to radios whose contact lists are DMR only (DM-32, OpenGD77, AT-D890): a contact
 * of another mode is never written as a DMR contact, and a contact with several modes is
 * written once, with its DMR ID.
 */

import { describe, expect, it } from 'vitest';
import {
  emptyLibrary,
  newDigitalContact,
  newRadioBuildForProfile,
} from '@core/domain/factories.ts';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import type { DigitalChannelMode } from '@core/models/libraryTypes.ts';
import { assemble, type LibrarySlice } from '@core/services/assemble.ts';
import { buildRadioWriteProjection } from './radioIoWriteProjection.ts';

const P = 'p1';
const alice = newDigitalContact(P, 'Alice DMR', 2_340_001, 'dmr');
const nxdnOnly = newDigitalContact(P, 'Nora NXDN', 41_234, 'nxdn');
const p25Only = newDigitalContact(P, 'Pete P25', 7_654_321, 'p25');
const several = {
  ...newDigitalContact(P, 'Bo Both', 2_340_002, 'dmr'),
  modes: ['dmr', 'nxdn', 'm17'] as DigitalChannelMode[],
  nxdnId: 45_678,
  callsign: 'MM9PDY',
};
const library: LibrarySlice = {
  ...emptyLibrary(),
  digitalContacts: [alice, nxdnOnly, p25Only, several],
};

function project(profileId: string) {
  const { build, egress } = newRadioBuildForProfile(P, profileId);
  const assembled = assemble(build, library, {
    formatId: egress.formatId,
    profileId: egress.profileId,
  });
  return buildRadioWriteProjection(assembled, build, library, egress);
}

/** Every number the projection would write anywhere, as text. */
function numbersWritten(projection: ReturnType<typeof project>): string {
  return JSON.stringify(projection.organisation);
}

describe('cable write: DMR-only contact lists', () => {
  it.each([
    'radio-io-dm32uv',
    'radio-io-dm32uv-mm9pdy',
    'radio-io-opengd77-1701',
    'radio-io-at-d890uv',
  ] as const)('%s writes no NXDN-only or P25-only contact, and no NXDN or P25 number', (id) => {
    const projection = project(id);
    const text = numbersWritten(projection);
    expect(text).toContain('2340001');
    expect(text).toContain('2340002');
    expect(text).not.toContain('Nora NXDN');
    expect(text).not.toContain('Pete P25');
    for (const number of ['41234', '7654321', '45678']) expect(text).not.toContain(number);
    expect(
      projection.warnings.map(formatExportWarning).some((line) => line.includes('are not DMR')),
    ).toBe(true);
  });
});
