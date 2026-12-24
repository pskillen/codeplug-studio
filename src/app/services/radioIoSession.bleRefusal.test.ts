/**
 * D33: Studio never writes UV-5R Mini MM9PDY firmware over Bluetooth. Write, Restore and Check write are refused
 * before the link opens; a radio that only shows itself as MM9PDY after the read handshake is refused before any `W`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import { UV5RMINI_RADIO_REPORT_ADDRESS } from '@core/radios/baofeng/uv-5r-mini/radioReport.ts';
import { radioReportFrame } from '@core/radios/baofeng/uv-5r-mini/__fixtures__/radioReportFrame.ts';
import * as radioIo from '@integrations/radio-io/index.ts';
import { RadioInterlockError } from '@integrations/radio-io/kit/errors.ts';
import {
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
import { FAKE_DEVICE } from '@integrations/radio-io/transport/ble/__fixtures__/fakeGattBackend.ts';
import { openBlePipe } from '@integrations/radio-io/transport/ble/blePipe.ts';
import { backupLiveRadioSession, restoreRadioBackup } from './radioBackupRestore.ts';
import {
  openRadioSessionAfterRestart,
  openRadioSessionForEgress,
  uploadPreparedRadioWrite,
  type GrantedRadioLink,
} from './radioIoSession.ts';

const STOCK = 'radio-io-uv5r-mini';
const MM9PDY = 'radio-io-uv5r-mini-mm9pdy';
const GRANT: GrantedRadioLink = {
  transport: 'ble',
  device: FAKE_DEVICE,
  specs: [UV5R_MINI_FFE0_LINK],
};
const REFUSED = /MM9PDY firmware over Bluetooth\. Use the programming cable/;
const HOLDS_TABLE = /holds an MM9PDY zone table/;

const egressFor = (profileId: string) => newRadioBuildForProfile('p1', profileId).egress;

let radio: FakeMiniRadio;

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

function fakeBleSession(profileSpec = UV5R_MINI_FFE0_LINK) {
  const upload = vi.fn();
  const restoreFromBackup = vi.fn();
  const session = {
    descriptor: { bleLinks: [profileSpec], modelIds: ['UV-5R Mini'], label: 'Mini' },
    pipe: { link: { kind: 'ble', spec: profileSpec } },
    radio: { upload, restoreFromBackup },
  } as never;
  return { session, upload, restoreFromBackup };
}

beforeEach(() => {
  radio = new FakeMiniRadio();
  vi.spyOn(radioIo, 'openBleLink').mockImplementation((device) =>
    openBlePipe(createFakeMiniGatt(radio), device, [UV5R_MINI_FFE0_LINK], {
      interChunkDelayMs: 0,
    }),
  );
  vi.spyOn(radioIo, 'requestWebBluetoothDevice').mockResolvedValue(FAKE_DEVICE);
});
afterEach(() => vi.restoreAllMocks());

describe('MM9PDY target over Bluetooth: refused before the link opens', () => {
  it.each(['write', 'restore'] as const)('%s: no chooser, no link, no byte', async (purpose) => {
    await expect(
      openRadioSessionForEgress(egressFor(MM9PDY), { link: 'ble', purpose }),
    ).rejects.toThrow(REFUSED);
    expect(radioIo.requestWebBluetoothDevice).not.toHaveBeenCalled();
    expect(radioIo.openBleLink).not.toHaveBeenCalled();
    expect(radio.writes).toHaveLength(0);
  });

  it('Check write (reopen on the held grant): no link, no byte', async () => {
    await expect(
      openRadioSessionAfterRestart(egressFor(MM9PDY), GRANT, { purpose: 'read' }),
    ).rejects.toThrow(REFUSED);
    expect(radioIo.openBleLink).not.toHaveBeenCalled();
    expect(radio.writes).toHaveLength(0);
  });

  it('Write on a session already open: nothing is sent', async () => {
    const { session, upload } = fakeBleSession();
    await expect(uploadPreparedRadioWrite(session, egressFor(MM9PDY), undefined)).rejects.toThrow(
      REFUSED,
    );
    expect(upload).not.toHaveBeenCalled();
  });

  it('Restore on a session already open: nothing is sent', async () => {
    const { session, restoreFromBackup } = fakeBleSession();
    await expect(
      restoreRadioBackup(session, {} as never, { profileId: MM9PDY, buildEnv: 'staging' }),
    ).rejects.toThrow(REFUSED);
    expect(restoreFromBackup).not.toHaveBeenCalled();
  });

  it('reading is still allowed', async () => {
    const { session } = await openRadioSessionForEgress(egressFor(MM9PDY), {
      grantedPort: GRANT,
      purpose: 'read',
    });
    expect(radioIo.openBleLink).toHaveBeenCalledTimes(1);
    await session.pipe.close();
  });
});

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

  it('the MM9PDY target stays refused with the confirmation, before the link opens', async () => {
    giveZoneTable();
    await expect(open(MM9PDY, 'write', true)).rejects.toThrow(REFUSED);
    await expect(
      openRadioSessionAfterRestart(egressFor(MM9PDY), GRANT, {
        purpose: 'write',
        confirmedStockFirmware: true,
      }),
    ).rejects.toThrow(REFUSED);
    expect(radioIo.openBleLink).not.toHaveBeenCalled();
  });
});

describe('unrecognised firmware report: its own message, nothing to confirm', () => {
  it.each([false, true])('confirmed %s', async (confirmed) => {
    radio.flash.set(radioReportFrame({ format: 9 }), UV5RMINI_RADIO_REPORT_ADDRESS);
    const err = await open(STOCK, 'write', confirmed).catch((e: unknown) => e);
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
