import type { RadioChannelDto } from '../../radioChannelDto.ts';
import type { RadioWriteOrganisation } from '../../radioWriteProjection.ts';
import type { RadioWriteRefusal } from '../../types.ts';
import { isBtechToneEncodable } from './dcsTable.ts';
import type { BtechLayout } from './layout.ts';

function describeTone(t: NonNullable<RadioChannelDto['rxTone']>): string {
  if (t.kind === 'ctcss') return `CTCSS ${t.hz} Hz`;
  if (t.kind === 'dcs') return `DCS ${String(t.code).padStart(3, '0')}`;
  return 'that tone';
}

/** Pure checks on the prepared projection: tones the radio cannot store and slots outside its memory. */
export function checkBtechWriteProjection(
  layout: BtechLayout,
  prepared: { channels: readonly RadioChannelDto[]; organisation: RadioWriteOrganisation },
): RadioWriteRefusal[] {
  const out: RadioWriteRefusal[] = [];
  prepared.channels.forEach((ch, channelIndex) => {
    if (ch.empty) return;
    if (ch.slotIndex < 1 || ch.slotIndex > layout.channelCount) {
      out.push({
        message: `Slot ${ch.slotIndex} ${ch.wireName}: the ${layout.protocolLabel} has slots 1 to ${layout.channelCount}.`,
        retry: 'none',
        channelIndex,
      });
      return;
    }
    for (const tone of [ch.rxTone, ch.txTone]) {
      if (tone && !isBtechToneEncodable(tone)) {
        out.push({
          message: `Slot ${ch.slotIndex} ${ch.wireName}: ${describeTone(tone)} isn't a code the ${layout.protocolLabel} can store.`,
          retry: 'none',
          channelIndex,
        });
        break;
      }
    }
  });
  return out;
}
