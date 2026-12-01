import { describe, expect, it } from 'vitest';
import { newOwnDigitalId, newRxGroupList, newTalkGroup } from '@core/domain/factories.ts';
import type { OwnDigitalId } from '@core/models/library.ts';
import type { AssembledBuild } from '@core/services/assemble.ts';
import { formatExportWarning } from '@core/import-export/exportWarning.ts';
import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';
import { CONTACT_BASE, CONTACT_RECORD_SIZE, RX_LIST_BASE, RX_LIST_LENGTH } from './layout.ts';
import { serialiseRadioFoundryCodeplug } from './serialise.ts';

const LIMITS = RADIOFOUNDRY_LIMITS;

function ownId(): OwnDigitalId {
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
    ownDigitalIds: [ownId()],
    ...overrides,
  };
}

function row<T extends { name: string }>(entity: T): { entity: T; wireName: string } {
  return { entity, wireName: entity.name };
}

function slotOffset(slot: number): number {
  return CONTACT_BASE + (slot - 1) * CONTACT_RECORD_SIZE;
}

function slotName(bytes: Uint8Array, slot: number): string {
  const offset = slotOffset(slot);
  let end = offset;
  while (end < offset + LIMITS.NAME_MAX && bytes[end] !== 0xff && bytes[end] !== 0x00) end += 1;
  return new TextDecoder().decode(bytes.subarray(offset, end));
}

/** Names of the contact slots in use, in slot order. */
function tableNames(bytes: Uint8Array): string[] {
  const names: string[] = [];
  for (let slot = 1; slot <= LIMITS.CONTACTS_MAX; slot += 1) {
    if (bytes[slotOffset(slot)] !== 0xff) names.push(slotName(bytes, slot));
  }
  return names;
}

function messages(warnings: Parameters<typeof formatExportWarning>[0][]): string[] {
  return warnings.map(formatExportWarning);
}

describe('RadioFoundry contacts: talk groups of other modes (#2056)', () => {
  it('writes one DMR contact for a mixed RX list and warns for the NXDN and M17 talk groups', () => {
    const dmr = newTalkGroup('p', 'Scotland', 2355, 'dmr');
    const nxdn = newTalkGroup('p', 'NXDN Wide', 65000, 'nxdn');
    const m17 = newTalkGroup('p', 'M17 Net', 17, 'm17');
    const list = {
      ...newRxGroupList('p', 'Mixed'),
      members: [dmr, nxdn, m17].map((tg) => ({ ref: { kind: 'talkGroup' as const, id: tg.id } })),
    };
    const { bytes, warnings } = serialiseRadioFoundryCodeplug(
      assembled({
        talkGroups: [row(dmr), row(nxdn), row(m17)],
        rxGroupLists: [row(list)],
      }),
    );
    expect(tableNames(bytes)).toEqual(['Scotland TS1']);
    const text = messages(warnings);
    expect(text).toContain('Talk group "NXDN Wide" was dropped because it is not DMR.');
    expect(text).toContain('Talk group "M17 Net" was dropped because it is not DMR.');
    expect(text).toContain(
      'RX list "Mixed" skipped 2 member(s) that are not in the contact table.',
    );
    // One member: length byte is the count plus 1.
    expect(bytes[RX_LIST_LENGTH]).toBe(2);
    expect(bytes[RX_LIST_BASE + LIMITS.NAME_MAX]).toBe(1);
    expect(bytes[RX_LIST_BASE + LIMITS.NAME_MAX + 2]).toBe(0);
  });
});
