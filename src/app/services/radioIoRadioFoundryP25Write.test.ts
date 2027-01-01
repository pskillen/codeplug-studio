import { describe, expect, it } from 'vitest';
import {
  emptyLibrary,
  newChannel,
  newOwnDigitalId,
  newRadioBuildForProfile,
  newTalkGroup,
} from '@core/domain/factories.ts';
import type { Channel, ChannelModeProfileAnalog } from '@core/models/library.ts';
import { createRadioSession } from '@integrations/radio-io/kit/session.ts';
import { readScriptedP25Settings } from '@integrations/radio-io/radios/radiofoundry/__fixtures__/settingsSector.ts';
import { DM32UV_RADIOFOUNDRY_CABLE_BOARD } from '@integrations/radio-io/radios/radiofoundry/board.ts';
import { DM32_RADIOFOUNDRY_DESCRIPTOR } from '@integrations/radio-io/radios/radiofoundry/descriptor.ts';
import { RadioFoundryCableProtocol } from '@integrations/radio-io/radios/radiofoundry/protocol.ts';
import { ScriptedPipe } from '@integrations/radio-io/radios/radiofoundry/__fixtures__/scriptedPipe.ts';
import { radioFoundryWritePreflight } from '@integrations/radio-io/radios/radiofoundry/writePreflight.ts';
import { prepareRadioWriteImage, uploadPreparedRadioWrite } from './radioIoSession.ts';

const FM: ChannelModeProfileAnalog = {
  mode: 'fm',
  squelch: null,
  rxTone: 'none',
  txTone: 'none',
  bandwidthKHz: 12.5,
};

describe('RadioFoundry P25 cable write session', () => {
  it('checks P25 on Connect, writes its tag and ID, and keeps the ID on an FM-only rewrite', async () => {
    const { build, egress } = newRadioBuildForProfile('p1', 'radio-io-dm32uv-radiofoundry');
    const talkGroup = newTalkGroup('p1', 'Town', 234, 'p25');
    const unitId = 12_345_678;
    const channel: Channel = {
      ...newChannel('p1', 'Local'),
      rxFrequency: 145_500_000,
      txFrequency: 145_500_000,
      forbidTransmit: 'allow',
      modeProfiles: [
        FM,
        {
          mode: 'p25',
          rxNac: null,
          txNac: null,
          squelchMode: null,
          operatingMode: null,
          ownDigitalIdId: null,
          contactRef: { kind: 'talkGroup', id: talkGroup.id },
          rxGroupListId: null,
        },
      ],
    };
    const library = {
      ...emptyLibrary(),
      channels: [channel],
      talkGroups: [talkGroup],
      ownDigitalIds: [
        { ...newOwnDigitalId('p1', 'dmr', 'Home', 2_351_234), isDefault: true },
        { ...newOwnDigitalId('p1', 'p25', 'Home', unitId), isDefault: true },
      ],
    };
    const prepared = await prepareRadioWriteImage(build, egress, library);
    expect(prepared.includesP25).toBe(true);
    expect(prepared.channels.map((row) => row.wireName)).toEqual(['Local-F', 'Local-P25']);

    const pipe = new ScriptedPipe(0xff);
    pipe.versionText = 'proto=1\nboard=DM-32UV\nfeatures=P25,NXDN\n';
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    const session = createRadioSession({
      descriptor: DM32_RADIOFOUNDRY_DESCRIPTOR,
      pipe,
      radio: proto,
    });
    const preflight = await radioFoundryWritePreflight(session, {
      includesP25: prepared.includesP25,
    });
    expect(preflight.refusal).toBeUndefined();
    expect(preflight.rows).toContainEqual({ label: 'P25', value: 'runs', status: 'ok' });

    await uploadPreparedRadioWrite(session, egress, prepared.image, {
      ...prepared,
      beforeTransmit: async ({ channelCount }) => {
        expect(channelCount).toBe(2);
      },
    });
    expect(readScriptedP25Settings(pipe)).toEqual({
      state: 'valid',
      tagCount: 1,
      channels: [{ channelNumber: 2, txAllowed: true, live: true }],
      unitId,
    });

    const fmOnly = await prepareRadioWriteImage(build, egress, {
      ...library,
      channels: [{ ...channel, modeProfiles: [FM] }],
    });
    expect(fmOnly.includesP25).toBe(false);
    await uploadPreparedRadioWrite(session, egress, fmOnly.image, fmOnly);
    expect(readScriptedP25Settings(pipe)).toEqual({
      state: 'valid',
      tagCount: 0,
      channels: [],
      unitId,
    });
  }, 60_000);
});
