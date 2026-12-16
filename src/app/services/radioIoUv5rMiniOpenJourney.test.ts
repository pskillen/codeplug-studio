/**
 * The owner's journey (D32), on fakes: a stock radio flashed to Open-UV5R-Mini 1.0.25 with the web flasher (stock
 * codeplug still in SPI, zone sector blank), straight into Studio, a library build written over Bluetooth. The radio
 * must end with an image its firmware accepts and nothing outside Open's write map touched.
 *
 * Set `UV5R_OPEN_JOURNEY_DUMP=<path>` to save the radio's 64 KiB image after the Write (for an outside check with
 * Open's own web CPS decoders).
 */

import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { withExportEligibleDefaults } from '@core/domain/channelTestHelpers.ts';
import { newChannel, newRadioBuildForProfile, newZone } from '@core/domain/factories.ts';
import { seedZoneGroupingFromLibrary } from '@core/domain/zoneGroupingLayout.ts';
import type { Channel, Zone } from '@core/models/library.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import { createRadioSession } from '@integrations/radio-io/kit/session.ts';
import { crc16Xmodem } from '@integrations/radio-io/radios/dm32uv/firmwareUpdate/crc16Xmodem.ts';
import { UV5R_MINI_LAYOUT as layout } from '@integrations/radio-io/radios/uv17pro-family/layout.ts';
import { FakeMiniRadio } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/fakeMiniRadio.ts';
import { createFakeOpenGatt } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/fakeOpenGatt.ts';
import { createRealisticPriorImage } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/realisticPriorImage.ts';
import {
  UV5R_MINI_FFE0_LINK,
  UV5R_MINI_NUS_LINK,
} from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import { decodeChannelsFromImage } from '@integrations/radio-io/radios/uv5r-mini/channelCodec.ts';
import { UV5R_MINI_DESCRIPTOR } from '@integrations/radio-io/radios/uv5r-mini/descriptor.ts';
import {
  decodeUv5rMiniZoneTable,
  MMZ1_BASE,
  MMZ1_END,
} from '@integrations/radio-io/radios/uv5r-mini/modData/index.ts';
import { Uv5rMiniProtocol } from '@integrations/radio-io/radios/uv5r-mini/protocol.ts';
import { UV5R_MINI_OPEN_WRITE_SPANS } from '@integrations/radio-io/radios/uv5r-mini/writeInterlock.ts';
import { FAKE_DEVICE } from '@integrations/radio-io/transport/ble/__fixtures__/fakeGattBackend.ts';
import { openBlePipe } from '@integrations/radio-io/transport/ble/blePipe.ts';
import { prepareRadioWriteImage, uploadPreparedRadioWrite } from './radioIoSession.ts';

const OPEN = 'radio-io-uv5r-mini-open';

/** Open-UV5R-Mini's TX lock block address (read only; `program.c` LOCK_ADDR). */
const LOCK_ADDR = 0x9040;

function ch(id: string, name: string, mhz: number): Channel {
  return withExportEligibleDefaults({
    ...newChannel('p1', name, ''),
    id,
    rxFrequency: mhz * 1_000_000,
    txFrequency: mhz * 1_000_000,
  });
}

function zone(id: string, name: string, channelIds: string[]): Zone {
  return {
    ...newZone('p1', name),
    id,
    members: channelIds.map((channelId) => ({ kind: 'channel' as const, channelId })),
  };
}

/** A radio as Open's web flasher leaves it: the stock codeplug in SPI, the zone sector blank, Open's own areas set. */
function freshOpenRadio(): FakeMiniRadio {
  const radio = new FakeMiniRadio(undefined, { firmware: 'open', openVersion: '1.0.25' });
  for (let i = 0; i < radio.flash.length; i++) radio.flash[i] = (i * 7 + 3) & 0xff;
  const stock = createRealisticPriorImage();
  radio.flash.set(stock.subarray(0, 0x8040), 0x0000);
  radio.flash.set(stock.subarray(0x8040, 0x8080), 0x9000);
  radio.flash.set(stock.subarray(0x8080, 0x8240), 0xa000);
  radio.flash.fill(0xff, MMZ1_BASE, MMZ1_END);
  radio.flash.set([0x54, 1, 2, 0], LOCK_ADDR);
  return radio;
}

function inWriteSpans(addr: number): boolean {
  return UV5R_MINI_OPEN_WRITE_SPANS.some(([lo, hi]) => addr >= lo && addr < hi);
}

