/**
 * The firmware check of a Bluetooth Write or Restore to the UV-5R Mini, on both targets, against a simulated radio.
 * Every refusal is in the read handshake's session, before any `W`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import { UV5RMINI_RADIO_REPORT_ADDRESS } from '@core/radios/baofeng/uv-5r-mini/radioReport.ts';
import { radioReportFrame } from '@core/radios/baofeng/uv-5r-mini/__fixtures__/radioReportFrame.ts';
import * as radioIo from '@integrations/radio-io/index.ts';
import { RadioClosedError, RadioInterlockError } from '@integrations/radio-io/kit/errors.ts';
import {
  UV5R_MINI_BLE_MM9PDY_REPORTED_MESSAGE,
  UV5R_MINI_BLE_UNKNOWN_REPORT_MESSAGE,
  UV5R_MINI_BLE_ZONE_TABLE_KEY,
  UV5R_MINI_BLE_ZONE_TABLE_MESSAGE,
} from '@integrations/radio-io/radios/uv5r-mini/bluetoothWrite.ts';
import { UV5R_MINI_FFE0_LINK } from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import { createFakeMiniGatt } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/fakeMiniGatt.ts';
import { FakeMiniRadio } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/fakeMiniRadio.ts';
import {
  MMZ1_MAGIC,
  MMZ1_VERSION,
} from '@integrations/radio-io/radios/uv5r-mini/modData/layout.ts';
import { decodeUv5rMiniZoneTable } from '@integrations/radio-io/radios/uv5r-mini/modData/index.ts';
import type { Uv5rMiniProtocol } from '@integrations/radio-io/radios/uv5r-mini/protocol.ts';
import type { FakeGattBackend } from '@integrations/radio-io/transport/ble/__fixtures__/fakeGattBackend.ts';
import { classifyWriteError } from './egress/writeErrorOutcome.ts';
import { FAKE_DEVICE } from '@integrations/radio-io/transport/ble/__fixtures__/fakeGattBackend.ts';
import { openBlePipe } from '@integrations/radio-io/transport/ble/blePipe.ts';
import { backupLiveRadioSession, restoreRadioBackup } from './radioBackupRestore.ts';
import { openRadioSessionForEgress, type GrantedRadioLink } from './radioIoSession.ts';

const STOCK = 'radio-io-uv5r-mini';
const MM9PDY = 'radio-io-uv5r-mini-mm9pdy';
const GRANT: GrantedRadioLink = {
  transport: 'ble',
  device: FAKE_DEVICE,
  specs: [UV5R_MINI_FFE0_LINK],
};
const HOLDS_TABLE = /holds an MM9PDY zone table/;

const egressFor = (profileId: string) => newRadioBuildForProfile('p1', profileId).egress;

let radio: FakeMiniRadio;
let gatt: FakeGattBackend;

/** The radio shows an MM9PDY zone table header (the only MM9PDY sign it gives over Bluetooth). */
function giveZoneTable(version: number = MMZ1_VERSION) {
  radio.flash.set([...[...MMZ1_MAGIC].map((c) => c.charCodeAt(0)), version], 0xc000);
}

const open = (profileId: string, purpose: 'read' | 'write' | 'restore', confirmed?: boolean) =>
  openRadioSessionForEgress(egressFor(profileId), {
    grantedPort: GRANT,
    purpose,
    ...(confirmed ? { confirmedStockFirmware: true } : {}),
  });

beforeEach(() => {
  radio = new FakeMiniRadio();
  vi.spyOn(radioIo, 'openBleLink').mockImplementation((device) => {
    gatt = createFakeMiniGatt(radio);
    return openBlePipe(gatt, device, [UV5R_MINI_FFE0_LINK], { interChunkDelayMs: 0 });
  });
  vi.spyOn(radioIo, 'requestWebBluetoothDevice').mockResolvedValue(FAKE_DEVICE);
});
afterEach(() => vi.restoreAllMocks());

