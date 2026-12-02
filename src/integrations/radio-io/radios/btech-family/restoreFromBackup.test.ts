import { describe, expect, it } from 'vitest';
import {
  RADIO_BACKUP_FORMAT,
  RADIO_BACKUP_VERSION,
  type RadioBackupManifestV1,
} from '../../backup/types.ts';
import { RadioProtocolError, RadioWrongIdentError } from '../../kit/errors.ts';
import { memoryMapFromBytes } from '../../kit/memoryMap.ts';
import { expectEventsFollowPlan, stageRecorder } from '../../plannedStagesTestKit.ts';
import { FakeBtechRadio, type FakeBtechOptions } from './__fixtures__/fakeBtechRadio.ts';
import { buildSyntheticBtechImage } from './__fixtures__/syntheticImage.ts';
import { btechBackupParts } from './backupRegions.ts';
import { KT_WP12_LAYOUT } from './layout.ts';
import { createBtechPlanStages } from './plannedStages.ts';
import { createBtechCloneProtocol } from './protocol.ts';
import { intendedBtechRestoreImage } from './restoreFromBackup.ts';

const layout = {
  ...KT_WP12_LAYOUT,
  settleAfterIdentMs: 0,
  restartMinWaitMs: 0,
  restartQuietMs: 0,
  restartWaitMs: 0,
};
const writeFrames = (f: FakeBtechRadio) => f.writes.filter((w) => w.length === 21 && w[1] === 0x58);

function archiveOf(bytes: Uint8Array, modelId = 'QYT KT-WP12') {
  const image = memoryMapFromBytes(bytes);
  const regions = btechBackupParts(layout, image).map((p) => ({
    id: p.id,
    label: p.label,
    address: p.address,
    byteLength: p.bytes.length,
    path: `regions/${p.id}.bin`,
    restoreRole: p.restoreRole,
  }));
  const manifest: RadioBackupManifestV1 = {
    format: RADIO_BACKUP_FORMAT,
    version: RADIO_BACKUP_VERSION,
    capturedAt: '2026-12-02T00:00:00.000Z',
    capturedVia: 'web-serial',
    app: { buildEnv: 'test', buildVersion: 'test' },
    radioModelId: modelId,
    descriptorLabel: 'QYT KT-WP12',
    coverage: 'full-clone',
    imageByteLength: bytes.length,
    regions,
  };
  return { manifest, image };
}

async function setup(opts: FakeBtechOptions = {}) {
  const original = buildSyntheticBtechImage(layout);
  const archive = archiveOf(original.slice());
  const live = original.slice();
  // Three channel bytes and one settings byte changed on the radio since the backup.
  live[0x0020] ^= 0xff;
  live[0x0031] ^= 0xff;
  live[0x0042] ^= 0xff;
  live[0x0900] ^= 0xff;
  const fake = new FakeBtechRadio(live, opts);
  const radio = createBtechCloneProtocol(layout);
  await radio.connect(fake, { handshake: 'none' });
  return { original, archive, fake, radio, live };
}

describe('BTech Restore', () => {
  it('restores the clone region through the fence', async () => {
    const { original, archive, fake, radio } = await setup();
    const factoryBefore = fake.image.slice(0x3100);
    await radio.restoreFromBackup(archive, { regionIds: ['clone'] });
    expect([...fake.image.subarray(0, 0x3100)]).toEqual([...original.subarray(0, 0x3100)]);
    expect([...fake.image.subarray(0x3100)]).toEqual([...factoryBefore]);
    const frames = writeFrames(fake);
    expect(frames).toHaveLength(784);
    expect(frames.every((f) => ((f[2]! << 8) | f[3]!) < 0x3100)).toBe(true);
  });

  it('refuses the factory region', async () => {
    const { archive, fake, radio } = await setup();
    const err = await radio.restoreFromBackup(archive, { regionIds: ['factory'] }).catch((e) => e);
    expect(err).toBeInstanceOf(RadioProtocolError);
    expect(err.sent).toBe('nothing-sent');
    expect(err.retry).toBe('none');
    expect(fake.writes).toHaveLength(0);
  });

  it('refuses an archive from another model', async () => {
    const { original, fake, radio } = await setup();
    const err = await radio
      .restoreFromBackup(archiveOf(original.slice(), 'UV-5R Mini'), { regionIds: ['clone'] })
      .catch((e) => e);
    expect(err).toBeInstanceOf(RadioProtocolError);
    expect(err.sent).toBe('nothing-sent');
    expect(fake.writes).toHaveLength(0);
  });

  it('refuses an archive without WP3094 at 0x3F70', async () => {
    const { original, fake, radio } = await setup();
    const bad = original.slice();
    bad.fill(0x00, 0x3f70, 0x3f76);
    const err = await radio
      .restoreFromBackup(archiveOf(bad), { regionIds: ['clone'] })
      .catch((e) => e);
    expect(err.message).toContain('not from a QYT KT-WP12');
    expect(err.sent).toBe('nothing-sent');
    expect(fake.writes).toHaveLength(0);
  });

  it('refuses when no region is selected', () => {
    const archive = archiveOf(buildSyntheticBtechImage(layout));
    expect(() => intendedBtechRestoreImage(layout, archive, [])).toThrow(RadioProtocolError);
  });

  it('refuses a radio whose ident lacks WP3094 (no write frame sent)', async () => {
    const { archive, fake, radio } = await setup({ fingerprint: 'XX0000' });
    const err = await radio.restoreFromBackup(archive, { regionIds: ['clone'] }).catch((e) => e);
    expect(err).toBeInstanceOf(RadioWrongIdentError);
    expect(writeFrames(fake)).toHaveLength(0);
  });

  it('restore stages follow the plan', async () => {
    const { archive, radio } = await setup();
    const rec = stageRecorder();
    await radio.restoreFromBackup(archive, { regionIds: ['clone'], onProgress: rec.onProgress });
    expectEventsFollowPlan(createBtechPlanStages(layout)('restore', {}), rec.events);
    expect(rec.stages).toEqual(['Restore']);
    expect(rec.events.some((e) => e.msg.startsWith('Restoring 0x'))).toBe(true);
  });

  it('read then restore in one connection waits out the restart', async () => {
    const boot = { ...layout, restartMinWaitMs: 200, restartQuietMs: 40, restartWaitMs: 900 };
    const original = buildSyntheticBtechImage(boot);
    const archive = archiveOf(original.slice());
    const fake = new FakeBtechRadio(original.slice(), {
      bootAfterEnd: { bootMs: 150, bannerAtMs: 40 },
    });
    const radio = createBtechCloneProtocol(boot);
    await radio.connect(fake, { handshake: 'none' });
    await radio.download({});
    const rec = stageRecorder();
    await radio.restoreFromBackup(archive, { regionIds: ['clone'], onProgress: rec.onProgress });
    expect(fake.writesDuringBoot).toHaveLength(0);
    expect(writeFrames(fake)).toHaveLength(784);
    // The wait is its own event: no stage, so it never moves the Restore row.
    expect(rec.events.some((e) => e.waiting === true && e.stage === undefined)).toBe(true);
  });
});
