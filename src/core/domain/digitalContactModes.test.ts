import { describe, expect, it } from 'vitest';
import { newDigitalContact } from './factories.ts';
import {
  clearUnusedContactIds,
  contactAddressLabel,
  contactAsMode,
  contactHasMode,
  contactIdForMode,
  contactModes,
  contactPrimaryId,
  contactWithMode,
  migrateLegacyDigitalContact,
  normalizeContactModes,
  validateContactIdForMode,
  validateContactModes,
} from './digitalContactModes.ts';

function multi() {
  return {
    ...newDigitalContact('p', 'Paddy', 2_340_001, 'dmr'),
    modes: normalizeContactModes(['m17', 'nxdn', 'dmr', 'p25']),
    p25Id: 77,
    nxdnId: 1234,
    callsign: 'MM9PDY',
  };
}

describe('digital contact modes', () => {
  it('puts a new contact ID in its own mode field', () => {
    expect(newDigitalContact('p', 'A', 5, 'dmr')).toMatchObject({ modes: ['dmr'], digitalId: 5 });
    expect(newDigitalContact('p', 'A', 5, 'p25')).toMatchObject({
      modes: ['p25'],
      digitalId: 0,
      p25Id: 5,
    });
    expect(newDigitalContact('p', 'A', 5, 'nxdn')).toMatchObject({
      modes: ['nxdn'],
      digitalId: 0,
      nxdnId: 5,
    });
    expect(newDigitalContact('p', 'A', 0, 'm17')).toMatchObject({ modes: ['m17'], digitalId: 0 });
  });

  it('reads each mode its own ID, and no ID for a callsign mode', () => {
    const contact = multi();
    expect(contact.modes).toEqual(['dmr', 'p25', 'nxdn', 'm17']);
    expect(contactIdForMode(contact, 'dmr')).toBe(2_340_001);
    expect(contactIdForMode(contact, 'p25')).toBe(77);
    expect(contactIdForMode(contact, 'nxdn')).toBe(1234);
    expect(contactIdForMode(contact, 'm17')).toBe(0);
    expect(contactHasMode(contact, 'nxdn')).toBe(true);
    expect(contactHasMode(contact, 'dstar')).toBe(false);
    expect(contactPrimaryId(contact)).toBe(2_340_001);
    expect(contactPrimaryId(newDigitalContact('p', 'N', 9, 'nxdn'))).toBe(9);
  });

  it('counts a row with no mode fields, or only the old `mode`, as that one mode', () => {
    expect(contactModes({})).toEqual(['dmr']);
    expect(contactModes({ mode: 'nxdn' })).toEqual(['nxdn']);
    expect(contactModes({ mode: 'nxdn', modes: [] })).toEqual(['nxdn']);
  });

  it('gives a writer a one-mode view: same id, that mode only, its ID in digitalId', () => {
    const contact = multi();
    const view = contactAsMode(contact, 'nxdn');
    expect(view.id).toBe(contact.id);
    expect(view.mode).toBe('nxdn');
    expect(view.modes).toEqual(['nxdn']);
    expect(view.digitalId).toBe(1234);
    expect(contactAsMode(contact, 'dmr').digitalId).toBe(2_340_001);
    expect(contactAsMode(contact, 'm17').digitalId).toBe(0);
    // The stored contact is not touched.
    expect(contact.digitalId).toBe(2_340_001);
  });

  it('adds a mode with its ID and keeps the others', () => {
    const m17 = { ...newDigitalContact('p', 'Paddy', 0, 'm17'), callsign: 'MM9PDY' };
    const both = contactWithMode(m17, 'dmr', 2_340_001);
    expect(both.modes).toEqual(['dmr', 'm17']);
    expect(both.digitalId).toBe(2_340_001);
    expect(both.callsign).toBe('MM9PDY');
    expect(contactWithMode(both, 'nxdn', 12)).toMatchObject({
      modes: ['dmr', 'nxdn', 'm17'],
      digitalId: 2_340_001,
      nxdnId: 12,
    });
  });

  it('clears the ID of a mode that was turned off', () => {
    const cleared = clearUnusedContactIds({ ...multi(), modes: ['m17'] });
    expect(cleared.digitalId).toBe(0);
    expect(cleared).not.toHaveProperty('p25Id');
    expect(cleared).not.toHaveProperty('nxdnId');
  });

  it('checks each mode against its own range', () => {
    expect(validateContactIdForMode('dmr', 1)).toBeNull();
    expect(validateContactIdForMode('dmr', 0xffffff)).toBeNull();
    expect(validateContactIdForMode('dmr', 0)).toMatch(/DMR/);
    expect(validateContactIdForMode('dmr', 0x1000000)).toMatch(/DMR/);
    expect(validateContactIdForMode('p25', 0xfffffe)).toBeNull();
    expect(validateContactIdForMode('p25', 0xffffff)).toMatch(/P25/);
    expect(validateContactIdForMode('nxdn', 65519)).toBeNull();
    expect(validateContactIdForMode('nxdn', 65520)).toMatch(/NXDN/);
    expect(validateContactIdForMode('m17', 0)).toBeNull();
  });

  it('reports every problem of a contact: no mode, a bad ID, a bad M17 callsign', () => {
    expect(validateContactModes(multi())).toEqual([]);
    expect(validateContactModes({ ...multi(), modes: [] })).toHaveLength(1);
    const bad = validateContactModes({ ...multi(), nxdnId: 70_000, callsign: 'ALL' });
    expect(bad).toHaveLength(2);
    // The DMR ID is not checked on a contact without DMR.
    expect(
      validateContactModes({ ...multi(), modes: ['m17'], digitalId: 0, callsign: 'MM9PDY' }),
    ).toEqual([]);
  });

  it('labels a contact with every identity it has', () => {
    expect(contactAddressLabel(multi())).toBe('2340001 · P25 77 · NXDN 1234 · MM9PDY');
    expect(contactAddressLabel(newDigitalContact('p', 'D', 42, 'dmr'))).toBe('42');
    expect(contactAddressLabel(newDigitalContact('p', 'N', 9, 'nxdn'))).toBe('9');
    expect(
      contactAddressLabel({ ...newDigitalContact('p', 'M', 0, 'm17'), callsign: 'MM9PDY' }),
    ).toBe('MM9PDY');
  });
});

