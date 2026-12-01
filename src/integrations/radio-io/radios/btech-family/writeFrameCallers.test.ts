import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

const ALLOWED_FILES = [
  'integrations/radio-io/kit/codecs/btechClone.ts',
  'integrations/radio-io/radios/btech-family/protocol.ts',
];
const SENDERS = [
  'sendBtechMagic',
  'sendBtechReadRequest',
  'sendBtechReadEnd',
  'sendBtechWriteFrame',
];

function productionSources(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...productionSources(full));
    else if (/\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name)) out.push(full);
  }
  return out;
}

/** Name of the top-level function containing each match of `pattern`, or null when outside one. */
function enclosingFunctions(text: string, pattern: RegExp): (string | null)[] {
  const starts = [...text.matchAll(/^(?:export\s+)?(?:async\s+)?function\s+(\w+)/gm)].map((m) => ({
    name: m[1]!,
    at: m.index!,
  }));
  return [...text.matchAll(pattern)].map((m) => {
    const prior = starts.filter((s) => s.at < m.index!);
    return prior.length ? prior[prior.length - 1]!.name : null;
  });
}

/** Rule (b): `makeBtechWriteFrame(` once, in `sendBtechWriteFrame`, after `assertBtechWriteAllowed(`. */
export function writeFrameBuiltOnlyBehindFence(text: string): boolean {
  const calls = enclosingFunctions(text, /makeBtechWriteFrame\(/g);
  if (calls.length !== 1 || calls[0] !== 'sendBtechWriteFrame') return false;
  return text.indexOf('assertBtechWriteAllowed(') < text.indexOf('makeBtechWriteFrame(');
}

/** Rule (c): every `.write(` sits inside one of the four senders. */
export function pipeWritesOnlyInSenders(text: string): boolean {
  return enclosingFunctions(text, /\.write\(/g).every((f) => f !== null && SENDERS.includes(f));
}

const protocolText = readFileSync(
  join(srcRoot, 'integrations/radio-io/radios/btech-family/protocol.ts'),
  'utf8',
);

describe('KT-WP12 write-frame builder callers', () => {
  it('only the codec and the protocol mention makeBtechWriteFrame', () => {
    const offenders = productionSources(srcRoot)
      .map((f) => relative(srcRoot, f).split(sep).join('/'))
      .filter((rel) => !ALLOWED_FILES.includes(rel))
      .filter((rel) => readFileSync(join(srcRoot, rel), 'utf8').includes('makeBtechWriteFrame'));
    expect(offenders).toEqual([]);
  });

  it('protocol.ts builds the frame once, in sendBtechWriteFrame, after the fence', () => {
    expect(writeFrameBuiltOnlyBehindFence(protocolText)).toBe(true);
  });

  it('every pipe write in protocol.ts sits inside a guarded sender', () => {
    expect(pipeWritesOnlyInSenders(protocolText)).toBe(true);
  });

  it('the helpers fail on a stray pipe.write and an unfenced builder', () => {
    const stray = `${protocolText}\nasync function sneaky(pipe) {\n  await pipe.write(new Uint8Array(1));\n}\n`;
    expect(pipeWritesOnlyInSenders(stray)).toBe(false);
    const unfenced = `async function sendBtechWriteFrame(pipe) {\n  makeBtechWriteFrame(1);\n  assertBtechWriteAllowed(1);\n}`;
    expect(writeFrameBuiltOnlyBehindFence(unfenced)).toBe(false);
    const twice = `${protocolText}\nfunction other() { makeBtechWriteFrame(1) }\n`;
    expect(writeFrameBuiltOnlyBehindFence(twice)).toBe(false);
  });
});
