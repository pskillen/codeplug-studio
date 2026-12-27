import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRadioSession } from '@integrations/radio-io/kit/session.ts';
import {
  FakeMm9pdyRadio,
  settle,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/__fixtures__/fakeMm9pdyRadio.ts';
import {
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/__fixtures__/syntheticImage.ts';
import { KT_WP12_MM9PDY_DESCRIPTOR } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/descriptor.ts';
import { KtWp12Mm9pdyProtocol } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/protocol.ts';
import { backupLiveRadioSession } from './radioBackupRead.ts';
import { descriptorSupportsBackup, descriptorSupportsRestore } from './radioBackupRestore.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('backupLiveRadioSession: KT-WP12 MM9PDY', () => {
  it.each([
    ['ours', () => buildMm9pdyImage()],
    ['another firmware’s', buildForeignImage],
    ['blank', buildBlankImage],
    ['half loaded', () => buildMm9pdyImage({ header: { complete: false } })],
  ])('packs all 16 KB of a memory that is %s', async (_, make) => {
    const pipe = new FakeMm9pdyRadio(make());
    const radio = new KtWp12Mm9pdyProtocol();
    await settle(radio.connect(pipe));
    const session = createRadioSession({ descriptor: KT_WP12_MM9PDY_DESCRIPTOR, pipe, radio });
    const { manifest } = await settle(backupLiveRadioSession(session, { download: false }));
    expect(manifest.radioModelId).toBe('QYT KT-WP12 MM9PDY');
    expect(manifest.regions.reduce((sum, r) => sum + r.byteLength, 0)).toBe(0x4000);
    expect(manifest.regions.at(-1)).toMatchObject({
      address: 0x3100,
      restoreRole: 'inspect-only',
    });
  });

  it('offers Backup and not Restore', () => {
    expect(descriptorSupportsBackup(KT_WP12_MM9PDY_DESCRIPTOR)).toBe(true);
    expect(descriptorSupportsRestore(KT_WP12_MM9PDY_DESCRIPTOR)).toBe(false);
  });
});
