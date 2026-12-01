import { describe, expect, it } from 'vitest';
import { newDigitalContact } from './factories.ts';
import { normalizeM17ContactCallsign } from './m17Address.ts';
import {
  digitalContactAddressLabel,
  findM17ContactWithCallsign,
  isM17Contact,
  m17Contacts,
  m17DestinationLabel,
  resolveM17Destination,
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

describe('resolveM17Destination', () => {
  const paddy = m17('Paddy', 'MM9PDY');
  const ref = { kind: 'digitalContact' as const, id: paddy.id };

  it('gives the stored text when no contact is picked', () => {
    expect(resolveM17Destination({ destination: 'ECHO' }, [paddy])).toEqual({
      destination: 'ECHO',
      contact: null,
      dangling: false,
    });
  });

  it('gives the contact callsign as it is now, not the text stored when it was picked', () => {
    const moved = { ...paddy, callsign: 'mm9pdy/p' };
    const resolved = resolveM17Destination({ destination: 'MM9PDY', destinationRef: ref }, [moved]);
    expect(resolved.destination).toBe('MM9PDY/P');
    expect(resolved.contact).toBe(moved);
    expect(resolved.dangling).toBe(false);
  });

  it('falls back to the stored text when the contact is gone, is not M17, or has no callsign', () => {
    const profile = { destination: 'MM9PDY', destinationRef: ref };
    const fallback = { destination: 'MM9PDY', contact: null, dangling: true };
    expect(resolveM17Destination(profile, [])).toEqual(fallback);
    expect(resolveM17Destination(profile, [{ ...paddy, mode: 'dmr' as const }])).toEqual(fallback);
    expect(resolveM17Destination(profile, [{ ...paddy, callsign: 'ALL' }])).toEqual(fallback);
  });

  it('labels a destination with the contact name and its callsign', () => {
    expect(m17DestinationLabel({ destination: 'MM9PDY', destinationRef: ref }, [paddy])).toBe(
      'Paddy (MM9PDY)',
    );
    expect(m17DestinationLabel({ destination: '' }, [paddy])).toBe('ALL');
    expect(m17DestinationLabel({ destination: 'AB1CD' }, [paddy])).toBe('AB1CD');
    expect(
      m17DestinationLabel({ destination: 'X', destinationRef: ref }, [
        { ...paddy, name: 'MM9PDY' },
      ]),
    ).toBe('MM9PDY');
  });
});
