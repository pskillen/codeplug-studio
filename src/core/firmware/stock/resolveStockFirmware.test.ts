import { strToU8, zipSync } from 'fflate';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { seededBytes, syntheticDescriptor } from '../__fixtures__/synthetic.ts';
import { FirmwareError } from '../errors.ts';
import { sha256Hex } from '../hash.ts';
import type { NamedBytes, StockFirmwareDescriptor } from '../types.ts';
import { resolveStockFirmware } from './resolveStockFirmware.ts';
import { createUserFileStockSource } from './stockSource.ts';

/** Records every filter decision fflate asks for, so tests can prove non-members are never inflated. */
const filterLog = vi.hoisted(() => ({ asked: [] as { name: string; inflate: boolean }[] }));

vi.mock('fflate', async (importOriginal) => {
  const real = await importOriginal<typeof import('fflate')>();
  return {
    ...real,
    unzipSync: ((data: Uint8Array, opts?: Parameters<typeof real.unzipSync>[1]) => {
      const filter = opts?.filter;
      return real.unzipSync(data, {
        ...opts,
        filter: (f) => {
          const inflate = filter ? filter(f) : true;
          filterLog.asked.push({ name: f.name, inflate });
          return inflate;
        },
      });
    }) as typeof real.unzipSync,
  };
});

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return e instanceof FirmwareError ? e.code : `other: ${String(e)}`;
  }
  return undefined;
}

const oneBin = seededBytes(1, 3000);
const triA = seededBytes(2, 4000);
const triB = seededBytes(3, 64);
const triC = seededBytes(4, 32);

const oneZip = zipSync({
  'Vendor Firmware/ONE_STOCK.img': oneBin,
  'Vendor Firmware/readme.txt': strToU8('notes'),
});
const triZip = zipSync({
  'Pkg FW/TRI.A': triA,
  'Pkg FW/TRI.B': triB,
  'Pkg FW/TRI.C': triC,
  'ICON/pack.img': seededBytes(5, 2048),
});

let one: StockFirmwareDescriptor;
let tri: StockFirmwareDescriptor;

beforeAll(async () => {
  one = await syntheticDescriptor(
    'baofeng-dm32uv',
    [{ role: 'img', fileName: 'ONE_STOCK.img', bytes: oneBin }],
    { fileName: 'one.zip', bytes: oneZip },
  );
  tri = await syntheticDescriptor(
    'anytone-at-d890uv',
    [
      { role: 'a', fileName: 'TRI.A', bytes: triA },
      { role: 'b', fileName: 'TRI.B', bytes: triB },
      { role: 'c', fileName: 'TRI.C', bytes: triC },
    ],
    { fileName: 'tri.zip', bytes: triZip },
  );
});

beforeEach(() => {
  filterLog.asked = [];
});

const ctxOne = () => ({ otherDescriptors: [tri] });
const ctxTri = () => ({ otherDescriptors: [one] });

describe('resolveStockFirmware — one-member radio', () => {
  it('accepts the vendor zip', async () => {
    const v = await resolveStockFirmware(one, [{ name: 'one.zip', bytes: oneZip }], ctxOne());
    expect(v.via).toBe('zip');
    expect(v.zipMismatchNoted).toBe(false);
    expect(v.package.radioId).toBe('baofeng-dm32uv');
    expect(v.package.files.img).toEqual(oneBin);
    expect(v.sha256.img).toBe(one.members[0]!.sha256);
  });

  it('accepts the extracted file', async () => {
    const v = await resolveStockFirmware(one, [{ name: 'ONE_STOCK.img', bytes: oneBin }], ctxOne());
    expect(v.via).toBe('files');
    expect(v.package.files.img).toEqual(oneBin);
  });

  it('matches a loose file by basename, with either separator', async () => {
    const v = await resolveStockFirmware(
      one,
      [{ name: 'C:\\Downloads\\ONE_STOCK.img', bytes: oneBin }],
      ctxOne(),
    );
    expect(v.package.files.img).toEqual(oneBin);
  });
});

