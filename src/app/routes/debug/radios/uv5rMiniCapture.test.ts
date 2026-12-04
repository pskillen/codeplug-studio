import { unzipSync, zipSync } from 'fflate';
import {
  radioReportFrame,
  withCrc,
} from '@core/radios/baofeng/uv-5r-mini/__fixtures__/radioReportFrame.ts';
import { describe, expect, it, vi } from 'vitest';
import { decodeUv5rMiniFullRead } from '@integrations/radio-io/radios/uv5r-mini/debugRead/index.ts';
import { archiveUv5rMiniRead } from './uv5rMiniCapture.ts';
import { openDebugArchive, uv5rMiniArchiveDetails } from './captureArchive.ts';

describe('Mini debug capture', () => {
  it('preserves wire and decoded bytes, replies and clone coverage offline', () => {
    const raw = new Uint8Array(0x10000).fill(0x42);
    const decoded = decodeUv5rMiniFullRead(raw);
    const archive = archiveUv5rMiniRead(
      {
        raw,
        decoded,
        ident: { f: new Uint8Array(16).fill(1), m: new Uint8Array(15).fill(2) },
        spans: [],
      },
      '2026-01-01T00:00:00Z',
    );
    const reopened = openDebugArchive(archive.zipBytes, 'UV-5R Mini');
    expect(reopened.regions.clone).toEqual(decoded);
    expect(reopened.sidecars['debug/wire.bin']).toEqual(raw);
    expect(reopened.sidecars['debug/f.bin']).toEqual(new Uint8Array(16).fill(1));
    expect(reopened.sidecars['debug/m.bin']).toEqual(new Uint8Array(15).fill(2));
    expect(uv5rMiniArchiveDetails(reopened)?.coverage.every((r) => r.captured)).toBe(true);
    expect(uv5rMiniArchiveDetails(reopened)?.report).toBeUndefined();
    expect(() => openDebugArchive(archive.zipBytes, 'retevis-rt95')).toThrow();
  });
  it('records the transport the read used', () => {
    const raw = new Uint8Array(0x10000);
    const read = {
      raw,
      decoded: decodeUv5rMiniFullRead(raw),
      ident: { f: new Uint8Array(16), m: new Uint8Array(15) },
      spans: [],
    };
    expect(archiveUv5rMiniRead(read).manifest.capturedVia).toBe('web-serial');
    expect(archiveUv5rMiniRead(read, undefined, 'android-usb-serial').manifest.capturedVia).toBe(
      'android-usb-serial',
    );
  });
  it('refuses an incomplete read', () => {
    expect(() =>
      archiveUv5rMiniRead({
        raw: new Uint8Array(1),
        decoded: new Uint8Array(1),
        ident: { f: new Uint8Array(), m: new Uint8Array() },
        spans: [],
      }),
    ).toThrow(/Incomplete/);
  });
});

it('recognises only a validated live report and keeps all other evidence unknown', () => {
  const create = (frame: Uint8Array) => {
    const decoded = new Uint8Array(0x10000);
    decoded.set(frame, 0xefc0);
    const raw = decodeUv5rMiniFullRead(decoded);
    return archiveUv5rMiniRead({
      raw,
      decoded,
      ident: { f: new Uint8Array(16), m: new Uint8Array(15) },
      spans: [],
    });
  };
  const valid = radioReportFrame();
  const live = create(valid);
  expect(uv5rMiniArchiveDetails(live)?.report?.kind).toBe('report');
  expect(
    uv5rMiniArchiveDetails(openDebugArchive(live.zipBytes, 'UV-5R Mini'))?.report,
  ).toBeUndefined();
  const badCrc = valid.slice();
  badCrc[10] ^= 1;
  const unsupported = valid.slice();
  unsupported[4] = 3;
  withCrc(unsupported);
  const invalid = valid.slice();
  invalid[5] = 0x80;
  withCrc(invalid);
  const unknownLayout = valid.slice();
  unknownLayout[8] = 0;
  unknownLayout[9] = 0;
  unknownLayout[10] = 0;
  unknownLayout[11] = 0;
  withCrc(unknownLayout);
  for (const frame of [new Uint8Array(64), badCrc, unsupported, invalid, unknownLayout]) {
    expect(uv5rMiniArchiveDetails(create(frame))?.report).toBeUndefined();
  }
});

it('rejects damaged clone bytes, sidecars and mismatched metadata', () => {
  const raw = new Uint8Array(0x10000).fill(4);
  const archive = archiveUv5rMiniRead({
    raw,
    decoded: decodeUv5rMiniFullRead(raw),
    ident: { f: new Uint8Array(16), m: new Uint8Array(15) },
    spans: [],
  });
  const damaged = unzipSync(archive.zipBytes);
  damaged['regions/clone.bin']![0] ^= 1;
  expect(() => openDebugArchive(zipSync(damaged), 'UV-5R Mini')).toThrow(/Invalid Mini/);
  const absent = unzipSync(archive.zipBytes);
  delete absent['debug/f.bin'];
  expect(() => openDebugArchive(zipSync(absent), 'UV-5R Mini')).toThrow(/Invalid Mini/);
});

describe('captureUv5rMini port grant', () => {
  it('grants its own port even when the page passes `port: undefined`, and reads through it', async () => {
    vi.resetModules();
    const granted = { fake: 'port' };
    const run = vi.fn().mockRejectedValue(new Error('stop'));
    vi.doMock('@app/services/uv5rMiniDebugRead.ts', () => ({
      grantUv5rMiniDebugPort: vi.fn().mockResolvedValue(granted),
      runUv5rMiniDebugFullRead: run,
    }));
    const { captureUv5rMini } = await import('./uv5rMiniCapture.ts');
    await expect(
      captureUv5rMini({ port: undefined, options: {} } as Parameters<typeof captureUv5rMini>[0]),
    ).rejects.toThrow('stop');
    expect(run.mock.calls[0][0].port).toBe(granted);
    vi.doUnmock('@app/services/uv5rMiniDebugRead.ts');
  });
  it('surfaces a cancelled picker as the picker error', async () => {
    vi.resetModules();
    vi.doMock('@app/services/uv5rMiniDebugRead.ts', () => ({
      grantUv5rMiniDebugPort: vi.fn().mockRejectedValue(new Error('No port selected by the user.')),
      runUv5rMiniDebugFullRead: vi.fn(),
    }));
    const { captureUv5rMini } = await import('./uv5rMiniCapture.ts');
    await expect(captureUv5rMini()).rejects.toThrow('No port selected');
    vi.doUnmock('@app/services/uv5rMiniDebugRead.ts');
  });
});
