import type { Channel } from '../../models/library.ts';

export type ChannelSetId =
  | 'pmr446'
  | 'dmr446'
  | 'dpmr446'
  | 'uk-vhf-simplex-v'
  | 'uk-vhf-simplex-s'
  | 'uk-uhf-simplex-u'
  | 'uk-uhf-simplex-s'
  | 'uk-cb-2781'
  | 'eu-cb-cept';

export interface ChannelSetTemplate {
  name: string;
  rxFrequencyHz: number;
  txFrequencyHz: number;
}

export interface ChannelSetDefinition {
  id: ChannelSetId;
  label: string;
  description: string;
  defaultForbidTransmit: boolean;
  defaultBandwidthKHz: number;
  /** Power percent used when none is given; `null` or absent is the radio default. */
  defaultPower?: number | null;
  /** Channel mode generated for every template; defaults to analogue `fm`. `dpmr` channels get the default profile. */
  mode?: 'fm' | 'dmr' | 'dpmr';
  /** DMR sets only: simplex (DMO) colour code and timeslot applied to every channel. */
  dmr?: { colourCode: number; timeslot: 1 | 2 };
  templates: () => ChannelSetTemplate[];
}

export interface ChannelSetGenerateOptions {
  /** Prepended to each generated channel name when non-empty. */
  namePrefix?: string;
  power?: number | null;
  forbidTransmit?: boolean;
  /** FM channel bandwidth in kHz; defaults to the set definition (12.5). */
  bandwidthKHz?: number;
}

export interface ChannelSetDedupResult {
  toAdd: Channel[];
  skippedByRxHz: Channel[];
  skippedByName: Channel[];
}
