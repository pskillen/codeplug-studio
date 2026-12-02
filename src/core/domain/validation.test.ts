import { describe, expect, it } from 'vitest';
import {
  assertNonEmptyName,
  isValidChannelPower,
  rxGroupListCommonModes,
  rxGroupListModes,
  validateDigitalIdForMode,
  validateEntityRef,
} from './validation.ts';
import {
  emptyLibrary,
  newChannel,
  newDigitalContact,
  newRxGroupList,
  newTalkGroup,
  newZone,
} from './factories.ts';

describe('isValidChannelPower', () => {
  it.each([null, 0, 62.5, 100, 101])('accepts %s', (power) => {
    expect(isValidChannelPower(power)).toBe(true);
  });

  it.each([-1, 100.5, 102, NaN, Infinity])('rejects %s', (power) => {
    expect(isValidChannelPower(power)).toBe(false);
  });
});

describe('validation', () => {
  it('rejects empty names', () => {
    expect(() => assertNonEmptyName('  ', 'name')).toThrow(/must not be empty/);
  });

  it('validates entity refs against library', () => {
    const projectId = 'proj-1';
    const tg = newTalkGroup(projectId, 'World', 91);
    const library = {
      ...emptyLibrary(),
      talkGroups: [tg],
    };
    validateEntityRef({ kind: 'talkGroup', id: tg.id }, library);
    expect(() => validateEntityRef({ kind: 'talkGroup', id: 'missing' }, library)).toThrow(
      /not found/,
    );
  });

  it('validates digital contact refs', () => {
    const projectId = 'proj-1';
    const contact = newDigitalContact(projectId, 'Alice', 1234567);
    const library = { ...emptyLibrary(), digitalContacts: [contact] };
    validateEntityRef({ kind: 'digitalContact', id: contact.id }, library);
  });

  it('validates zone channel member refs', () => {
    const projectId = 'proj-1';
    const channel = newChannel(projectId, 'Local');
    const zone = newZone(projectId, 'Home');
    const library = {
      ...emptyLibrary(),
      channels: [channel],
      zones: [{ ...zone, members: [{ kind: 'channel' as const, channelId: channel.id }] }],
    };
    validateEntityRef({ kind: 'channel' as const, id: channel.id }, library);
  });

  it('creates channel with defaults', () => {
    const ch = newChannel('p1', 'Local', 'GB3DA');
    expect(ch.callsign).toBe('GB3DA');
    expect(ch.revision).toBe(1);
  });
});

describe('validateDigitalIdForMode', () => {
  it('limits NXDN IDs to 1-65519', () => {
    expect(validateDigitalIdForMode('nxdn', 0)).toBe('NXDN IDs are 1–65519');
    expect(validateDigitalIdForMode('nxdn', 65520)).toBe('NXDN IDs are 1–65519');
    expect(validateDigitalIdForMode('nxdn', 1)).toBeNull();
    expect(validateDigitalIdForMode('nxdn', 65519)).toBeNull();
  });

  it('allows 65535 (all-call) for an NXDN talk group only', () => {
    expect(validateDigitalIdForMode('nxdn', 65535, 'talkGroup')).toBeNull();
    expect(validateDigitalIdForMode('nxdn', 65535, 'contact')).toBe('NXDN IDs are 1–65519');
    expect(validateDigitalIdForMode('nxdn', 65535)).toBe('NXDN IDs are 1–65519');
  });

  it('refuses 65520 and 0 for an NXDN talk group, with the all-call hint', () => {
    const msg = 'NXDN talk group IDs are 1–65519, or 65535 for all-call';
    expect(validateDigitalIdForMode('nxdn', 65520, 'talkGroup')).toBe(msg);
    expect(validateDigitalIdForMode('nxdn', 0, 'talkGroup')).toBe(msg);
    expect(validateDigitalIdForMode('nxdn', 65520, 'contact')).toBe('NXDN IDs are 1–65519');
  });

  it('leaves other modes unchecked', () => {
    expect(validateDigitalIdForMode('dmr', 0)).toBeNull();
    expect(validateDigitalIdForMode('dmr', 16777215)).toBeNull();
  });
});

