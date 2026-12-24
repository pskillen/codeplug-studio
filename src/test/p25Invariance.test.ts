import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  newChannel,
  newDigitalContact,
  newOwnDigitalId,
  newRadioBuildForProfile,
  newTalkGroup,
  newZone,
} from '@core/domain/factories.ts';
import { withExportEligibleDefaults } from '@core/domain/channelTestHelpers.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import type { ChannelModeProfile } from '@core/models/library.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import type { NeonplugSerialiseOptions } from '@core/import-export/formats/neonplug/serialise.ts';
import { exportBuildAll, exportBuildBinary } from '@core/services/exportBuild.ts';

const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const filesHash = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([name, data]) => [name, sha(data)]));
function library(): LibrarySlice {
  const project = 'p1';
  const fm = defaultModeProfile('fm');
  const dmr = {
    ...defaultModeProfile('dmr'),
    contactRef: { kind: 'talkGroup' as const, id: 'tg' },
  };
  const profiles: ChannelModeProfile[][] = [
    [fm],
    [dmr],
    [defaultModeProfile('nxdn')],
    [defaultModeProfile('p25')],
    [fm, defaultModeProfile('p25')],
  ];
  const channels = profiles.map((modeProfiles, i) =>
    withExportEligibleDefaults(
      { ...newChannel(project, `Channel ${i}`, `CALL${i}`), id: `ch-${i}`, modeProfiles },
      430.1 + i * 0.1,
    ),
  );
  return {
    channels,
    zones: [
      {
        ...newZone(project, 'Zone'),
        id: 'zone',
        members: channels.map((ch) => ({ kind: 'channel' as const, channelId: ch.id })),
      },
    ],
    scanLists: [],
    talkGroups: [{ ...newTalkGroup(project, 'Local', 9), id: 'tg' }],
    digitalContacts: [{ ...newDigitalContact(project, 'Friend', 2351299), id: 'contact' }],
    ownDigitalIds: [
      { ...newOwnDigitalId(project, 'dmr', 'Me', 2351234), id: 'own', isDefault: true },
    ],
    analogContacts: [],
    rxGroupLists: [],
    aprsConfiguration: null,
  };
}
function fileExport(profileId: string) {
  return { ...newRadioBuildForProfile('p1', profileId), library: library() };
}
const options: NeonplugSerialiseOptions = { exportDate: '2026-01-01T00:00:00.000Z' };
describe('P25 export invariance', () => {
  it('OpenGD77', () => {
    expect(filesHash(exportBuildAll({ ...fileExport('opengd77-1701'), options }).files)).toEqual({
      'APRS.csv': '176b6137ebe177cab5b2afff57884191bc23529f9a8da0ef4c7f6ccaf321a5bc',
      'Channels.csv': '9a267eafe163ff4ea4b828e19a2abd59c44f1f64c0d8df6845a0f2c1b2f54202',
      'Contacts.csv': '418f4cdd154738acdf3a293471e2afc3b81fb74ce25308bffb1d2874ded6018a',
      'DTMF.csv': 'eec48f5a902da6b4dc10df5574141765e5e521513b794cd7d0a1ecbea5931d7e',
      'TG_Lists.csv': '5eda580caebf965f5fdeb63c033c1adaf7e453460790a2e24d42304eb4eab931',
      'Zones.csv': '06c452f402f2a6de094b9896d83f53bb5e3c0a1aacb229e7fcda6b23a45abf5c',
    });
  });
  it('Anytone', () => {
    expect(
      filesHash(exportBuildAll({ ...fileExport('anytone-at-d890uv'), options }).files),
    ).toEqual({
      'Channel.CSV': '343cd327cd1d676b325f1c1a658475b0d0ce485128ab84a98892140b4c2e7cad',
      'DMRDigitalContactList.CSV':
        '9a2e99849e57439621b152dfc5a85c61261faf29400d4361ac74a9c9abe06d0c',
      'DMRReceiveGroupCallList.CSV':
        'c54f49dd4a7762b9a375cf8be46a0a83dd052c143f0a31757d898e9df4f4fede',
      'DMRTalkGroups.CSV': 'e651138cca2c1af9eefbc32c571e64676847795567bb134759d60ef62de3a50a',
      'DMRZone.CSV': 'd1002484be7fa64c50134dff371adb7c76622756efcd81fe8692865016efd3b8',
      'ScanList.CSV': '4698dcc9bb0d25ade0530531a925c5e4ab1be7bb41b0d6683f71a632400873c6',
    });
  });
  it('DM-32', () => {
    expect(
      filesHash(exportBuildAll({ ...fileExport('dm32-baofeng-dm32uv'), options }).files),
    ).toEqual({
      'Channels.csv': '556a3d85d4b3ab5ae6b7b0d8458c3c995d04b39807ca8b983dc883d28288d00f',
      'Contacts.csv': '8a894d05edb4f958e43a83cd6ab7e342493c4e987cd9ecc0c5710637af2338bc',
      'DTMFContacts.csv': '74a41466003845bdbdfbadcff8028d3cd8a1634b6013ece6c6a160f3f4cc9b4b',
      'RXGroupLists.csv': '14e42b7ced495fedfb643d6b7548badf0635a22cbdf7026f5cc91e6e49c50996',
      'Scan.csv': '94b7792f2b6236d01427965b7fa306fc774a9523f8db86243725c6da1251e1cd',
      'Talkgroups.csv': '0a40dbe226ac4ebfed91147ef61e948cc93068e6d4f6e48757b9d8853c0094f6',
      'Zones.csv': 'd90c1180762ac5e6dab77a80f1a15e7d4b15eb7b78a312df9cc0cf7d32753322',
    });
  });
  it('NeonPlug', () => {
    expect(filesHash(exportBuildAll({ ...fileExport('neonplug-dm32uv'), options }).files)).toEqual({
      'codeplug.json': '434f0c4cad6432e1d5d6566079ccdc7acac8ef3db3957dc0ed60df041da260aa',
    });
  });
  it('RadioFoundry', () => {
    // Re-pinned for #2075: the two DMR contact records gained their scope and check.
    expect(sha(exportBuildBinary(fileExport('radiofoundry-dm32uv')).bytes)).toBe(
      '9d304f6d49cb0a7beaf29d2f6a392451160315f86c020fdca57427490f450c37',
    );
  });
});
