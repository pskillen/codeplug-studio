import { describe, expect, it } from 'vitest';
import { FakeBtechRadio } from '@integrations/radio-io/radios/btech-family/__fixtures__/fakeBtechRadio.ts';
import { buildSyntheticBtechImage } from '@integrations/radio-io/radios/btech-family/__fixtures__/syntheticImage.ts';
import { KT_WP12_LAYOUT as L } from '@integrations/radio-io/radios/btech-family/layout.ts';
import { KT_WP12_CAPTURE_STAGES, captureKtWp12Pipe } from './ktWp12Capture.ts';

describe('captureKtWp12Pipe', () => {
  it('returns the clone and factory regions, the ident sidecar and the stages in order', async () => {
    const image = buildSyntheticBtechImage(L);
    const fake = new FakeBtechRadio(image.slice());
    // The protocol's own settle delay is 100 ms; acceptable in a test.
    const stages: string[] = [];
    const archive = await captureKtWp12Pipe(fake, {
      onProgress: (p) => {
        if (p.stage && stages[stages.length - 1] !== p.stage) stages.push(p.stage);
      },
    });
    expect(archive.source).toBe('live-read');
    expect([...archive.regions['clone']!]).toEqual([...image.subarray(0, L.uploadEnd)]);
    expect([...archive.regions['factory']!]).toEqual([...image.subarray(L.uploadEnd)]);
    expect(archive.sidecars['debug/ident.bin']).toHaveLength(50);
    expect(stages).toEqual([...KT_WP12_CAPTURE_STAGES]);
    expect(fake.magics).toBe(1);
    expect(fake.readEnds).toBe(1);
  });

  it('a read that fails at ident carries the ident reply hex and trace in debugText', async () => {
    const fake = new FakeBtechRadio(buildSyntheticBtechImage(L), { fingerprint: 'XX0000' });
    const err = await captureKtWp12Pipe(fake).catch((e) => e);
    expect(err.message).toContain('Nothing was changed on the radio.');
    expect(err.debugText).toContain('Ident reply:');
    expect(err.debugText).toContain('TX');
  });
});
