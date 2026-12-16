/**
 * UV-5R Mini Open-UV5R-Mini target: the `open` write profile by cable and over Open's Nordic UART link, the
 * Bluetooth family refusals (L7), and Backup / Restore of the zone region. Fakes only: `FakeMiniRadio` with
 * `firmware: 'open'` follows Open's write map (NAK outside it, erase only at 0xC000).
 */

import { describe, expect, it } from 'vitest';
import type { MemoryMap, RadioSession } from '../../types.ts';
import {
  RADIO_BACKUP_FORMAT,
  RADIO_BACKUP_VERSION,
  type RadioBackupManifestV1,
} from '../../backup/types.ts';
import { createMemoryMap } from '../../kit/memoryMap.ts';
import { FAKE_DEVICE } from '../../transport/ble/__fixtures__/fakeGattBackend.ts';
import { openBlePipe } from '../../transport/ble/blePipe.ts';
import { uv17ProBackupMemSpans } from '../uv17pro-family/backupRestoreRoles.ts';
import { uv17ProCrypt } from '../uv17pro-family/crypt.ts';
import { UV5R_MINI_LAYOUT as layout } from '../uv17pro-family/layout.ts';
import {
  FakeMiniRadio,
  OPEN_UV5R_MINI_NAK,
  type FakeOpenVersion,
} from './__fixtures__/fakeMiniRadio.ts';
import { createFakeMiniGatt } from './__fixtures__/fakeMiniGatt.ts';
import { createFakeOpenGatt } from './__fixtures__/fakeOpenGatt.ts';
import { UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK } from './bleLinks.ts';
import { UV5R_MINI_DESCRIPTOR } from './descriptor.ts';
import {
  encodeUv5rMiniZoneWrite,
  MMZ1_BASE,
  MMZ1_END,
  type Uv5rMiniZoneTableInput,
} from './modData/index.ts';
import { UV5R_MINI_OPEN_NO_ZONES_NOTICE, Uv5rMiniProtocol } from './protocol.ts';
import {
  UV5R_MINI_OPEN_LINK_REFUSAL,
  UV5R_MINI_STOCK_LINK_REFUSAL,
  UV5R_MINI_WIRELESS_CPS_BYTE,
  Uv5rMiniLinkMismatchError,
} from './writeInterlock.ts';
import {
  UV5R_MINI_MM9PDY_PROFILE_ID,
  UV5R_MINI_OPEN_PROFILE_ID,
  UV5R_MINI_ZONES_REGION_ID,
  uv5rMiniArchiveImageWithZoneTable,
  uv5rMiniZoneBackupRegion,
} from './zoneBackup.ts';

const SPECS = [UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK];

function range(start: number, size: number): number[] {
  const out: number[] = [];
  for (let a = start; a < start + size; a += 0x40) out.push(a);
  return out;
}

/** The clone Write at 0x40, block for block. */
const CLONE_PLAN = [...range(0x0000, 0x8040), ...range(0x9000, 0x40), ...range(0xa000, 0x1c0)];

function zones(n: number): Uv5rMiniZoneTableInput {
  return {
    writeScanSets: true,
    zones: Array.from({ length: n }, (_, i) => ({
      name: `Zone ${String(i + 1).padStart(2, '0')}`,
      slotIndexes: [998 - i, i, i + 100],
    })),
  };
}

const openRadio = (openVersion: FakeOpenVersion = '1.0.25') =>
  new FakeMiniRadio(undefined, { firmware: 'open', openVersion });

/** Seed the Write the way the session does: through the descriptor, with the build's profile id. */
function seed(proto: Uv5rMiniProtocol, profileId: string, intent: Uv5rMiniZoneTableInput | null) {
  UV5R_MINI_DESCRIPTOR.hydration.seedProtocolForUpload!(
    proto,
    undefined,
    intent
      ? {
          writeUv5rMiniZones: true,
          zones: intent.zones.map((z) => ({
            wireName: z.name,
            channelNumbers: z.slotIndexes.map((s) => s + 1),
          })),
        }
      : undefined,
    undefined,
    profileId,
  );
}

