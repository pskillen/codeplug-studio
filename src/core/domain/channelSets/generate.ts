import { newChannel } from '../factories.ts';
import { defaultModeProfile } from '../modeProfiles.ts';
import type {
  Channel,
  ChannelModeProfile,
  ChannelModeProfileAnalog,
  ChannelModeProfileDMR,
} from '../../models/library.ts';
import { channelSetDefinition } from './definitions.ts';
import type { ChannelSetDefinition, ChannelSetGenerateOptions, ChannelSetId } from './types.ts';

function applyNamePrefix(name: string, prefix: string | undefined): string {
  const trimmed = prefix?.trim() ?? '';
  if (!trimmed) return name;
  return `${trimmed}${name}`;
}

function fmNfmProfile(bandwidthKHz: number): ChannelModeProfileAnalog {
  const base = defaultModeProfile('fm') as ChannelModeProfileAnalog;
  return { ...base, bandwidthKHz };
}

function dmrSimplexProfile(colourCode: number, timeslot: 1 | 2): ChannelModeProfileDMR {
  const base = defaultModeProfile('dmr') as ChannelModeProfileDMR;
  return { ...base, dmrMode: 'dmo-simplex', colourCode, timeslot };
}

function setModeProfile(def: ChannelSetDefinition, bandwidthKHz: number): ChannelModeProfile {
  if (def.mode === 'dmr' && def.dmr) {
    return dmrSimplexProfile(def.dmr.colourCode, def.dmr.timeslot);
  }
  // The default profile is what a dPMR446 radio uses: Common ID 1, channel code from the frequency.
  if (def.mode === 'dpmr') return defaultModeProfile('dpmr');
  return fmNfmProfile(bandwidthKHz);
}

export function generateChannelsFromSet(
  projectId: string,
  setId: ChannelSetId,
  options: ChannelSetGenerateOptions = {},
): Channel[] {
  const def = channelSetDefinition(setId);
  const forbidTransmitOverride =
    (options.forbidTransmit ?? def.defaultForbidTransmit) ? 'forbid' : 'default';
  const power = options.power !== undefined ? options.power : (def.defaultPower ?? null);
  const bandwidthKHz = options.bandwidthKHz ?? def.defaultBandwidthKHz;

  return def.templates().map((template) => {
    const name = applyNamePrefix(template.name, options.namePrefix);
    const base = newChannel(projectId, name);
    return {
      ...base,
      rxFrequency: template.rxFrequencyHz,
      txFrequency: template.txFrequencyHz,
      power,
      forbidTransmit: forbidTransmitOverride,
      modeProfiles: [setModeProfile(def, bandwidthKHz)],
    };
  });
}
