/** The transport layer is radio-neutral: nothing under transport/ may import from radios/. */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const TRANSPORT = join(process.cwd(), 'src', 'integrations', 'radio-io', 'transport');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && e.name !== 'boundary.test.ts') out.push(p);
  }
  return out;
}

describe('transport boundary', () => {
  it('no transport file imports from radios/', () => {
    const bad = walk(TRANSPORT).filter((f) =>
      /from\s+['"][^'"]*\/radios\//.test(readFileSync(f, 'utf8')),
    );
    expect(bad).toEqual([]);
  });
});