async function cableConnected(radio: FakeMiniRadio) {
  const proto = new Uv5rMiniProtocol();
  await proto.connect(radio, { handshake: 'none' });
  radio.writes.length = 0;
  return { proto, pipe: radio };
}

async function bleConnected(radio: FakeMiniRadio, gatt: 'open' | 'ffe0') {
  const backend =
    gatt === 'open' ? createFakeOpenGatt(radio, { paired: true }) : createFakeMiniGatt(radio);
  const pipe = await openBlePipe(backend, FAKE_DEVICE, SPECS, { interChunkDelayMs: 0 });
  const proto = new Uv5rMiniProtocol();
  await proto.connect(pipe, { settleScale: 0 });
  radio.writes.length = 0;
  return { proto, pipe };
}

async function checkWrite(proto: Uv5rMiniProtocol, pipe: unknown) {
  const session = { radio: proto, pipe, descriptor: UV5R_MINI_DESCRIPTOR } as RadioSession;
  const hooks = UV5R_MINI_DESCRIPTOR.writeVerify!;
  const captured = hooks.captureAfterUpload(session);
  expect(captured).toBeDefined();
  return hooks.runVerify(session, captured!, {});
}

function sentFrames(radio: FakeMiniRadio) {
  return radio.writes
    .filter((w) => w[0] === 0x57)
    .map((w) => ({
      address: (w[1]! << 8) | w[2]!,
      bytes: uv17ProCrypt(w.subarray(4), layout.defaultEncrsym),
    }));
}

describe('FakeMiniRadio with Open-UV5R-Mini firmware', () => {
  async function rawWrite(radio: FakeMiniRadio, addr: number, len: number): Promise<number> {
    const frame = new Uint8Array(4 + len);
    frame.set([0x57, addr >> 8, addr & 0xff, len]);
    await radio.write(frame);
    return (await radio.readExact(1))[0]!;
  }

  it('NAKs a W outside the map and a 0x80 W at 0x8000 / 0x9000, storing nothing', async () => {
    const radio = openRadio();
    for (const [addr, len] of [
      [0xb000, 0x40],
      [0xd000, 0x40],
      [0xe000, 0x40],
      [0x8040, 0x40],
      [0x8000, 0x80],
      [0x9000, 0x80],
    ] as const) {
      expect(await rawWrite(radio, addr, len)).toBe(OPEN_UV5R_MINI_NAK);
    }
    expect(radio.flash.every((b) => b === 0xff)).toBe(true);
  });

  it('erases only at 0xC000', async () => {
    const radio = openRadio();
    radio.flash.fill(0x11, 0x1000, 0x1100);
    radio.flash.fill(0x22, 0xc100, 0xc200);
    await rawWrite(radio, 0x1000, 0x40);
    expect(radio.flash[0x1040]).toBe(0x11);
    await rawWrite(radio, 0xc000, 0x40);
    expect(radio.flash[0xc100]).toBe(0xff);
  });
});

