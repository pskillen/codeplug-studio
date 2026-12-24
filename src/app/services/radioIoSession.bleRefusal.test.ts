/**
 * D33: Studio never writes UV-5R Mini MM9PDY firmware over Bluetooth. Write, Restore and Check write are refused
 * before the link opens; a radio that only shows itself as MM9PDY after the read handshake is refused before any `W`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import * as radioIo from '@integrations/radio-io/index.ts';
import { UV5R_MINI_FFE0_LINK } from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import { createFakeMiniGatt } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/fakeMiniGatt.ts';
import { FakeMiniRadio } from '@integrations/radio-io/radios/uv5r-mini/__fixtures__/fakeMiniRadio.ts';
import {
  MMZ1_MAGIC,
  MMZ1_VERSION,
} from '@integrations/radio-io/radios/uv5r-mini/modData/layout.ts';
import { FAKE_DEVICE } from '@integrations/radio-io/transport/ble/__fixtures__/fakeGattBackend.ts';
import { openBlePipe } from '@integrations/radio-io/transport/ble/blePipe.ts';
import { restoreRadioBackup } from './radioBackupRestore.ts';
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

const egressFor = (profileId: string) => newRadioBuildForProfile('p1', profileId).egress;

let radio: FakeMiniRadio;

/** The radio shows an MM9PDY zone table header (the only MM9PDY sign it gives over Bluetooth). */
function giveZoneTable() {
  radio.flash.set([...[...MMZ1_MAGIC].map((c) => c.charCodeAt(0)), MMZ1_VERSION], 0xc000);
}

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

describe('stock target, radio found to be MM9PDY after the read handshake', () => {
  it.each(['write', 'restore'] as const)('%s is refused with no W frame', async (purpose) => {
    giveZoneTable();
    await expect(
      openRadioSessionForEgress(egressFor(STOCK), { grantedPort: GRANT, purpose }),
    ).rejects.toThrow(REFUSED);
    expect(radio.wAddresses()).toEqual([]);
    expect(radio.rAddresses()).toContain(0xc000);
  });

  it.each(['write', 'restore'] as const)('%s opens on a stock radio', async (purpose) => {
    const { session } = await openRadioSessionForEgress(egressFor(STOCK), {
      grantedPort: GRANT,
      purpose,
    });
    expect(radio.wAddresses()).toEqual([]);
    await session.pipe.close();
  });
});
