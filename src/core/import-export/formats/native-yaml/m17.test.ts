import { stringify } from 'yaml';
import { describe, expect, it } from 'vitest';
import { newChannel, newDigitalContact, newOwnDigitalId } from '@core/domain/factories.ts';
import { documentFromAggregate } from '../../projectDocument.ts';
import { parseProjectDocument } from './parse.ts';
import { serialiseProject } from './serialise.ts';
import type { DigitalContact } from '@core/models/library.ts';
import { FIXTURE_PROJECT_ID, minimalProjectAggregate } from './testFixtures.ts';

const channel = {
  ...newChannel(FIXTURE_PROJECT_ID, 'Reflector'),
  callsign: 'GB7ABC',
  primaryMode: 'm17' as const,
};
const operator = {
  ...newOwnDigitalId(FIXTURE_PROJECT_ID, 'm17', 'Home', 'AB1CD/P'),
  isDefault: true,
};
const defaults = { mode: 'm17', can: null, playEveryCan: null, destination: '' } as const;

function m17Yaml(
  profile: Record<string, unknown>,
  identities: object[] = [operator],
  studioSchemaVersion = 31,
): string {
  const document = documentFromAggregate(minimalProjectAggregate());
  return stringify({
    ...document,
    studioSchemaVersion,
    library: {
      ...document.library,
      channels: [{ ...channel, modeProfiles: [profile] }],
      ownDigitalIds: identities,
    },
  });
}

describe('native YAML M17', () => {
  it('round-trips a typed M17 profile and a radio-wide identity', () => {
    const profile = { ...defaults, can: 3, playEveryCan: true, destination: 'M17-M17 A' };
    const yaml = serialiseProject({
      ...minimalProjectAggregate(),
      channels: [{ ...channel, modeProfiles: [profile] }],
      ownDigitalIds: [operator],
    });
    expect(yaml).toContain('studioSchemaVersion: 32');
    const parsed = parseProjectDocument(yaml);
    expect(parsed.channels[0]).toMatchObject({
      callsign: 'GB7ABC',
      primaryMode: 'm17',
      modeProfiles: [profile],
    });
    expect(parsed.ownDigitalIds).toEqual([operator]);
  });

  it('round-trips an M17 contact: mode, callsign and no numeric ID', () => {
    const contact = {
      ...newDigitalContact(FIXTURE_PROJECT_ID, 'Reflector', 0, 'm17'),
      callsign: 'M17-M17 A',
    };
    const yaml = serialiseProject({ ...minimalProjectAggregate(), digitalContacts: [contact] });
    expect(parseProjectDocument(yaml).digitalContacts).toEqual([contact]);
  });

  it('round-trips a destination picked from a contact, and one without', () => {
    const contact = {
      ...newDigitalContact(FIXTURE_PROJECT_ID, 'Reflector', 0, 'm17'),
      callsign: 'M17-M17 A',
    };
    const picked = {
      ...defaults,
      destination: 'M17-M17 A',
      destinationRef: { kind: 'digitalContact' as const, id: contact.id },
    };
    const typed = { ...defaults, destination: 'ECHO' };
    const yaml = serialiseProject({
      ...minimalProjectAggregate(),
      digitalContacts: [contact],
      channels: [
        { ...channel, modeProfiles: [picked] },
        { ...newChannel(FIXTURE_PROJECT_ID, 'Typed'), modeProfiles: [typed] },
      ],
    });
    const parsed = parseProjectDocument(yaml);
    expect(parsed.channels[0]?.modeProfiles).toEqual([picked]);
    expect(parsed.channels[1]?.modeProfiles).toEqual([typed]);
    expect('destinationRef' in parsed.channels[1]!.modeProfiles[0]!).toBe(false);
  });

  it('rejects a destination that names a missing contact or one that is not M17', () => {
    const dmrContact = newDigitalContact(FIXTURE_PROJECT_ID, 'Alice', 2_340_001, 'dmr');
    const withRef = (id: string) => {
      const document = documentFromAggregate(minimalProjectAggregate());
      return stringify({
        ...document,
        library: {
          ...document.library,
          digitalContacts: [dmrContact],
          channels: [
            {
              ...channel,
              modeProfiles: [{ ...defaults, destinationRef: { kind: 'digitalContact', id } }],
            },
          ],
        },
      });
    };
    expect(() => parseProjectDocument(withRef('gone'))).toThrow(/Digital contact ref not found/);
    expect(() => parseProjectDocument(withRef(dmrContact.id))).toThrow(/not an M17 contact/);
  });

  it('loads an active schema-30 stub with defaults', () => {
    const loaded = parseProjectDocument(m17Yaml({ mode: 'm17' }, [], 30));
    expect(loaded.channels[0]?.modeProfiles).toEqual([defaults]);
  });

  it('canonicalizes typed addresses and keeps an explicit false', () => {
    const loaded = parseProjectDocument(
      m17Yaml({ mode: 'm17', can: 15, playEveryCan: false, destination: ' @all ' }, [
        { ...operator, callsign: ' ab1cd/p ' },
      ]),
    );
    expect(loaded.channels[0]?.modeProfiles).toEqual([
      { ...defaults, can: 15, playEveryCan: false },
    ]);
    expect(loaded.ownDigitalIds).toEqual([operator]);
  });

  it.each([
    [{ can: -1 }, /\.can/],
    [{ can: 16 }, /\.can/],
    [{ can: 1.5 }, /\.can/],
    [{ can: '3' }, /\.can/],
    [{ playEveryCan: 'false' }, /\.playEveryCan/],
    [{ destination: 123 }, /\.destination/],
    [{ destination: 'AB*CD' }, /\.destination/],
  ])('rejects an invalid mode field %j', (fields, error) => {
    expect(() => parseProjectDocument(m17Yaml({ ...defaults, ...fields }))).toThrow(error);
  });

  it.each(['AB CD', '', 'ſ', 123])('rejects invalid operator callsign %j', (callsign) => {
    expect(() => parseProjectDocument(m17Yaml(defaults, [{ ...operator, callsign }]))).toThrow(
      /\.callsign/,
    );
  });

  it('rejects duplicate callsigns after canonicalization', () => {
    const duplicate = {
      ...newOwnDigitalId(FIXTURE_PROJECT_ID, 'm17'),
      callsign: ' ab1cd/p ',
    };
    expect(() => parseProjectDocument(m17Yaml(defaults, [operator, duplicate]))).toThrow(
      /more than once/,
    );
  });

  it('rejects several M17 defaults', () => {
    const duplicate = {
      ...newOwnDigitalId(FIXTURE_PROJECT_ID, 'm17', 'Club', 'AB2CD'),
      isDefault: true,
    };
    expect(() => parseProjectDocument(m17Yaml(defaults, [operator, duplicate]))).toThrow(
      /more than one default M17/,
    );
  });
});

