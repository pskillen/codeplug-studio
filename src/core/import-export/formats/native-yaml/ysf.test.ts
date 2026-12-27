import { stringify } from 'yaml';
import { describe, expect, it } from 'vitest';
import { newChannel, newOwnDigitalId } from '@core/domain/factories.ts';
import type { ChannelModeProfileYsf } from '@core/models/library.ts';
import { documentFromAggregate } from '../../projectDocument.ts';
import { parseProjectDocument } from './parse.ts';
import { serialiseProject } from './serialise.ts';
import { FIXTURE_PROJECT_ID, minimalProjectAggregate } from './testFixtures.ts';

const older: ChannelModeProfileYsf = { mode: 'ysf', dgId: 12, wiresDtmfId: '12345' };

function aggregate(profile: ChannelModeProfileYsf) {
  return {
    ...minimalProjectAggregate(),
    channels: [{ ...newChannel(FIXTURE_PROJECT_ID, 'Fusion'), modeProfiles: [profile] }],
  };
}

describe('native YAML YSF', () => {
  it('round-trips the RX DG-ID, the PTT voice and the callsign', () => {
    const profile: ChannelModeProfileYsf = { ...older, rxDgId: 0, voiceMode: 'vw' };
    const callsign = {
      ...newOwnDigitalId(FIXTURE_PROJECT_ID, 'ysf', 'Home', 'N0CALL-123'),
      isDefault: true,
    };
    const parsed = parseProjectDocument(
      serialiseProject({ ...aggregate(profile), ownDigitalIds: [callsign] }),
    );
    expect(parsed.channels[0]?.modeProfiles).toEqual([profile]);
    expect(parsed.ownDigitalIds).toEqual([callsign]);
  });

  it('keeps a profile from before those fields as it was', () => {
    const yaml = serialiseProject(aggregate(older));
    expect(yaml).not.toMatch(/rxDgId|voiceMode/);
    expect(parseProjectDocument(yaml).channels[0]?.modeProfiles).toEqual([older]);
  });

  it('refuses an unknown PTT voice and a callsign the radio cannot hold', () => {
    const withLibrary = (library: object) => {
      const document = documentFromAggregate(aggregate(older));
      return stringify({ ...document, library: { ...document.library, ...library } });
    };
    expect(() =>
      parseProjectDocument(
        withLibrary({
          channels: [
            {
              ...newChannel(FIXTURE_PROJECT_ID, 'Fusion'),
              modeProfiles: [{ ...older, voiceMode: 'wide' }],
            },
          ],
        }),
      ),
    ).toThrow(/voiceMode/);
    expect(() =>
      parseProjectDocument(
        withLibrary({
          ownDigitalIds: [newOwnDigitalId(FIXTURE_PROJECT_ID, 'ysf', 'Home', 'N0 CALL')],
        }),
      ),
    ).toThrow(/YSF callsign must be/);
  });
});
