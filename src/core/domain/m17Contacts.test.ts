import { describe, expect, it } from 'vitest';
import { newDigitalContact } from './factories.ts';
import { normalizeM17ContactCallsign } from './m17Address.ts';
import {
  digitalContactAddressLabel,
  findM17ContactWithCallsign,
  isM17Contact,
  m17Contacts,
} from './m17Contacts.ts';

function m17(name: string, callsign: string) {
  return { ...newDigitalContact('p', name, 0, 'm17'), callsign };
}

describe('normalizeM17ContactCallsign', () => {
  it.each([
    ['mm9pdy', 'MM9PDY'],
    [' M17-M17 A ', 'M17-M17 A'],
    ['ECHO', 'ECHO'],
    ['A/B.C-1', 'A/B.C-1'],
    ['.........', '.........'],
  ])('takes %j as %j', (text, expected) => {
    expect(normalizeM17ContactCallsign(text)).toBe(expected);
  });

  it.each(['', '   ', 'ALL', 'all', '@ALL', 'TOOLONG123', 'MM9*PDY', '#PARROT'])(
    'refuses %j',
    (text) => {
      expect(normalizeM17ContactCallsign(text)).toBeNull();
    },
  );
});

describe('M17 contacts', () => {
  const paddy = m17('Paddy', 'MM9PDY');
  const reflector = m17('Reflector', 'M17-M17 A');
  const dmr = { ...newDigitalContact('p', 'Alice', 2_340_001, 'dmr'), callsign: 'MM9PDY' };

  it('knows an M17 contact by its mode', () => {
    expect(isM17Contact(paddy)).toBe(true);
    expect(isM17Contact(dmr)).toBe(false);
    expect(m17Contacts([dmr, paddy, reflector])).toEqual([paddy, reflector]);
  });

  it('labels an M17 contact by callsign and any other contact by ID', () => {
    expect(digitalContactAddressLabel(paddy)).toBe('MM9PDY');
    expect(digitalContactAddressLabel(dmr)).toBe('2340001');
    expect(digitalContactAddressLabel(m17('Blank', ''))).toBe('—');
  });

  it('finds a second M17 contact with the same callsign, ignoring case and other modes', () => {
    const all = [dmr, paddy, reflector];
    expect(findM17ContactWithCallsign(all, 'mm9pdy')).toBe(paddy);
    expect(findM17ContactWithCallsign(all, 'mm9pdy', paddy.id)).toBeUndefined();
    expect(findM17ContactWithCallsign(all, 'M17-M17 A', paddy.id)).toBe(reflector);
    expect(findM17ContactWithCallsign(all, 'ALL')).toBeUndefined();
  });
});