describe('resolveStockFirmware — three-member radio', () => {
  it('accepts the vendor zip without inflating unrelated entries', async () => {
    const v = await resolveStockFirmware(tri, [{ name: 'tri.zip', bytes: triZip }], ctxTri());
    expect(v.via).toBe('zip');
    expect(Object.keys(v.package.files).sort()).toEqual(['a', 'b', 'c']);
    expect(v.package.files.a).toEqual(triA);
    expect(filterLog.asked.find((a) => a.name === 'ICON/pack.img')?.inflate).toBe(false);
  });

  it('accepts three loose files', async () => {
    const v = await resolveStockFirmware(
      tri,
      [
        { name: 'TRI.A', bytes: triA },
        { name: 'TRI.B', bytes: triB },
        { name: 'TRI.C', bytes: triC },
      ],
      ctxTri(),
    );
    expect(v.via).toBe('files');
    expect(v.package.files.c).toEqual(triC);
  });

  it('prefers the zip member when a loose duplicate is also given', async () => {
    const v = await resolveStockFirmware(
      tri,
      [
        { name: 'tri.zip', bytes: triZip },
        { name: 'TRI.B', bytes: triB },
      ],
      ctxTri(),
    );
    expect(v.via).toBe('zip');
    expect(v.package.files.b).toEqual(triB);
  });
});

