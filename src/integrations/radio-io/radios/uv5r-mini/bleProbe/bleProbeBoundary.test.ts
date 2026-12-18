/**
 * Import boundary for the Bluetooth write probe: only bleProbe/ itself and the debug page's service reference it.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');
const PROBE_DIR = ['integrations', 'radio-io', 'radios', 'uv5r-mini', 'bleProbe'].join(sep);
const SERVICE = join('app', 'services', 'uv5rMiniDebugRead.ts');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(p);
  }
  return out;
}

const files = walk(SRC).map((p) => ({
  rel: relative(SRC, p),
  text: readFileSync(p, 'utf8'),
}));

function offenders(needle: RegExp): string[] {
  return files
    .filter((f) => needle.test(f.text) && !f.rel.startsWith(PROBE_DIR + sep) && f.rel !== SERVICE)
    .map((f) => f.rel);
}

describe('UV-5R Mini Bluetooth probe boundary', () => {
  it('only bleProbe/ and the debug read service reference runUv5rMiniBleProbe', () => {
    expect(offenders(/runUv5rMiniBleProbe/)).toEqual([]);
  });

  it('only bleProbe/ and the debug read service reference Uv5rMiniBleProbePipe', () => {
    expect(offenders(/Uv5rMiniBleProbePipe/)).toEqual([]);
  });

  it('no barrel re-exports the probe', () => {
    const barrels = files.filter((f) =>
      [
        join('integrations', 'radio-io', 'index.ts'),
        join('integrations', 'radio-io', 'radios', 'uv5r-mini', 'index.ts'),
        join('integrations', 'radio-io', 'radios', 'uv5r-mini', 'debugRead', 'index.ts'),
      ].includes(f.rel),
    );
    expect(barrels).toHaveLength(3);
    for (const b of barrels) expect(b.text).not.toMatch(/bleProbe/);
  });
});
