/** Memory format 1.0 channels as the shared radio-boundary DTO. */
import { RADIO_IO_KT_WP12_MM9PDY_PROFILE } from '@core/import-export/formats/radio-io/profiles.ts';
import { percentToWire } from '@core/import-export/profileLadder.ts';
import type { RadioChannelDto } from '../../radioChannelDto.ts';
import type { DecodedMemory } from './image.ts';
import type { ChannelPower } from './records.ts';

const LADDER = RADIO_IO_KT_WP12_MM9PDY_PROFILE.powerLadder;

function powerPercent(power: ChannelPower): number {
  const step = LADDER.find((s) => s.wire.toLowerCase() === power);
  if (!step) throw new Error(`The power ladder has no ${power}`);
  return step.percent;
}

/** The step nearest to a percentage. No figure means the radio's default, which is high as on Studio's other radios. */
export function powerFromPercent(percent: number | null): ChannelPower {
  const wire = percent === null ? 'high' : percentToWire({ powerLadder: LADDER }, percent);
  return wire.toLowerCase() as ChannelPower;
}

/** The used, undamaged channels in slot order. */
export function channelsFromMemory(memory: DecodedMemory): RadioChannelDto[] {
  return [...memory.channels.records].map(([number, ch]) => ({
    slotIndex: number,
    empty: false,
    // The radio takes a channel without a name, but a library channel needs one.
    wireName: ch.name || `Channel ${number}`,
    rxHz: ch.rxHz,
    txHz: ch.txHz,
    rxTone: ch.rxTone,
    txTone: ch.txTone,
    powerPercent: powerPercent(ch.power),
    bandwidth: ch.narrow ? 'NFM' : 'FM',
    scanAdd: ch.scan,
    rxOnly: !ch.transmitAllowed,
    busyLock: ch.busyLock !== 'off',
  }));
}