describe('rxGroupListModes', () => {
  it('collects the modes of the members, skipping dangling ones', () => {
    const dmrTg = newTalkGroup('p', 'World', 91, 'dmr');
    const nxdnTg = newTalkGroup('p', 'NX', 10, 'nxdn');
    const nxdnContact = newDigitalContact('p', 'Bob', 12, 'nxdn');
    const library = {
      ...emptyLibrary(),
      talkGroups: [dmrTg, nxdnTg],
      digitalContacts: [nxdnContact],
    };
    const list = {
      ...newRxGroupList('p', 'Mixed'),
      members: [
        { ref: { kind: 'talkGroup' as const, id: dmrTg.id } },
        { ref: { kind: 'talkGroup' as const, id: nxdnTg.id } },
        { ref: { kind: 'digitalContact' as const, id: nxdnContact.id } },
        { ref: { kind: 'talkGroup' as const, id: 'gone' } },
      ],
    };
    expect([...rxGroupListModes(list, library)].sort()).toEqual(['dmr', 'nxdn']);
    expect([...rxGroupListModes({ ...list, members: [list.members[1]] }, library)]).toEqual([
      'nxdn',
    ]);
    expect(rxGroupListModes(newRxGroupList('p', 'Empty'), library).size).toBe(0);
  });
});

describe('rxGroupListCommonModes', () => {
  const dmrTg = newTalkGroup('p', 'World', 91, 'dmr');
  const nxdnTg = newTalkGroup('p', 'NX', 10, 'nxdn');
  const both = {
    ...newDigitalContact('p', 'Bo', 2_340_002, 'dmr'),
    modes: ['dmr' as const, 'nxdn' as const],
    nxdnId: 12,
  };
  const library = { ...emptyLibrary(), talkGroups: [dmrTg, nxdnTg], digitalContacts: [both] };
  const list = (...ids: Array<{ kind: 'talkGroup' | 'digitalContact'; id: string }>) => ({
    ...newRxGroupList('p', 'List'),
    members: ids.map((ref) => ({ ref })),
  });
  const tg = (id: string) => ({ kind: 'talkGroup' as const, id });
  const contact = { kind: 'digitalContact' as const, id: both.id };

  it('lets a contact with several modes sit in a list of either mode', () => {
    expect([...rxGroupListCommonModes(list(tg(dmrTg.id), contact), library)!]).toEqual(['dmr']);
    expect([...rxGroupListCommonModes(list(tg(nxdnTg.id), contact), library)!]).toEqual(['nxdn']);
    expect([...rxGroupListCommonModes(list(contact), library)!].sort()).toEqual(['dmr', 'nxdn']);
  });

  it('is empty when no one mode has every member, and null when the list has no members', () => {
    expect(rxGroupListCommonModes(list(tg(dmrTg.id), tg(nxdnTg.id), contact), library)!.size).toBe(
      0,
    );
    expect(rxGroupListCommonModes(list(), library)).toBeNull();
    expect(rxGroupListCommonModes(list(tg('gone')), library)).toBeNull();
  });
});

it('P25 talk group range', () => {
  for (const n of [1, 65535]) expect(validateDigitalIdForMode('p25', n, 'talkGroup')).toBeNull();
  for (const n of [0, 65536])
    expect(validateDigitalIdForMode('p25', n, 'talkGroup')).toBe('P25 talk group IDs are 1–65535');
});
it('P25 contact range', () => {
  for (const n of [1, 16777214]) expect(validateDigitalIdForMode('p25', n)).toBeNull();
  for (const n of [0, 16777215])
    expect(validateDigitalIdForMode('p25', n)).toBe('P25 IDs are 1–16777214');
});