describe('stock target, the radio holds an MM9PDY zone table', () => {
  it.each(['write', 'restore'] as const)('%s is refused with no W frame', async (purpose) => {
    giveZoneTable();
    const err = await open(STOCK, purpose).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioInterlockError);
    expect(err).toMatchObject({
      interlockKey: UV5R_MINI_BLE_ZONE_TABLE_KEY,
      message: UV5R_MINI_BLE_ZONE_TABLE_MESSAGE,
      sent: 'nothing-sent',
      retry: 'none',
    });
    expect(radio.wAddresses()).toEqual([]);
    expect(radio.rAddresses()).toContain(0xc000);
  });

  it.each([0, 2, 0xff])('a table of version %i is refused too', async (version) => {
    giveZoneTable(version);
    await expect(open(STOCK, 'write')).rejects.toThrow(HOLDS_TABLE);
    expect(radio.wAddresses()).toEqual([]);
  });

  it.each(['write', 'restore'] as const)('%s opens on a stock radio', async (purpose) => {
    const { session } = await open(STOCK, purpose);
    expect(radio.wAddresses()).toEqual([]);
    await session.pipe.close();
  });

  it('a radio that reports MM9PDY: choose the MM9PDY target, nothing to confirm', async () => {
    radio.flash.set(radioReportFrame(), UV5RMINI_RADIO_REPORT_ADDRESS);
    const err = await open(STOCK, 'write', true).catch((e: unknown) => e);
    expect(err).toMatchObject({ message: UV5R_MINI_BLE_MM9PDY_REPORTED_MESSAGE });
    expect(err).not.toBeInstanceOf(RadioInterlockError);
    expect(radio.wAddresses()).toEqual([]);
  });
});

describe('unrecognised firmware report: its own message, nothing to confirm', () => {
  it.each([
    [STOCK, false],
    [STOCK, true],
    [MM9PDY, false],
  ])('%s, confirmed %s', async (profileId, confirmed) => {
    radio.flash.set(radioReportFrame({ format: 9 }), UV5RMINI_RADIO_REPORT_ADDRESS);
    const err = await open(profileId, 'write', confirmed).catch((e: unknown) => e);
    expect(err).toMatchObject({ message: UV5R_MINI_BLE_UNKNOWN_REPORT_MESSAGE });
    expect(err).not.toBeInstanceOf(RadioInterlockError);
    expect(radio.wAddresses()).toEqual([]);
  });
});

describe('confirmed stock firmware: an ordinary stock write', () => {
  /** Everything from the zone sector up (table, logs, calibration) that a stock write must leave alone. */
  const KEPT: readonly [number, number][] = [
    [0xb000, 0xc000],
    [0xc000, 0xd000],
    [0xe000, 0xf000],
    [0xf000, 0x10000],
  ];
  const kept = () => KEPT.map(([from, to]) => radio.flash.slice(from, to));

  function seed(withTable: boolean) {
    for (const [from, to] of KEPT) radio.flash.fill(0x5a, from, to);
    radio.flash.fill(0xff, 0xc000, 0xd000);
    if (withTable) {
      radio.flash.fill(0x11, 0xc000, 0xd000);
      giveZoneTable();
    }
  }

  it.each([true, false])('Write, table on the radio: %s', async (withTable) => {
    seed(withTable);
    const before = kept();
    const { session } = await open(STOCK, 'write', true);
    const image = await session.radio.download({});
    await session.radio.upload(image, {});
    expect(radio.wAddresses().length).toBeGreaterThan(0);
    expect(radio.wAddresses().filter((a) => a >= 0xb000)).toEqual([]);
    expect(kept()).toEqual(before);
    await session.pipe.close();
  });

  it.each([true, false])('Restore, table on the radio: %s', async (withTable) => {
    seed(withTable);
    const before = kept();
    const read = await open(STOCK, 'read');
    const archive = await backupLiveRadioSession(read.session, {
      profileId: STOCK,
      download: false,
    });
    await read.session.pipe.close();
    const { session } = await open(STOCK, 'restore', true);
    await restoreRadioBackup(session, archive, { profileId: STOCK, buildEnv: 'staging' });
    expect(radio.wAddresses().length).toBeGreaterThan(0);
    expect(radio.wAddresses().filter((a) => a >= 0xb000)).toEqual([]);
    expect(kept()).toEqual(before);
    await session.pipe.close();
  });
});