describe('native YAML contacts with several modes (schema 32)', () => {
  it('round-trips a contact with DMR, P25, NXDN and M17, each ID in its own field', () => {
    const contact = {
      ...newDigitalContact(FIXTURE_PROJECT_ID, 'Paddy', 2_340_001, 'dmr'),
      modes: ['dmr', 'p25', 'nxdn', 'm17'] as DigitalContact['modes'],
      p25Id: 77,
      nxdnId: 1234,
      callsign: 'MM9PDY',
    };
    const yaml = serialiseProject({ ...minimalProjectAggregate(), digitalContacts: [contact] });
    expect(yaml).toContain('modes:\n        - dmr\n        - p25\n        - nxdn\n        - m17');
    expect(yaml).toContain('nxdnId: 1234');
    expect(yaml).toContain('p25Id: 77');
    expect(parseProjectDocument(yaml).digitalContacts).toEqual([contact]);
  });

  /** A schema-31 file: one `mode` per contact, its ID in `digitalId`. */
  function schema31Yaml(mode: string, digitalId: number, callsign: string): string {
    const contact = {
      ...newDigitalContact(FIXTURE_PROJECT_ID, 'Old', 0, 'dmr'),
      digitalId,
      callsign,
    };
    const current = serialiseProject({ ...minimalProjectAggregate(), digitalContacts: [contact] });
    const legacy = current
      .replace('studioSchemaVersion: 32', 'studioSchemaVersion: 31')
      .replace('      modes:\n        - dmr\n', `      mode: ${mode}\n`);
    expect(legacy).toContain(`mode: ${mode}`);
    expect(legacy).not.toContain('modes:');
    return legacy;
  }

  it.each([
    ['dmr', 2_340_001, '', { modes: ['dmr'], digitalId: 2_340_001 }],
    ['p25', 77, '', { modes: ['p25'], digitalId: 0, p25Id: 77 }],
    ['nxdn', 1234, '', { modes: ['nxdn'], digitalId: 0, nxdnId: 1234 }],
    ['m17', 0, 'MM9PDY', { modes: ['m17'], digitalId: 0, callsign: 'MM9PDY' }],
  ])(
    'loads a schema-31 %s contact as one contact with that mode and its ID in the right field',
    (mode, digitalId, callsign, want) => {
      const parsed = parseProjectDocument(schema31Yaml(mode, digitalId, callsign));
      expect(parsed.digitalContacts).toHaveLength(1);
      const contact = parsed.digitalContacts[0]!;
      expect(contact).toMatchObject({ name: 'Old', ...want });
      expect(contact).not.toHaveProperty('mode');
      if (mode !== 'p25') expect(contact.p25Id ?? null).toBeNull();
      if (mode !== 'nxdn') expect(contact.nxdnId ?? null).toBeNull();
    },
  );

  it('refuses a contact with an empty modes list or an unknown mode', () => {
    const contact = newDigitalContact(FIXTURE_PROJECT_ID, 'Bad', 5, 'dmr');
    const yaml = serialiseProject({ ...minimalProjectAggregate(), digitalContacts: [contact] });
    expect(() =>
      parseProjectDocument(yaml.replace('      modes:\n        - dmr\n', '      modes: []\n')),
    ).toThrow(/modes must list at least one mode/);
    expect(() => parseProjectDocument(yaml.replace('        - dmr\n', '        - c4fm\n'))).toThrow(
      /modes\[0\] is invalid/,
    );
  });
});
