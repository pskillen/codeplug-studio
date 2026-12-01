import { describe, expect, it } from 'vitest';
import { newDigitalContact } from '@core/domain/factories.ts';
import {
  m17DestinationOptions,
  m17DestinationPatch,
  m17DestinationValue,
} from './m17DestinationOptions.ts';

const paddy = { ...newDigitalContact('p', 'Paddy', 0, 'm17'), id: 'c-paddy', callsign: 'MM9PDY' };
const reflector = {
  ...newDigitalContact('p', 'Reflector', 0, 'm17'),
  id: 'c-ref',
  callsign: 'M17-M17 A',
};
const dmr = {
  ...newDigitalContact('p', 'Alice', 2_340_001, 'dmr'),
  id: 'c-dmr',
  callsign: 'GM0AAA',
};
const contacts = [dmr, paddy, reflector];

function groups(destination: string, search = '', destinationRef?: { id: string }) {
  const profile = {
    destination,
    ...(destinationRef
      ? { destinationRef: { kind: 'digitalContact' as const, id: destinationRef.id } }
      : {}),
  };
  return m17DestinationOptions(profile, contacts, search).map((group) => [
    group.group,
    group.items.map((item) => item.label),
  ]);
}

describe('M17 destination picker options', () => {
  it('lists the fixed rows, then the M17 contacts only', () => {
    expect(groups('')).toEqual([
      ['Fixed', ['ALL', 'ECHO', 'INFO', 'UNLINK']],
      ['Contacts', ['Paddy (MM9PDY)', 'Reflector (M17-M17 A)']],
    ]);
  });

  it('adds a Typed group for the channel own callsign and for a valid callsign being typed', () => {
    expect(groups('AB1CD')[2]).toEqual(['Typed', ['AB1CD']]);
    expect(groups('AB1CD', ' gb7xx b ')[2]).toEqual(['Typed', ['AB1CD', 'GB7XX B']]);
    expect(groups('', 'echo')).toHaveLength(2);
    expect(groups('', '@ECHO')).toHaveLength(2);
    expect(groups('', 'TOOLONG1234')).toHaveLength(2);
  });

  it('leaves the Contacts group out when the library has no M17 contact', () => {
    expect(m17DestinationOptions({ destination: '' }, [dmr]).map((g) => g.group)).toEqual([
      'Fixed',
    ]);
  });
});

describe('M17 destination value and patch', () => {
  it('reads blank and ALL as the fixed ALL row', () => {
    expect(m17DestinationValue({ destination: '' }, contacts)).toBe('fixed:ALL');
    expect(m17DestinationValue({ destination: '@all' }, contacts)).toBe('fixed:ALL');
    expect(m17DestinationValue({ destination: 'ECHO' }, contacts)).toBe('fixed:ECHO');
    expect(m17DestinationValue({ destination: 'AB1CD' }, contacts)).toBe('typed:AB1CD');
  });

  it('reads a picked contact, and falls back to the stored text when it is gone', () => {
    const profile = {
      destination: 'MM9PDY',
      destinationRef: { kind: 'digitalContact' as const, id: paddy.id },
    };
    expect(m17DestinationValue(profile, contacts)).toBe('contact:c-paddy');
    expect(m17DestinationValue(profile, [dmr])).toBe('typed:MM9PDY');
  });

  it('a picked contact sets the ref and keeps its callsign as the stored text', () => {
    expect(m17DestinationPatch('contact:c-ref', contacts)).toEqual({
      destination: 'M17-M17 A',
      destinationRef: { kind: 'digitalContact', id: 'c-ref' },
    });
  });

  it('a fixed row or typed callsign sets the text and clears the ref', () => {
    expect(m17DestinationPatch('fixed:ALL', contacts)).toEqual({ destination: '' });
    expect(m17DestinationPatch('fixed:UNLINK', contacts)).toEqual({ destination: 'UNLINK' });
    expect(m17DestinationPatch('typed:AB1CD', contacts)).toEqual({ destination: 'AB1CD' });
    expect(m17DestinationPatch(null, contacts)).toEqual({ destination: '' });
    expect('destinationRef' in m17DestinationPatch('typed:AB1CD', contacts)).toBe(true);
  });
});