describe('MM9PDY target over Bluetooth', () => {
  /** Channels, VFO, settings (the clone) and the zone table: everything an MM9PDY Write may address. */
  const WRITABLE: readonly [number, number][] = [
    [0x0000, 0x8040],
    [0x9000, 0x9040],
    [0xa000, 0xa1c0],
    [0xc000, 0xd000],
  ];
  /** The clone's 0x80 plan, before the first zone table frame. */
  const CLONE_FRAMES = 262;
  const ZONES = {
    writeScanSets: true,
    zones: Array.from({ length: 24 }, (_, i) => ({ name: `Zone ${i + 1}`, slotIndexes: [i] })),
  };
  const UNTOUCHED: readonly [number, number][] = [
    [0xb000, 0xc000],
    [0xd000, 0x10000],
  ];

  async function openMm9pdy() {
    const { session } = await open(MM9PDY, 'write');
    const image = await session.radio.download({});
    (session.radio as Uv5rMiniProtocol).setZoneIntent(ZONES);
    radio.writes.length = 0;
    return { session, image };
  }

  it.each(['write', 'restore'] as const)(
    '%s opens, with or without a table on the radio',
    async (purpose) => {
      giveZoneTable();
      const { session } = await open(MM9PDY, purpose);
      expect(radio.wAddresses()).toEqual([]);
      await session.pipe.close();
    },
  );

  it('writes channels, settings and the zone table only, in 132-byte frames', async () => {
    for (const [from, to] of UNTOUCHED) radio.flash.fill(0x5a, from, to);
    const { session, image } = await openMm9pdy();
    await session.radio.upload(image, {});
    const ws = radio.writes.filter((w) => w[0] === 0x57);
    expect(ws.every((w) => w.length === 132)).toBe(true);
    const addrs = radio.wAddresses();
    // By start address: the VFO, settings and last names frames run past their span with an `FF` tail.
    expect(addrs.filter((a) => !WRITABLE.some(([from, to]) => a >= from && a < to))).toEqual([]);
    expect(addrs.slice(0, CLONE_FRAMES).every((a) => a < 0xc000)).toBe(true);
    expect(addrs[CLONE_FRAMES]).toBe(0xc000);
    for (const [from, to] of UNTOUCHED) {
      expect(radio.flash.slice(from, to).every((b) => b === 0x5a)).toBe(true);
    }
    await session.pipe.close();
  });

  it('one frame in flight: with no ACK in the zone table, nothing more is sent', async () => {
    const { session, image } = await openMm9pdy();
    radio.ackLimit = CLONE_FRAMES + 2;
    await expect(session.radio.upload(image, {})).rejects.toThrow(/timed out/);
    expect(radio.wAddresses()).toHaveLength(CLONE_FRAMES + 3);
    await session.pipe.close();
  }, 20_000);

  it('link dropped during the zone table: the screen says so, and no table is left', async () => {
    const { session, image } = await openMm9pdy();
    const write = radio.write.bind(radio);
    vi.spyOn(radio, 'write').mockImplementation(async (data) => {
      await write(data);
      // The third zone table frame reaches the radio; its ACK never comes back.
      if (data[0] === 0x57 && radio.wAddresses().length === CLONE_FRAMES + 3) gatt.cut();
    });
    const err = await session.radio.upload(image, {}).catch((e: unknown) => e);
    const outcome = classifyWriteError(err, {
      phase: 'write',
      transmitStarted: true,
      userCancelled: false,
      radioLabel: 'UV-5R Mini',
      profileId: MM9PDY,
      link: 'ble',
    });
    expect(outcome).toMatchObject({ sent: 'may-hold-part', retry: 'rewrite' });
    expect(outcome.message).toBe(
      'The Bluetooth link dropped during the write. The radio holds part of the new codeplug and restarts in a few seconds. Move closer and press Write again: a new Write rewrites every block. Or restore your backup.',
    );
    expect('reject' in decodeUv5rMiniZoneTable(radio.sector())).toBe(true);
  });
});

describe('the restore service holds MM9PDY behind its own prod flag', () => {
  /** The link once stock is opened on prod: both of its own flags cleared. */
  const opened = { ...UV5R_MINI_FFE0_LINK, prodDisabled: false, prodWriteDisabled: false };

  it.each([
    [MM9PDY, true],
    [STOCK, false],
  ])('%s refused on prod: %s', async (profileId, refused) => {
    vi.spyOn(radioIo, 'openBleLink').mockImplementation((device) =>
      openBlePipe(createFakeMiniGatt(radio), device, [opened], { interChunkDelayMs: 0 }),
    );
    const { session } = await open(profileId, 'restore');
    const err = (await restoreRadioBackup(
      session,
      { manifest: { radioModelId: 'none', regions: [] } as never, image: {} as never },
      { profileId, buildEnv: 'prod' },
    ).catch((e: unknown) => e)) as { code?: string };
    expect(err.code === 'prod-disabled').toBe(refused);
    expect(radio.wAddresses()).toEqual([]);
    await session.pipe.close();
  });
});

describe('a connection that was never made', () => {
  it.each([
    new RadioClosedError('Could not connect over Bluetooth: Connection timeout.'),
    Object.assign(new Error('Connection attempt failed.'), { name: 'NetworkError' }),
  ])("says Studio couldn't open a link, not that the link dropped (%s)", async (failure) => {
    vi.spyOn(radioIo, 'openBleLink').mockRejectedValue(failure);
    const err = await open(STOCK, 'write').catch((e: unknown) => e);
    const outcome = classifyWriteError(err, {
      phase: 'connect',
      transmitStarted: false,
      userCancelled: false,
      radioLabel: 'UV-5R Mini',
      profileId: STOCK,
      link: 'ble',
    });
    expect(outcome.message).toBe(
      "Studio couldn't open a Bluetooth link to the radio. Check that Wireless Cps is on in the radio's menu, keep the radio close, and try again. Nothing was written.",
    );
  });
});
