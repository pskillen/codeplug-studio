import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getVerifier } from '../src/formats/registry.ts';
import { verifyCodeplug } from '../src/verify.ts';
import { itEachCheckOutcome } from './assertCheckOutcomes.ts';
import { loadBundleDirSync } from './loadBundleSync.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const goodDir = path.join(root, 'fixtures/chirp/chirp-kt-wp12/good');
const outcomes = getVerifier('chirp')!.verifyDetailed(loadBundleDirSync(goodDir), 'chirp-kt-wp12');

describe('chirp-kt-wp12 good fixture', () => {
  it('passes with explicit chirp-kt-wp12 profile', async () => {
    const result = await verifyCodeplug({
      format: 'chirp',
      path: goodDir,
      profile: 'chirp-kt-wp12',
    });
    expect(result.profile).toBe('chirp-kt-wp12');
    expect(result.ok).toBe(true);
  });

  itEachCheckOutcome(outcomes);
});