describe('UV-5R Mini Open-UV5R-Mini target by cable', () => {
  it('writes the clone and the zone table without MMZO, header first, and Check write passes', async () => {
    const radio = openRadio();
    const { proto, pipe } = await cableConnected(radio);
    const intent = zones(5);
    seed(proto, UV5R_MINI_OPEN_PROFILE_ID, intent);
    expect(proto.getWriteProfile()).toBe('open');
    await proto.upload(createMemoryMap(layout.memTotal), {});
    const ws = radio.writes.filter((w) => w[0] === 0x57);
    expect(ws.every((w) => w.length === 68)).toBe(true);
    expect(radio.wAddresses().slice(0, CLONE_PLAN.length)).toEqual(CLONE_PLAN);
    const table = sentFrames(radio).slice(CLONE_PLAN.length);
    const expected = encodeUv5rMiniZoneWrite(intent, { memberOrder: false });
    expect(table[0]!.address).toBe(MMZ1_BASE);
    expect(table).toEqual(expected.frames);
    expect(expected.frames).not.toEqual(encodeUv5rMiniZoneWrite(intent).frames);
    expect(radio.sector()).toEqual(expected.sector);
    const result = await checkWrite(proto, pipe);
    expect(result.staging.mismatches).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.regions.find((r) => r.id === 'mm9pdy-zone-table')?.status).toBe('match');
  });

  it('the MM9PDY target by cable on an Open radio still writes (with MMZO)', async () => {
    const radio = openRadio();
    const { proto } = await cableConnected(radio);
    const intent = zones(3);
    seed(proto, UV5R_MINI_MM9PDY_PROFILE_ID, intent);
    expect(proto.getWriteProfile()).toBe('mm9pdy');
    await proto.upload(createMemoryMap(layout.memTotal), {});
    expect(sentFrames(radio).slice(CLONE_PLAN.length)).toEqual(
      encodeUv5rMiniZoneWrite(intent).frames,
    );
  });

  it('without a profile id the seed keeps the old rule (zones → mm9pdy)', () => {
    const proto = new Uv5rMiniProtocol();
    proto.setZoneIntent(zones(1));
    expect(proto.getWriteProfile()).toBe('mm9pdy');
    proto.setZoneIntent(null);
    expect(proto.getWriteProfile()).toBe('stock');
    proto.seedWrite({ profileId: UV5R_MINI_OPEN_PROFILE_ID, intent: null });
    expect(proto.getWriteProfile()).toBe('open');
  });
});

describe("UV-5R Mini Open-UV5R-Mini target over Open's Bluetooth link", () => {
  it('sends only 68-byte W frames, keeps Wireless Cps as given, and Check write passes', async () => {
    const radio = openRadio();
    const { proto, pipe } = await bleConnected(radio, 'open');
    expect(pipe.link?.kind === 'ble' && pipe.link.spec.id).toBe(UV5R_MINI_NUS_LINK.id);
    seed(proto, UV5R_MINI_OPEN_PROFILE_ID, zones(4));
    const image = createMemoryMap(layout.memTotal);
    await proto.upload(image, {});
    const ws = radio.writes.filter((w) => w[0] === 0x57);
    expect(ws.length).toBeGreaterThan(CLONE_PLAN.length);
    expect(ws.every((w) => w.length === 68)).toBe(true);
    const settings = sentFrames(radio).find((f) => f.address === 0x9000)!;
    expect(settings.bytes[UV5R_MINI_WIRELESS_CPS_BYTE]).toBe(0);
    expect(radio.flash[0x9000 + UV5R_MINI_WIRELESS_CPS_BYTE]).toBe(0);
    const result = await checkWrite(proto, pipe);
    expect(result.staging.mismatches).toEqual([]);
    expect(result.ok).toBe(true);
    await pipe.close();
  });

  it('refuses the MM9PDY target with the Open copy and sends no W', async () => {
    const radio = openRadio();
    const { proto, pipe } = await bleConnected(radio, 'open');
    seed(proto, UV5R_MINI_MM9PDY_PROFILE_ID, zones(2));
    const err = await proto.upload(createMemoryMap(layout.memTotal), {}).catch((e) => e);
    expect(err).toBeInstanceOf(Uv5rMiniLinkMismatchError);
    expect(err.message).toBe(UV5R_MINI_OPEN_LINK_REFUSAL);
    expect(err.retry).toBe('none');
    expect(err.sent).toBe('nothing-sent');
    expect(radio.wAddresses()).toEqual([]);
    await pipe.close();
  });

  it('refuses the Open target over the stock-family link with the stock copy and sends no W', async () => {
    const radio = new FakeMiniRadio();
    const { proto, pipe } = await bleConnected(radio, 'ffe0');
    seed(proto, UV5R_MINI_OPEN_PROFILE_ID, zones(2));
    const err = await proto.upload(createMemoryMap(layout.memTotal), {}).catch((e) => e);
    expect(err).toBeInstanceOf(Uv5rMiniLinkMismatchError);
    expect(err.message).toBe(UV5R_MINI_STOCK_LINK_REFUSAL);
    expect(radio.wAddresses()).toEqual([]);
    await pipe.close();
  });
});

