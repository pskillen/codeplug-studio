import { describe, expect, it, vi } from 'vitest';
import { newDigitalContact } from '@core/domain/factories.ts';
import type { DigitalIdDirectoryEntry } from '@core/models/digitalIdDirectory.ts';
import {
  addDirectoryDmrIdToContact,
  addDirectoryEntryToContacts,
  findContactToGainDmrId,
  prepareCopyDirectoryEntryToLibrary,
} from './copyDirectoryEntryToLibrary.ts';

const entry: DigitalIdDirectoryEntry = {
  projectId: 'p1',
  digitalId: 3109478,
  mode: 'dmr',
  name: 'Hiram Percy Maxim',
  callsign: 'W1AW',
  city: 'Newington',
  state: 'CT',
  country: 'United States',
  remarks: 'Club station',
};

describe('prepareCopyDirectoryEntryToLibrary', () => {
  it('maps directory fields to a new library contact', () => {
    const result = prepareCopyDirectoryEntryToLibrary(entry, []);
    expect(result.kind).toBe('success');
    if (result.kind !== 'success') return;
    expect(result.contact.projectId).toBe('p1');
    expect(result.contact.digitalId).toBe(3109478);
    expect(result.contact.name).toBe('Hiram Percy Maxim');
    expect(result.contact.callsign).toBe('W1AW');
    expect(result.contact.city).toBe('Newington');
    expect(result.contact.state).toBe('CT');
    expect(result.contact.country).toBe('United States');
    expect(result.contact.remarks).toBe('Club station');
    expect(result.contact.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('blocks copy when library already has the digitalId', () => {
    const existing = {
      ...newDigitalContact('p1', 'Existing', entry.digitalId, 'dmr'),
      id: 'dc-existing',
    };
    const result = prepareCopyDirectoryEntryToLibrary(entry, [existing]);
    expect(result).toEqual({ kind: 'duplicate', existingContactId: 'dc-existing' });
  });
});

describe('addDirectoryEntryToContacts', () => {
  it('persists a new contact and returns its id', async () => {
    const put = vi.fn().mockResolvedValue({ ok: true });
    const result = await addDirectoryEntryToContacts(entry, [], put);
    expect(result.kind).toBe('added');
    if (result.kind !== 'added') return;
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][0].id).toBe(result.contactId);
    expect(put.mock.calls[0][1]).toBeNull();
  });

  it('does not persist when the digitalId is already a contact', async () => {
    const existing = {
      ...newDigitalContact('p1', 'Existing', entry.digitalId, 'dmr'),
      id: 'dc-existing',
    };
    const put = vi.fn();
    const result = await addDirectoryEntryToContacts(entry, [existing], put);
    expect(result).toEqual({ kind: 'duplicate', existingContactId: 'dc-existing' });
    expect(put).not.toHaveBeenCalled();
  });

  it('reports an error when the save is rejected or throws', async () => {
    expect(
      await addDirectoryEntryToContacts(entry, [], vi.fn().mockResolvedValue({ ok: false })),
    ).toEqual({ kind: 'error' });
    expect(
      await addDirectoryEntryToContacts(entry, [], vi.fn().mockRejectedValue(new Error('x'))),
    ).toEqual({ kind: 'error' });
  });
});

describe('a directory row for a station that is already a contact without DMR', () => {
  const m17 = {
    ...newDigitalContact('p1', 'Hiram', 0, 'm17'),
    id: 'dc-m17',
    callsign: 'w1aw ',
    revision: 4,
  };

  it('finds the contact with the same callsign and no DMR mode', () => {
    expect(findContactToGainDmrId(entry, [m17])?.id).toBe('dc-m17');
  });

  it('offers nothing when the callsign differs, is blank, or the contact already has DMR', () => {
    expect(findContactToGainDmrId(entry, [{ ...m17, callsign: 'W1XX' }])).toBeNull();
    expect(findContactToGainDmrId({ ...entry, callsign: ' ' }, [{ ...m17, callsign: '' }])).toBe(
      null,
    );
    const dmr = { ...newDigitalContact('p1', 'Other', 99, 'dmr'), callsign: 'W1AW' };
    expect(findContactToGainDmrId(entry, [dmr])).toBeNull();
  });

  it('offers nothing when the DMR ID is already a contact', () => {
    const existing = newDigitalContact('p1', 'Existing', entry.digitalId, 'dmr');
    expect(findContactToGainDmrId(entry, [m17, existing])).toBeNull();
  });

  it('adds the DMR mode and ID to that contact, keeping its M17 side and its id', async () => {
    const put = vi.fn().mockResolvedValue({ ok: true });
    const result = await addDirectoryDmrIdToContact(entry, m17, put);
    expect(result).toEqual({ kind: 'added', contactId: 'dc-m17' });
    const [row, revision] = put.mock.calls[0]!;
    expect(revision).toBe(4);
    expect(row).toMatchObject({
      id: 'dc-m17',
      modes: ['dmr', 'm17'],
      digitalId: 3109478,
      name: 'Hiram',
      callsign: 'w1aw ',
      // Blank location fields are filled from the directory row.
      city: 'Newington',
      country: 'United States',
    });
  });

  it('still adds a new contact when asked to: the two are not merged without the user', async () => {
    const put = vi.fn().mockResolvedValue({ ok: true });
    const result = await addDirectoryEntryToContacts(entry, [m17], put);
    expect(result.kind).toBe('added');
    expect(put.mock.calls[0]![0]).toMatchObject({ modes: ['dmr'], digitalId: 3109478 });
    expect(put.mock.calls[0]![0].id).not.toBe('dc-m17');
  });

  it('does not treat an NXDN contact holding the same number as the DMR contact', () => {
    const nxdn = newDigitalContact('p1', 'NX', 3109478, 'nxdn');
    expect(prepareCopyDirectoryEntryToLibrary({ ...entry, digitalId: 3109478 }, [nxdn]).kind).toBe(
      'success',
    );
  });
});