describe('UV-5R Mini Open-UV5R-Mini journey', () => {
  it('fresh Open radio: write a library build over Bluetooth', async () => {
    const radio = freshOpenRadio();
    const before = radio.flash.slice();

    const library: LibrarySlice = {
      channels: [
        ch('a', 'GB3AA', 145.725),
        ch('b', 'Calling', 145.5),
        ch('c', 'UHF simplex', 433.5),
        ch('d', 'PMR 1', 446.00625),
      ],
      zones: [zone('z1', 'Local', ['a', 'b']), zone('z2', 'UHF', ['c', 'd', 'b'])],
      scanLists: [],
      talkGroups: [],
      digitalContacts: [],
      analogContacts: [],
      rxGroupLists: [],
      aprsConfiguration: null,
    };
    const { build, egress } = newRadioBuildForProfile('p1', OPEN);
    build.layout = { sections: [seedZoneGroupingFromLibrary(library)] };
    const prepared = await prepareRadioWriteImage(build, egress, library);
    expect(prepared.organisation.zones).toHaveLength(2);

    const pipe = await openBlePipe(
      createFakeOpenGatt(radio, { paired: true }),
      FAKE_DEVICE,
      [UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK],
      { interChunkDelayMs: 0 },
    );
    expect(pipe.link?.kind === 'ble' && pipe.link.spec.id).toBe(UV5R_MINI_NUS_LINK.id);
    const proto = new Uv5rMiniProtocol();
    await proto.connect(pipe, { settleScale: 0 });
    const session = createRadioSession({ descriptor: UV5R_MINI_DESCRIPTOR, pipe, radio: proto });
    const result = await uploadPreparedRadioWrite(session, egress, prepared.image, {
      organisation: prepared.organisation,
      channels: prepared.channels,
    });
    await pipe.close();
    expect(result.warnings ?? []).toEqual([]);
    expect(proto.getWriteProfile()).toBe('open');

    // Every W inside Open's write map, 64-byte payloads, the zone table last and header first.
    const ws = radio.wAddresses();
    expect(ws.every(inWriteSpans)).toBe(true);
    expect(radio.writes.filter((w) => w[0] === 0x57).every((w) => w.length === 68)).toBe(true);
    const firstZone = ws.indexOf(MMZ1_BASE);
    expect(firstZone).toBeGreaterThan(0);
    expect(ws.slice(firstZone).every((a) => a >= MMZ1_BASE && a < MMZ1_END)).toBe(true);

    // Nothing outside the write spans changed; Open's TX lock block at 0x9040 is untouched.
    const changedOutside: number[] = [];
    for (let a = 0; a < radio.flash.length; a++) {
      if (!inWriteSpans(a) && radio.flash[a] !== before[a]) changedOutside.push(a);
    }
    expect(changedOutside).toEqual([]);
    expect([...radio.flash.subarray(LOCK_ADDR, LOCK_ADDR + 4)]).toEqual([0x54, 1, 2, 0]);

    // Channels decode as the build has them.
    const live = decodeChannelsFromImage(radio.flash.subarray(0, layout.channelSpan)).filter(
      (c) => !c.empty,
    );
    const wanted = prepared.channels.filter((c) => !c.empty);
    expect(live.map((c) => [c.slotIndex, c.wireName, c.rxHz])).toEqual(
      wanted.map((c) => [c.slotIndex, c.wireName, c.rxHz]),
    );

    // The zone table decodes under the radio's reader rules, with a good MMZ1 CRC.
    const sector = radio.sector();
    const table = decodeUv5rMiniZoneTable(sector);
    expect('zones' in table && table.zones.map((z) => z.name)).toEqual(
      prepared.organisation.zones!.map((z) => z.wireName),
    );
    expect('zones' in table && table.zones.map((z) => z.slotIndexes.length)).toEqual([2, 3]);
    const n = sector[5]!;
    const covered = new Uint8Array(62 + n * (16 + 128));
    covered.set(sector.subarray(0, 62));
    covered.set(sector.subarray(0x200, 0x200 + 16 * n), 62);
    covered.set(sector.subarray(0x400, 0x400 + 128 * n), 62 + 16 * n);
    expect(crc16Xmodem(covered)).toBe(sector[62]! | (sector[63]! << 8));
    expect(sector[8]! | (sector[9]! << 8)).toBe(999);

    const dump = process.env.UV5R_OPEN_JOURNEY_DUMP;
    if (dump) writeFileSync(dump, radio.flash);
  });
});