describe('UV-5R Mini Open-UV5R-Mini Backup and Restore', () => {
  function archiveWith(sector: Uint8Array): { manifest: RadioBackupManifestV1; image: MemoryMap } {
    const clone = createMemoryMap(layout.memTotal);
    const regions: RadioBackupManifestV1['regions'] = uv17ProBackupMemSpans(layout).map((s) => ({
      id: s.id,
      label: s.id,
      address: s.packedOffset,
      byteLength: s.size,
      path: `regions/${s.id}.bin`,
      restoreRole: 'restorable' as const,
    }));
    regions.push(uv5rMiniZoneBackupRegion(sector, 'open').region);
    return {
      manifest: {
        format: RADIO_BACKUP_FORMAT,
        version: RADIO_BACKUP_VERSION,
        capturedAt: '2026-12-09T12:00:00.000Z',
        capturedVia: 'web-serial',
        app: { buildEnv: 'test', buildVersion: '0' },
        radioModelId: layout.radioModelId,
        descriptorLabel: layout.protocolLabel,
        coverage: 'full-clone',
        imageByteLength: layout.memTotal,
        regions,
      },
      image: uv5rMiniArchiveImageWithZoneTable(clone, sector),
    };
  }

  it('Backup on the open profile reads the zone region; its label names Open', async () => {
    const radio = openRadio();
    const sector = encodeUv5rMiniZoneWrite(zones(3), { memberOrder: false }).sector;
    radio.flash.set(sector, MMZ1_BASE);
    const { proto } = await cableConnected(radio);
    proto.setBackupRestoreProfile('open');
    const read = await proto.downloadZoneTable();
    expect(read).toEqual(sector);
    expect(radio.rAddresses()).toEqual(range(MMZ1_BASE, MMZ1_END - MMZ1_BASE));
    const { region } = uv5rMiniZoneBackupRegion(read, 'open');
    expect(region.id).toBe(UV5R_MINI_ZONES_REGION_ID);
    expect(region.label).toBe('Zone table, Open-UV5R-Mini (3 zones)');
  });

  it('Restore on the open profile carries the zone region, header first, over the cable and NUS', async () => {
    const sector = encodeUv5rMiniZoneWrite(zones(4), { memberOrder: false }).sector;
    for (const via of ['cable', 'nus'] as const) {
      const radio = openRadio();
      radio.flash.fill(0x00, MMZ1_BASE, MMZ1_END);
      const { proto, pipe } =
        via === 'cable' ? await cableConnected(radio) : await bleConnected(radio, 'open');
      proto.setBackupRestoreProfile('open');
      await proto.restoreFromBackup(archiveWith(sector), {
        regionIds: ['mem-0', 'mem-1', 'mem-2', UV5R_MINI_ZONES_REGION_ID],
      });
      const table = radio.wAddresses().filter((a) => a >= MMZ1_BASE);
      expect(table[0]).toBe(MMZ1_BASE);
      expect(radio.writes.filter((w) => w[0] === 0x57).every((w) => w.length === 68)).toBe(true);
      expect(radio.sector()).toEqual(sector);
      if (via === 'nus') await (pipe as { close(): Promise<void> }).close();
    }
  });
});

