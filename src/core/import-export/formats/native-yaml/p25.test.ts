import { stringify } from 'yaml';
import { expect, it } from 'vitest';
import {
  newChannel,
  newOwnDigitalId,
  newRxGroupList,
  newTalkGroup,
} from '@core/domain/factories.ts';
import { documentFromAggregate } from '../../projectDocument.ts';
import { serialiseProject } from './serialise.ts';
import { parseProjectDocument } from './parse.ts';
import { FIXTURE_PROJECT_ID, minimalProjectAggregate } from './testFixtures.ts';

const defaults = {
  mode: 'p25',
  rxNac: null,
  txNac: null,
  squelchMode: null,
  operatingMode: null,
  ownDigitalIdId: null,
  contactRef: null,
  rxGroupListId: null,
};
it('schema 32 P25 stub loads as the typed profile', () => {
  const document = documentFromAggregate(minimalProjectAggregate());
  const yaml = stringify({
    ...document,
    studioSchemaVersion: 32,
    library: {
      ...document.library,
      channels: [{ ...newChannel(FIXTURE_PROJECT_ID, 'P25'), modeProfiles: [{ mode: 'p25' }] }],
    },
  });
  expect(parseProjectDocument(yaml).channels[0].modeProfiles).toEqual([defaults]);
});

it('schema 33 P25 profile round-trips', () => {
  const id = { ...newOwnDigitalId(FIXTURE_PROJECT_ID, 'p25', 'Unit', 123), isDefault: true };
  const tg = newTalkGroup(FIXTURE_PROJECT_ID, 'P25 group', 1, 'p25');
  const list = newRxGroupList(FIXTURE_PROJECT_ID, 'P25 RX');
  const profile = {
    ...defaults,
    mode: 'p25' as const,
    rxNac: 0x293,
    squelchMode: 'selective' as const,
    operatingMode: 'direct' as const,
    ownDigitalIdId: id.id,
    contactRef: { kind: 'talkGroup' as const, id: tg.id },
    rxGroupListId: list.id,
  };
  const yaml = serialiseProject({
    ...minimalProjectAggregate(),
    channels: [{ ...newChannel(FIXTURE_PROJECT_ID, 'P25'), modeProfiles: [profile] }],
    ownDigitalIds: [id],
    talkGroups: [tg],
    rxGroupLists: [list],
  });
  expect(yaml).toContain('studioSchemaVersion: 33');
  expect(parseProjectDocument(yaml).channels[0].modeProfiles).toEqual([profile]);
});

it('P25 Digital ID loads', () => {
  const id = newOwnDigitalId(FIXTURE_PROJECT_ID, 'p25', 'Unit', 16777214);
  expect(
    parseProjectDocument(serialiseProject({ ...minimalProjectAggregate(), ownDigitalIds: [id] }))
      .ownDigitalIds,
  ).toEqual([id]);
});

it('P25 profile naming a DMR Digital ID is refused', () => {
  const id = newOwnDigitalId(FIXTURE_PROJECT_ID, 'dmr', 'Unit', 123);
  const profile = { ...defaults, mode: 'p25' as const, ownDigitalIdId: id.id };
  const yaml = serialiseProject({
    ...minimalProjectAggregate(),
    channels: [{ ...newChannel(FIXTURE_PROJECT_ID, 'P25 test'), modeProfiles: [profile] }],
    ownDigitalIds: [id],
  });
  expect(() => parseProjectDocument(yaml)).toThrow(
    /Channel "P25 test" P25 profile names ownDigitalIdId/,
  );
});

it('P25 profile calling a missing talk group is refused', () => {
  const profile = {
    ...defaults,
    mode: 'p25' as const,
    contactRef: { kind: 'talkGroup' as const, id: 'missing' },
  };
  const yaml = serialiseProject({
    ...minimalProjectAggregate(),
    channels: [{ ...newChannel(FIXTURE_PROJECT_ID, 'P25 test'), modeProfiles: [profile] }],
  });
  expect(() => parseProjectDocument(yaml)).toThrow(/not found/i);
});

it('studioSchemaVersion 34 is refused', () => {
  const yaml = serialiseProject(minimalProjectAggregate()).replace(
    'studioSchemaVersion: 33',
    'studioSchemaVersion: 34',
  );
  expect(() => parseProjectDocument(yaml)).toThrow(/Unsupported studioSchemaVersion: 34/);
});
