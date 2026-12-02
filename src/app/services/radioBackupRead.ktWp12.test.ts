import { describe, expect, it } from 'vitest';
import { createRadioSession } from '@integrations/radio-io/kit/session.ts';
import { FakeBtechRadio } from '@integrations/radio-io/radios/btech-family/__fixtures__/fakeBtechRadio.ts';
import { buildSyntheticBtechImage } from '@integrations/radio-io/radios/btech-family/__fixtures__/syntheticImage.ts';
import { KT_WP12_LAYOUT } from '@integrations/radio-io/radios/btech-family/layout.ts';
import { createBtechCloneProtocol } from '@integrations/radio-io/radios/btech-family/protocol.ts';
import { KT_WP12_DESCRIPTOR } from '@integrations/radio-io/radios/kt-wp12/descriptor.ts';
import { backupLiveRadioSession } from './radioBackupRead.ts';

const layout = {
  ...KT_WP12_LAYOUT,
  settleAfterIdentMs: 0,
  restartMinWaitMs: 0,
  restartQuietMs: 0,
  restartWaitMs: 0,
};

describe('backupLiveRadioSession: KT-WP12', () => {
  it('packs the clone as restorable and the factory span as inspect-only', async () => {
    const pipe = new FakeBtechRadio(buildSyntheticBtechImage(layout));
    const radio = createBtechCloneProtocol(layout);
    await radio.connect(pipe);
    const session = createRadioSession({ descriptor: KT_WP12_DESCRIPTOR, pipe, radio });
    const backup = await backupLiveRadioSession(session, { download: false });
    expect(backup.manifest.radioModelId).toBe('QYT KT-WP12');
    expect(backup.manifest.regions.map((r) => [r.id, r.restoreRole])).toEqual([
      ['clone', 'restorable'],
      ['factory', 'inspect-only'],
    ]);
  });
});