describe('UV-5R Mini Open-UV5R-Mini zones by firmware release (1.0.23 has none, 1.0.25 has them)', () => {
  const VIAS = ['cable', 'nus'] as const;

  async function connected(radio: FakeMiniRadio, via: (typeof VIAS)[number]) {
    return via === 'cable' ? cableConnected(radio) : bleConnected(radio, 'open');
  }

  async function closeIfBle(pipe: unknown) {
    const p = pipe as { close?: () => Promise<void> };
    if (p !== undefined && !(p instanceof FakeMiniRadio)) await p.close?.();
  }

  it('the fake follows each release: 1.0.23 NAKs a W at 0xC000 and reads the sector as FF', async () => {
    const old = openRadio('1.0.23');
    old.flash.fill(0x00, MMZ1_BASE, MMZ1_END);
    const frame = new Uint8Array(4 + 0x40);
    frame.set([0x57, 0xc0, 0x00, 0x40]);
    await old.write(frame);
    expect((await old.readExact(1))[0]).toBe(OPEN_UV5R_MINI_NAK);
    expect(old.flash[MMZ1_BASE]).toBe(0x00);
    await old.write(new Uint8Array([0x52, 0xc0, 0x00, 0x40]));
    const reply = await old.readExact(4 + 0x40);
    expect(
      [...uv17ProCrypt(reply.subarray(4), layout.defaultEncrsym)].every((b) => b === 0xff),
    ).toBe(true);
    const current = openRadio('1.0.25');
    await current.write(frame);
    expect((await current.readExact(1))[0]).toBe(0x06);
  });

  for (const via of VIAS) {
    it(`1.0.25 over ${via}: the zone table is the last W frames, header first, and no notice`, async () => {
      const radio = openRadio('1.0.25');
      const { proto, pipe } = await connected(radio, via);
      seed(proto, UV5R_MINI_OPEN_PROFILE_ID, zones(3));
      await proto.upload(createMemoryMap(layout.memTotal), {});
      const ws = radio.wAddresses();
      const firstZone = ws.findIndex((a) => a >= MMZ1_BASE);
      expect(ws[firstZone]).toBe(MMZ1_BASE);
      expect(ws.slice(firstZone).every((a) => a >= MMZ1_BASE && a < MMZ1_END)).toBe(true);
      expect(ws.slice(0, firstZone).every((a) => a < MMZ1_BASE)).toBe(true);
      expect(proto.uploadNotices()).toEqual([]);
      expect(radio.sector()).toEqual(
        encodeUv5rMiniZoneWrite(zones(3), { memberOrder: false }).sector,
      );
      await closeIfBle(pipe);
    });

    it(`1.0.23 over ${via}: a NAK on the header frame ends the table, the write finishes with the notice`, async () => {
      const radio = openRadio('1.0.23');
      const { proto, pipe } = await connected(radio, via);
      seed(proto, UV5R_MINI_OPEN_PROFILE_ID, zones(3));
      const image = createMemoryMap(layout.memTotal);
      image.bytes.fill(0x11, 0, 0x20);
      await proto.upload(image, {});
      const ws = radio.wAddresses();
      expect(ws.filter((a) => a >= MMZ1_BASE)).toEqual([MMZ1_BASE]);
      // After the NAK the last acknowledged clone frame goes again: the radio takes it, so it only refused zones.
      expect(ws.slice(-2)).toEqual([MMZ1_BASE, 0xa180]);
      expect(radio.flash[0]).toBe(0x11);
      expect(proto.uploadNotices()).toEqual([UV5R_MINI_OPEN_NO_ZONES_NOTICE]);
      const result = await checkWrite(proto, pipe);
      expect(result.staging.mismatches).toEqual([]);
      expect(result.ok).toBe(true);
      await closeIfBle(pipe);
    });

    it(`over ${via}: a build with no zones sends no table when the session read a blank header`, async () => {
      for (const version of ['1.0.23', '1.0.25'] as const) {
        const radio = openRadio(version);
        const { proto, pipe } = await connected(radio, via);
        seed(proto, UV5R_MINI_OPEN_PROFILE_ID, zones(0));
        await proto.download({});
        expect(radio.rAddresses()).toContain(MMZ1_BASE);
        expect(proto.zoneTableReadAbsent()).toBe(true);
        await proto.upload(createMemoryMap(layout.memTotal), {});
        expect(radio.wAddresses().filter((a) => a >= MMZ1_BASE)).toEqual([]);
        expect(proto.uploadNotices()).toEqual([]);
        await closeIfBle(pipe);
      }
    });
  }

  it('a build with no zones still clears a table the session read on the radio', async () => {
    const radio = openRadio('1.0.25');
    radio.flash.set(encodeUv5rMiniZoneWrite(zones(2), { memberOrder: false }).sector, MMZ1_BASE);
    const { proto } = await cableConnected(radio);
    seed(proto, UV5R_MINI_OPEN_PROFILE_ID, zones(0));
    await proto.download({});
    expect(proto.zoneTableReadAbsent()).toBe(false);
    await proto.upload(createMemoryMap(layout.memTotal), {});
    expect(radio.wAddresses()).toContain(MMZ1_BASE);
    expect(radio.sector()).toEqual(
      encodeUv5rMiniZoneWrite(zones(0), { memberOrder: false }).sector,
    );
  });

  it('a NAK anywhere else stays an error: a clone frame, a later zone frame, or the MM9PDY target', async () => {
    for (const [nakAt, profile] of [
      [0x1000, UV5R_MINI_OPEN_PROFILE_ID],
      [MMZ1_BASE + 0x40, UV5R_MINI_OPEN_PROFILE_ID],
      [MMZ1_BASE, UV5R_MINI_MM9PDY_PROFILE_ID],
    ] as const) {
      const radio = openRadio('1.0.25');
      radio.nakAt = nakAt;
      const { proto } = await cableConnected(radio);
      seed(proto, profile, zones(3));
      await expect(proto.upload(createMemoryMap(layout.memTotal), {})).rejects.toThrow(
        /Expected ACK/,
      );
    }
  });
});