describe('resolveStockFirmware — refusals', () => {
  it('refuses a hash mismatch as the wrong version', async () => {
    const bad = oneBin.slice();
    bad[100] = bad[100]! ^ 0xff;
    expect(
      await codeOf(resolveStockFirmware(one, [{ name: 'ONE_STOCK.img', bytes: bad }], ctxOne())),
    ).toBe('stock-wrong-version');
  });

  it('refuses a size mismatch as the wrong version', async () => {
    expect(
      await codeOf(
        resolveStockFirmware(
          one,
          [{ name: 'ONE_STOCK.img', bytes: oneBin.slice(0, 2999) }],
          ctxOne(),
        ),
      ),
    ).toBe('stock-wrong-version');
  });

  it('refuses a missing member', async () => {
    expect(
      await codeOf(
        resolveStockFirmware(
          tri,
          [
            { name: 'TRI.A', bytes: triA },
            { name: 'TRI.B', bytes: triB },
          ],
          ctxTri(),
        ),
      ),
    ).toBe('stock-missing-member');
  });

  it('refuses two zip entries with the same basename', async () => {
    const dupZip = zipSync({ 'a/ONE_STOCK.img': oneBin, 'b/ONE_STOCK.img': oneBin });
    expect(
      await codeOf(resolveStockFirmware(one, [{ name: 'dup.zip', bytes: dupZip }], ctxOne())),
    ).toBe('stock-duplicate-member');
  });

  it('refuses two loose inputs for one member', async () => {
    expect(
      await codeOf(
        resolveStockFirmware(
          one,
          [
            { name: 'ONE_STOCK.img', bytes: oneBin },
            { name: 'copy/ONE_STOCK.img', bytes: oneBin },
          ],
          ctxOne(),
        ),
      ),
    ).toBe('stock-duplicate-member');
  });

  it('refuses a corrupt zip', async () => {
    const corrupt = new Uint8Array(200);
    corrupt.set([0x50, 0x4b, 0x03, 0x04]);
    corrupt.set(seededBytes(9, 196), 4);
    expect(
      await codeOf(resolveStockFirmware(one, [{ name: 'bad.zip', bytes: corrupt }], ctxOne())),
    ).toBe('stock-corrupt-zip');
  });

  it("refuses the other radio's zip", async () => {
    expect(
      await codeOf(resolveStockFirmware(one, [{ name: 'tri.zip', bytes: triZip }], ctxOne())),
    ).toBe('stock-wrong-radio');
    expect(
      await codeOf(resolveStockFirmware(tri, [{ name: 'one.zip', bytes: oneZip }], ctxTri())),
    ).toBe('stock-wrong-radio');
  });

  it("refuses the other radio's loose files", async () => {
    expect(
      await codeOf(resolveStockFirmware(tri, [{ name: 'ONE_STOCK.img', bytes: oneBin }], ctxTri())),
    ).toBe('stock-wrong-radio');
  });

  it("refuses the other radio's bytes under this radio's file name", async () => {
    const twin = await syntheticDescriptor(
      'anytone-at-d890uv',
      [{ role: 'img', fileName: 'TWIN.img', bytes: seededBytes(11, 3000) }],
      { fileName: 'twin.zip', bytes: seededBytes(12, 10) },
    );
    const err = await resolveStockFirmware(twin, [{ name: 'TWIN.img', bytes: oneBin }], {
      otherDescriptors: [one],
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FirmwareError);
    expect((err as FirmwareError).code).toBe('stock-wrong-radio');
    expect((err as FirmwareError).message).toContain(one.label);
  });

  it('refuses already-patched firmware', async () => {
    const patched = oneBin.slice();
    patched[10] = patched[10]! ^ 1;
    const ctx = {
      ...ctxOne(),
      knownPatchedResults: [
        {
          radioId: 'baofeng-dm32uv' as const,
          label: 'release 1.0.0',
          sha256: { img: await sha256Hex(patched) },
        },
      ],
    };
    const err = await resolveStockFirmware(
      one,
      [{ name: 'ONE_STOCK.img', bytes: patched }],
      ctx,
    ).catch((e: unknown) => e);
    expect((err as FirmwareError).code).toBe('stock-is-patched');
    expect((err as FirmwareError).message).toContain('release 1.0.0');
  });
});

describe('resolveStockFirmware — zip handling', () => {
  it('accepts a re-zipped download and notes the zip mismatch', async () => {
    const rezipped = zipSync({ 'other folder/ONE_STOCK.img': oneBin }, { level: 1 });
    expect(await sha256Hex(rezipped)).not.toBe(one.zip!.sha256);
    const v = await resolveStockFirmware(one, [{ name: 'one.zip', bytes: rezipped }], ctxOne());
    expect(v.zipMismatchNoted).toBe(true);
    expect(v.package.files.img).toEqual(oneBin);
  });

  it('never inflates a large non-member entry', async () => {
    const decoyZip = zipSync({
      'fw/ONE_STOCK.img': oneBin,
      'ICON/huge-decoy.img': new Uint8Array(512 * 1024),
    });
    const v = await resolveStockFirmware(one, [{ name: 'one.zip', bytes: decoyZip }], ctxOne());
    const decoy = filterLog.asked.find((a) => a.name === 'ICON/huge-decoy.img');
    expect(decoy).toEqual({ name: 'ICON/huge-decoy.img', inflate: false });
    expect(filterLog.asked.find((a) => a.name === 'fw/ONE_STOCK.img')?.inflate).toBe(true);
    expect(Object.keys(v.package.files)).toEqual(['img']);
  });

  it('returns copies, so the input buffers are never shared', async () => {
    const input = oneBin.slice();
    const v = await resolveStockFirmware(one, [{ name: 'ONE_STOCK.img', bytes: input }], ctxOne());
    v.package.files.img![0] = v.package.files.img![0]! ^ 0xff;
    expect(input).toEqual(oneBin);
  });
});

describe('createUserFileStockSource', () => {
  it('returns the supplied files without verifying them', async () => {
    const files: NamedBytes[] = [{ name: 'anything.img', bytes: new Uint8Array([1, 2, 3]) }];
    const src = createUserFileStockSource(files);
    expect(src.kind).toBe('user-files');
    expect(await src.load(one)).toEqual(files);
  });
});

describe('stock without a published zip', () => {
  it('verifies a synthetic image at the Mini size, including when supplied in a zip', async () => {
    const bytes = seededBytes(7, 520192);
    const synthetic = await syntheticDescriptor(
      'baofeng-uv5rmini',
      [{ role: 'ufw', fileName: 'stock.ufw', bytes }],
      { fileName: 'unused.zip', bytes: oneZip },
    );
    const descriptor = { ...synthetic, zip: undefined };
    const loose = await resolveStockFirmware(descriptor, [{ name: 'stock.ufw', bytes }], {
      otherDescriptors: [one],
    });
    expect(loose.via).toBe('files');
    expect(loose.zipMismatchNoted).toBe(false);
    const zipped = await resolveStockFirmware(
      descriptor,
      [{ name: 'stock.zip', bytes: zipSync({ 'stock.ufw': bytes }) }],
      { otherDescriptors: [one] },
    );
    expect(zipped.via).toBe('zip');
    expect(zipped.zipMismatchNoted).toBe(false);
    expect(
      await codeOf(
        resolveStockFirmware(
          descriptor,
          [{ name: 'wrong.zip', bytes: zipSync({ 'stock.ufw': seededBytes(8, 520192) }) }],
          { otherDescriptors: [one] },
        ),
      ),
    ).toBe('stock-wrong-version');
    expect(
      await codeOf(
        resolveStockFirmware(one, [{ name: 'renamed.ufw', bytes }], {
          otherDescriptors: [descriptor],
        }),
      ),
    ).toBe('stock-wrong-radio');
  });
});

describe('resolveStockFirmware — a radio that accepts a second stock version', () => {
  const second = seededBytes(7, 2500);

  async function twoVersions(): Promise<StockFirmwareDescriptor> {
    const other = await syntheticDescriptor(
      'baofeng-dm32uv',
      [{ role: 'img', fileName: 'SECOND.img', bytes: second }],
      { fileName: 'second.zip', bytes: second },
    );
    return {
      ...one,
      alsoAccepts: [{ version: 'v0.0.2-test', members: other.members }],
    };
  }

  it('verifies either file and names the version it matched', async () => {
    const d = await twoVersions();
    const first = await resolveStockFirmware(
      d,
      [{ name: 'ONE_STOCK.img', bytes: oneBin }],
      ctxOne(),
    );
    expect(first.descriptor.version).toBe('v0.0.1-test');
    const next = await resolveStockFirmware(d, [{ name: 'SECOND.img', bytes: second }], ctxOne());
    expect(next.descriptor.version).toBe('v0.0.2-test');
    expect(next.descriptor.alsoAccepts).toBeUndefined();
    expect(next.package.files.img).toEqual(second);
  });

  it('refuses the wrong bytes under the second version file name', async () => {
    const d = await twoVersions();
    expect(
      await codeOf(resolveStockFirmware(d, [{ name: 'SECOND.img', bytes: oneBin }], ctxOne())),
    ).toBe('stock-wrong-version');
  });

  it('refuses files for both versions at once', async () => {
    const d = await twoVersions();
    expect(
      await codeOf(
        resolveStockFirmware(
          d,
          [
            { name: 'ONE_STOCK.img', bytes: oneBin },
            { name: 'SECOND.img', bytes: second },
          ],
          ctxOne(),
        ),
      ),
    ).toBe('stock-duplicate-member');
  });

  it('still calls a missing file missing, naming the primary version', async () => {
    const d = await twoVersions();
    expect(await codeOf(resolveStockFirmware(d, [], ctxOne()))).toBe('stock-missing-member');
  });

  it('takes files for both versions on a radio that takes one stock per base, each verified', async () => {
    const d = { ...(await twoVersions()), severalStocks: true };
    const both = await resolveStockFirmware(
      d,
      [
        { name: 'SECOND.img', bytes: second },
        { name: 'ONE_STOCK.img', bytes: oneBin },
      ],
      ctxOne(),
    );
    expect(both.descriptor.version).toBe('v0.0.1-test');
    expect(both.package.files.img).toEqual(oneBin);
    expect(both.others?.map((o) => o.descriptor.version)).toEqual(['v0.0.2-test']);
    expect(both.others?.[0]!.package.files.img).toEqual(second);
    // Each is still checked against its own pin.
    expect(
      await codeOf(
        resolveStockFirmware(
          d,
          [
            { name: 'ONE_STOCK.img', bytes: oneBin },
            { name: 'SECOND.img', bytes: oneBin },
          ],
          ctxOne(),
        ),
      ),
    ).toBe('stock-wrong-version');
    // One file alone has no others.
    const alone = await resolveStockFirmware(d, [{ name: 'SECOND.img', bytes: second }], ctxOne());
    expect(alone.others).toBeUndefined();
  });
});

describe('resolveStockFirmware — two radios sharing one vendor zip', () => {
  const headX = seededBytes(11, 900);
  const headY = seededBytes(12, 64);
  const mainX = seededBytes(13, 700);
  const mainY = seededBytes(14, 32);
  const sharedZip = zipSync({
    'Pkg/HEAD.X': headX,
    'Pkg/HEAD.Y': headY,
    'Pkg/MAIN.X': mainX,
    'Pkg/MAIN.Y': mainY,
  });
  const zip = { fileName: 'shared.zip', bytes: sharedZip };
  let head: StockFirmwareDescriptor;
  let main: StockFirmwareDescriptor;

  beforeAll(async () => {
    head = await syntheticDescriptor(
      'retevis-rt95-head',
      [
        { role: 'x', fileName: 'HEAD.X', bytes: headX },
        { role: 'y', fileName: 'HEAD.Y', bytes: headY },
      ],
      zip,
    );
    main = await syntheticDescriptor(
      'retevis-rt95-main',
      [
        { role: 'x', fileName: 'MAIN.X', bytes: mainX },
        { role: 'y', fileName: 'MAIN.Y', bytes: mainY },
      ],
      zip,
    );
  });

  it('resolves each radio its own members from the shared zip', async () => {
    const inputs = [{ name: 'shared.zip', bytes: sharedZip }];
    const h = await resolveStockFirmware(head, inputs, { otherDescriptors: [main, one] });
    const m = await resolveStockFirmware(main, inputs, { otherDescriptors: [head, one] });
    expect(h.package.files.x).toEqual(headX);
    expect(m.package.files.x).toEqual(mainX);
    expect(m.package.radioId).toBe('retevis-rt95-main');
  });

  it('calls a wrong-version member wrong-version, not the other radio', async () => {
    const wrongMain: StockFirmwareDescriptor = {
      ...main,
      members: main.members.map((mem) =>
        mem.role === 'x' ? { ...mem, sha256: '0'.repeat(64) } : mem,
      ),
    };
    expect(
      await codeOf(
        resolveStockFirmware(wrongMain, [{ name: 'shared.zip', bytes: sharedZip }], {
          otherDescriptors: [head],
        }),
      ),
    ).toBe('stock-wrong-version');
  });

  it('still blames the other radio for its loose files (member-hash rule)', async () => {
    expect(
      await codeOf(
        resolveStockFirmware(
          main,
          [
            { name: 'HEAD.X', bytes: headX },
            { name: 'HEAD.Y', bytes: headY },
          ],
          { otherDescriptors: [head] },
        ),
      ),
    ).toBe('stock-wrong-radio');
  });

  it("still blames an unrelated radio's zip", async () => {
    expect(
      await codeOf(
        resolveStockFirmware(main, [{ name: 'one.zip', bytes: oneZip }], {
          otherDescriptors: [head, one],
        }),
      ),
    ).toBe('stock-wrong-radio');
  });
});

describe('identified stock base', () => {
  async function setup() {
    const primary = await syntheticDescriptor(
      'baofeng-uv5rmini',
      [{ role: 'ufw', fileName: 'first.ufw', bytes: oneBin }],
      { fileName: 'synthetic.zip', bytes: oneZip },
    );
    return {
      ...primary,
      version: 'first',
      baseName: 'first',
      severalStocks: true,
      alsoAccepts: [
        {
          version: 'second',
          baseName: 'second',
          members: [
            {
              role: 'ufw',
              fileName: 'second.ufw',
              size: triA.length,
              sha256: await sha256Hex(triA),
            },
          ],
        },
      ],
    };
  }
  it('identifies valid stock for another Mini base by hash, including when renamed', async () => {
    const d = await setup();
    await expect(
      resolveStockFirmware(d, [{ name: 'renamed.ufw', bytes: oneBin }], {
        otherDescriptors: [],
        expectedBase: 'second',
      }),
    ).rejects.toThrow('This is the first stock file. Your radio needs second.ufw.');
  });
  it('recognises a renamed wrong variant inside a zip', async () => {
    const d = await setup();
    const zip = zipSync({ 'renamed.ufw': oneBin });
    await expect(
      resolveStockFirmware(d, [{ name: 'stock.zip', bytes: zip }], {
        otherDescriptors: [],
        expectedBase: 'second',
      }),
    ).rejects.toThrow('This is the first stock file. Your radio needs second.ufw.');
  });

  it('names the required stock for unrecognized bytes', async () => {
    const d = await setup();
    await expect(
      resolveStockFirmware(d, [{ name: 'unknown.ufw', bytes: triB }], {
        otherDescriptors: [],
        expectedBase: 'second',
      }),
    ).rejects.toThrow('Your radio needs second.ufw');
  });
  it('accepts the exact base and preserves other-radio diagnostics', async () => {
    const d = await setup();
    const result = await resolveStockFirmware(d, [{ name: 'renamed.ufw', bytes: triA }], {
      otherDescriptors: [one],
      expectedBase: 'second',
    });
    expect(result.descriptor.baseName).toBe('second');
    await expect(
      resolveStockFirmware(d, [{ name: 'other.ufw', bytes: triC }], {
        otherDescriptors: [tri],
        expectedBase: 'second',
      }),
    ).rejects.toMatchObject({ code: 'stock-wrong-radio' });
  });
});