describe('migrateLegacyDigitalContact (schema 31 to 32)', () => {
  const legacy = (mode: string | undefined, digitalId: number) => ({
    id: 'c1',
    projectId: 'p',
    revision: 7,
    updatedAt: '2026-01-02T03:04:05.000Z',
    ...(mode ? { mode } : {}),
    name: 'Old',
    digitalId,
    callsign: 'MM9PDY',
  });

  it.each([
    ['dmr', 2_340_001, { modes: ['dmr'], digitalId: 2_340_001 }],
    ['p25', 77, { modes: ['p25'], digitalId: 0, p25Id: 77 }],
    ['nxdn', 1234, { modes: ['nxdn'], digitalId: 0, nxdnId: 1234 }],
    ['m17', 0, { modes: ['m17'], digitalId: 0 }],
    ['dstar', 0, { modes: ['dstar'], digitalId: 0 }],
    ['tetra', 55, { modes: ['tetra'], digitalId: 55 }],
    [undefined, 9, { modes: ['dmr'], digitalId: 9 }],
  ])('turns a %s contact into one contact with that one mode', (mode, id, want) => {
    const migrated = migrateLegacyDigitalContact(legacy(mode, id));
    expect(migrated).toMatchObject(want);
    expect(migrated).not.toHaveProperty('mode');
    if (mode !== 'p25') expect(migrated.p25Id ?? null).toBeNull();
    if (mode !== 'nxdn') expect(migrated.nxdnId ?? null).toBeNull();
    // A format change, not an edit.
    expect(migrated).toMatchObject({
      id: 'c1',
      revision: 7,
      updatedAt: '2026-01-02T03:04:05.000Z',
      name: 'Old',
      callsign: 'MM9PDY',
    });
  });

  it('returns a row that already has modes as it is', () => {
    const row = multi();
    expect(migrateLegacyDigitalContact(row)).toBe(row);
  });
});