describe('UV-5R Mini Open: a zone-frame NAK from a failed flash is not an old-firmware refusal', () => {
  const buffered = (openVersion: FakeOpenVersion) =>
    new FakeMiniRadio(undefined, { firmware: 'open', openVersion, bufferedFlash: true });

  function cloneImage() {
    const image = createMemoryMap(layout.memTotal);
    image.bytes.fill(0x11, 0, 0x20);
    image.bytes.fill(0x22, 0x8080, 0x8080 + 0x40); // 0xA000: the last sector the clone dirties
    return image;
  }

  for (const via of ['cable', 'nus'] as const) {
    it(`1.0.25 over ${via}: the flush at the zone header fails → a partial-write error, never the notice`, async () => {
      const radio = buffered('1.0.25');
      radio.failFlushOnWriteAt = MMZ1_BASE;
      const { proto, pipe } =
        via === 'cable' ? await cableConnected(radio) : await bleConnected(radio, 'open');
      seed(proto, UV5R_MINI_OPEN_PROFILE_ID, zones(2));
      const err = await proto.upload(cloneImage(), {}).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err.sent).toBe('may-hold-part');
      expect(err.retry).toBe('rewrite');
      expect(err.message).toMatch(/may hold part of the new codeplug/);
      expect(proto.uploadNotices()).toEqual([]);
      const ws = radio.wAddresses();
      expect(ws.slice(-2)).toEqual([MMZ1_BASE, 0xa180]);
      // Why a read-back cannot tell: the radio answers the failed sector from its buffer, as sent.
      expect((await proto.readBlocks([0xa000])).get(0xa000)![0]).toBe(0x22);
      radio.endSession();
      expect(radio.flash[0xa000]).toBe(0xff); // the sector the radio failed to save
      if (via === 'nus') await (pipe as { close(): Promise<void> }).close();
    });

    it(`1.0.23 over ${via}: a refusal of the zone header → the notice, and the clone is kept`, async () => {
      const radio = buffered('1.0.23');
      const { proto, pipe } =
        via === 'cable' ? await cableConnected(radio) : await bleConnected(radio, 'open');
      seed(proto, UV5R_MINI_OPEN_PROFILE_ID, zones(2));
      await proto.upload(cloneImage(), {});
      expect(proto.uploadNotices()).toEqual([UV5R_MINI_OPEN_NO_ZONES_NOTICE]);
      expect(radio.wAddresses().slice(-2)).toEqual([MMZ1_BASE, 0xa180]);
      radio.endSession();
      expect(radio.flash[0]).toBe(0x11);
      expect(radio.flash[0xa000]).toBe(0x22);
      expect(radio.sector().every((b) => b === 0xff)).toBe(true);
      if (via === 'nus') await (pipe as { close(): Promise<void> }).close();
    });
  }

  it('1.0.25 buffered without a failure writes the zones and keeps the clone', async () => {
    const radio = buffered('1.0.25');
    const { proto } = await cableConnected(radio);
    seed(proto, UV5R_MINI_OPEN_PROFILE_ID, zones(2));
    await proto.upload(cloneImage(), {});
    expect(proto.uploadNotices()).toEqual([]);
    radio.endSession();
    expect(radio.flash[0xa000]).toBe(0x22);
    expect(radio.sector()).toEqual(
      encodeUv5rMiniZoneWrite(zones(2), { memberOrder: false }).sector,
    );
  });
});

