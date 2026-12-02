import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
/**
 * One library of multi-mode channels, built the same way for every radio target, so the
 * "what does this target get" rule is checked against the same inputs on every path.
 */
import {
  newChannel,
  newOwnDigitalId,
  newRadioBuildWithEgresses,
  newRxGroupList,
  newTalkGroup,
  newZone,
} from '@core/domain/factories.ts';
import type { Channel, ChannelModeProfile } from '@core/models/library.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import { assemble, type LibrarySlice } from '@core/services/assemble.ts';

export const MATRIX_PROJECT = '22222222-2222-4222-8222-222222222222';

const fm = (): ChannelModeProfile => ({
  mode: 'fm',
  squelch: null,
  rxTone: 'none',
  txTone: 'none',
  bandwidthKHz: 12.5,
});

export function matrixLibrary(): {
  library: LibrarySlice;
  names: string[];
  rxListId: string;
  talkGroupIds: string[];
} {
  const tgs = ['WW', 'Scotland', 'UK'].map((name, i) => newTalkGroup(MATRIX_PROJECT, name, 91 + i));
  const rxList = {
    ...newRxGroupList(MATRIX_PROJECT, 'Three'),
    members: tgs.map((tg) => ({ ref: { kind: 'talkGroup' as const, id: tg.id } })),
  };
  const dmr = (withRxList = false): ChannelModeProfile => ({
    mode: 'dmr',
    colourCode: 1,
    timeslot: 1,
    ownDigitalIdId: null,
    contactRef: withRxList ? null : { kind: 'talkGroup', id: tgs[0]!.id },
    rxGroupListId: withRxList ? rxList.id : null,
  });
  const nxdn = (): ChannelModeProfile => ({
    mode: 'nxdn',
    rxRan: 1,
    txRan: 1,
    ownDigitalIdId: null,
    contactRef: null,
  });
  const m17 = (): ChannelModeProfile => ({ mode: 'm17', can: 0, destination: '' });
  const make = (
    name: string,
    modeProfiles: ChannelModeProfile[],
    primaryMode: Channel['primaryMode'] = null,
  ): Channel => ({
    ...newChannel(MATRIX_PROJECT, name),
    rxFrequency: 145_500_000,
    txFrequency: 145_500_000,
    primaryMode,
    modeProfiles,
  });
  const channels = [
    make('FmDmr', [fm(), dmr()], 'fm'),
    make('DmrFm', [dmr(), fm()], 'dmr'),
    make('DmrNx', [dmr(), nxdn()]),
    make('DmrNxM17', [dmr(), nxdn(), m17()]),
    make('Hotspot', [fm(), dmr(), nxdn(), m17(), defaultModeProfile('p25')], 'fm'),
    make('MxN', [dmr(true)]),
    make('FmMxN', [fm(), dmr(true)], 'fm'),
    make('FmOnly', [fm()]),
    make('DmrOnly', [dmr()]),
  ];
  const zone = {
    ...newZone(MATRIX_PROJECT, 'Z1'),
    members: channels.map((channel) => ({ kind: 'channel' as const, channelId: channel.id })),
  };
  const ids = [newOwnDigitalId(MATRIX_PROJECT, 'dmr', 'DMR', 2340001)];
  ids[0]!.isDefault = true;
  const nx = newOwnDigitalId(MATRIX_PROJECT, 'nxdn', 'NXDN', 1234);
  nx.isDefault = true;
  const m = newOwnDigitalId(MATRIX_PROJECT, 'm17', 'M17', 'M0ABC');
  m.isDefault = true;
  return {
    library: {
      channels,
      zones: [zone],
      talkGroups: tgs,
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [rxList],
      scanLists: [],
      ownDigitalIds: [ids[0]!, nx, m],
    },
    names: channels.map((channel) => channel.name),
    rxListId: rxList.id,
    talkGroupIds: tgs.map((tg) => tg.id),
  };
}

/** Build for a radio target with its first (or named) compatible egress. */
export function matrixBuild(
  radioTargetId: string,
  profileId?: string,
): { build: RadioBuild; egress: EgressPath } {
  const { build, egressPaths } = newRadioBuildWithEgresses(MATRIX_PROJECT, radioTargetId);
  const egress = egressPaths.find((path) => path.profileId === profileId) ?? egressPaths[0]!;
  return { build, egress };
}

export function matrixAssembled(
  radioTargetId: string,
  library: LibrarySlice,
  profileId?: string,
): { assembled: ReturnType<typeof assemble>; build: RadioBuild; egress: EgressPath } {
  const { build, egress } = matrixBuild(radioTargetId, profileId);
  const assembled = assemble(build, library, {
    formatId: egress.formatId,
    profileId: egress.profileId,
  });
  return { assembled, build, egress };
}
