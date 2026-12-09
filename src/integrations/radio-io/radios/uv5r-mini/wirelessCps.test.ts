/**
 * Wireless Cps (settings byte 0x22, radio 0x9022) on a UV-5R Mini Write or Restore: over the stock Bluetooth link it
 * always goes out as 1; over the cable it goes out as read or backed up.
 */

import { describe, expect, it } from 'vitest';
import {
  RADIO_BACKUP_FORMAT,
  RADIO_BACKUP_VERSION,
  type RadioBackupManifestV1,
} from '../../backup/types.ts';
import { createMemoryMap } from '../../kit/memoryMap.ts';
import { FAKE_DEVICE } from '../../transport/ble/__fixtures__/fakeGattBackend.ts';
import { openBlePipe } from '../../transport/ble/blePipe.ts';
import type { BytePipe, MemoryMap, RadioSession } from '../../types.ts';
import { uv17ProBackupMemSpans } from '../uv17pro-family/backupRestoreRoles.ts';
import { UV5R_MINI_LAYOUT as layout } from '../uv17pro-family/layout.ts';
import { Uv17ProProtocol } from '../uv17pro-family/protocol.ts';
import { createFakeMiniGatt } from './__fixtures__/fakeMiniGatt.ts';
import { FakeMiniRadio } from './__fixtures__/fakeMiniRadio.ts';
import { UV5R_MINI_FFE0_LINK } from './bleLinks.ts';
import { UV5R_MINI_DESCRIPTOR } from './descriptor.ts';
import { Uv5rMiniProtocol } from './protocol.ts';
import {
  uv5rMiniKeepsWirelessCpsOn,
  UV5R_MINI_WIRELESS_CPS_PACKED_OFFSET as CPS_PACKED,
} from './wirelessCps.ts';
import { Uv5rMiniWriteRefusedError } from './writeInterlock.ts';

const CPS_RADIO = 0x9022;

function imageWithCps(value: number): MemoryMap {
  const image = createMemoryMap(layout.memTotal);
  for (let i = 0; i < image.size; i++) image.bytes[i] = (i * 29 + (i >> 7)) & 0xff;
  image.bytes[CPS_PACKED] = value;
  return image;
}

function archiveWithCps(value: number): { manifest: RadioBackupManifestV1; image: MemoryMap } {
  const regions = uv17ProBackupMemSpans(layout).map((s) => ({
    id: s.id,
    label: s.id,
    address: s.packedOffset,
    byteLength: s.size,
    path: `regions/${s.id}.bin`,
    restoreRole: 'restorable' as const,
  }));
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
    image: imageWithCps(value),
  };
}

async function overBluetooth(
  radio: FakeMiniRadio,
  proto: Uv17ProProtocol = new Uv5rMiniProtocol(),
) {
  const pipe = await openBlePipe(createFakeMiniGatt(radio), FAKE_DEVICE, [UV5R_MINI_FFE0_LINK], {
    interChunkDelayMs: 0,
  });
  await proto.connect(pipe, { settleScale: 0 });
  radio.writes.length = 0;
  return { pipe, proto };
}

async function overCable(radio: FakeMiniRadio) {
  const proto = new Uv5rMiniProtocol();
  await proto.connect(radio, { settleScale: 0 });
  radio.writes.length = 0;
  return { pipe: radio as BytePipe, proto };
}

describe('uv5rMiniKeepsWirelessCpsOn', () => {
  it('is true on the stock Bluetooth link only', () => {
    expect(uv5rMiniKeepsWirelessCpsOn({ kind: 'ble', spec: UV5R_MINI_FFE0_LINK })).toBe(true);
    expect(
      uv5rMiniKeepsWirelessCpsOn({ kind: 'ble', spec: { ...UV5R_MINI_FFE0_LINK, id: 'other' } }),
    ).toBe(false);
    expect(uv5rMiniKeepsWirelessCpsOn({ kind: 'serial' })).toBe(false);
    expect(uv5rMiniKeepsWirelessCpsOn(undefined)).toBe(false);
  });
});

describe('UV-5R Mini Wireless Cps on a Write', () => {
  it('over Bluetooth an image with Wireless Cps off writes it on; staging and Check write agree', async () => {
    const radio = new FakeMiniRadio();
    const { pipe, proto } = await overBluetooth(radio);
    const image = imageWithCps(0);
    await proto.upload(image, {});
    expect(radio.flash[CPS_RADIO]).toBe(1);
    expect(image.bytes[CPS_PACKED]).toBe(0);
    const session = { radio: proto, pipe, descriptor: UV5R_MINI_DESCRIPTOR } as RadioSession;
    const hooks = UV5R_MINI_DESCRIPTOR.writeVerify!;
    const captured = hooks.captureAfterUpload(session)!;
    const settings = captured.staging.chunks.find((c) => c.address === 0x9000)!;
    expect(settings.data[0x22]).toBe(1);
    const result = await hooks.runVerify(session, captured, {});
    expect(result.ok).toBe(true);
    await pipe.close();
  });

  it('by cable the byte goes out as given (0)', async () => {
    const radio = new FakeMiniRadio();
    const { proto } = await overCable(radio);
    await proto.upload(imageWithCps(0), {});
    expect(radio.flash[CPS_RADIO]).toBe(0);
  });

  it('W1 still refuses a bare family protocol (no Mini hook) over Bluetooth, with no W sent', async () => {
    const radio = new FakeMiniRadio();
    const { pipe, proto } = await overBluetooth(radio, new Uv17ProProtocol(layout));
    const err = await proto.upload(imageWithCps(0), {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Uv5rMiniWriteRefusedError);
    expect((err as Error).message).toMatch(/W1:/);
    expect(radio.wAddresses()).toEqual([]);
    await pipe.close();
  });
});

describe('UV-5R Mini Wireless Cps on a Restore', () => {
  it('over Bluetooth a backup with Wireless Cps off restores it on; the archive is untouched', async () => {
    const radio = new FakeMiniRadio();
    const { pipe, proto } = await overBluetooth(radio);
    const archive = archiveWithCps(0);
    await proto.restoreFromBackup(archive, { regionIds: ['mem-0', 'mem-1', 'mem-2'] });
    await pipe.close();
    expect(radio.flash[CPS_RADIO]).toBe(1);
    expect(archive.image.bytes[CPS_PACKED]).toBe(0);
  });

  it('by cable the byte restores as backed up (0)', async () => {
    const radio = new FakeMiniRadio();
    const { proto } = await overCable(radio);
    await proto.restoreFromBackup(archiveWithCps(0), { regionIds: ['mem-1'] });
    expect(radio.flash[CPS_RADIO]).toBe(0);
  });

  it('a Restore that skips the settings region writes no 0x9000 frame and leaves the byte', async () => {
    const radio = new FakeMiniRadio();
    radio.flash[CPS_RADIO] = 0;
    const { pipe, proto } = await overBluetooth(radio);
    await proto.restoreFromBackup(archiveWithCps(0), { regionIds: ['mem-0', 'mem-2'] });
    await pipe.close();
    expect(radio.wAddresses()).not.toContain(0x9000);
    expect(radio.flash[CPS_RADIO]).toBe(0);
  });
});