describe('UV-5R Mini Open: a zoneless build and the table header', () => {
  async function writeZoneless(radio: FakeMiniRadio) {
    const { proto } = await cableConnected(radio);
    seed(proto, UV5R_MINI_OPEN_PROFILE_ID, zones(0));
    await proto.download({});
    const before = radio.sector();
    await proto.upload(createMemoryMap(layout.memTotal), {});
    return { proto, before };
  }

  it('FF header with data later in the sector: no zone frame, the sector unchanged', async () => {
    const radio = openRadio('1.0.25');
    radio.flash.fill(0x55, MMZ1_BASE + 0x400, MMZ1_BASE + 0x480);
    const { proto, before } = await writeZoneless(radio);
    expect(proto.zoneTableReadAbsent()).toBe(true);
    expect(radio.wAddresses().filter((a) => a >= MMZ1_BASE)).toEqual([]);
    expect(radio.sector()).toEqual(before);
  });

  it('a header that is not MMZ1 (stock leftovers): no zone frame, the sector unchanged', async () => {
    const radio = openRadio('1.0.25');
    radio.flash.fill(0x00, MMZ1_BASE, MMZ1_BASE + 0x40);
    radio.flash.set([0x4d, 0x4d, 0x5a, 0x32, 1], MMZ1_BASE);
    const { proto, before } = await writeZoneless(radio);
    expect(proto.zoneTableReadAbsent()).toBe(true);
    expect(radio.wAddresses().filter((a) => a >= MMZ1_BASE)).toEqual([]);
    expect(radio.sector()).toEqual(before);
  });

  it('a valid MMZ1 header: the empty table is written, clearing the old zones', async () => {
    const radio = openRadio('1.0.25');
    radio.flash.set(encodeUv5rMiniZoneWrite(zones(3), { memberOrder: false }).sector, MMZ1_BASE);
    const { proto } = await writeZoneless(radio);
    expect(proto.zoneTableReadAbsent()).toBe(false);
    expect(radio.wAddresses()).toContain(MMZ1_BASE);
    expect(radio.sector()).toEqual(
      encodeUv5rMiniZoneWrite(zones(0), { memberOrder: false }).sector,
    );
  });
});
