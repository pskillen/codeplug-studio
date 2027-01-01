import { describe, expect, it } from 'vitest';
import { allowLeakedD890MarkersInThisFile } from '../../test/leakedD890Marker.ts';
import { AT_D890UV_LIMITS } from '@core/radios/anytone/at-d890uv/limits.ts';
import type { RadioBackupManifestV1 } from '@integrations/radio-io/backup/index.ts';
import { D890_MAP } from '@integrations/radio-io/radios/at-d890uv/constants.ts';
import type { MemoryMap, RadioSession } from '@integrations/radio-io/types.ts';
import { LIB_A, LIB_B, type Lib } from './__fixtures__/singlePartWrite.ts';
import {
  contactList,
  orderTable,
  radioHolding,
  type StatefulD890,
} from './__fixtures__/statefulD890.ts';
import { checkAtD890RestoredRegions } from './dangerZone/atD890RestoreCheck.ts';
import {
  backupLiveRadioSession,
  openRadioBackupZip,
  restoreRadioBackup,
} from './radioBackupRestore.ts';
import { closeRadioSession } from './radioIoSession.ts';

allowLeakedD890MarkersInThisFile();

const PROFILES = ['radio-io-at-d890uv', 'radio-io-at-d890uv-mm9pdy'] as const;
const SLOW = 90_000;
/** What Studio wrote, and so what a backup could hold, before the whole table was covered. */
const OLD_ORDER_BYTES = 0x1000;

const holding = (profileId: string, lib: Lib, more: number, firstId: number) =>
  radioHolding(profileId, {
    ...lib,
    contacts: [
      ...lib.contacts,
      ...Array.from({ length: more }, (_, i): [string, number] => [`P${i}`, firstId + i]),
    ],
  });

/** The number of records the radio counts: entries before the first empty one. */
function listCount(pipe: StatefulD890): number {
  const table = pipe.peek(D890_MAP.TalkgroupPosition, AT_D890UV_LIMITS.TALK_GROUPS_MAX * 4);
  for (let i = 0; i < table.length; i += 4)
    if (table.subarray(i, i + 4).every((b) => b === 0xff)) return i / 4;
  return table.length / 4;
}

const tables = (pipe: StatefulD890) => ({
  list: contactList(pipe),
  order: orderTable(pipe),
  orderTail: pipe
    .peek(D890_MAP.TalkgroupOrder, D890_MAP.TalkgroupOrderLength)
    .subarray((orderTable(pipe).length + 1) * 8)
    .every((b) => b === 0xff),
  count: listCount(pipe),
});

async function backupOf(radio: Awaited<ReturnType<typeof radioHolding>>) {
  const session = await radio.open();
  const packed = await backupLiveRadioSession(session as RadioSession, { download: false });
  await closeRadioSession(session as RadioSession);
  return openRadioBackupZip(packed.zipBytes);
}

/** As Studio saved it before it read the tables: none of them, or the first 512 order entries. */
function olderBackup(
  archive: { manifest: RadioBackupManifestV1; image: MemoryMap },
  orderBytes: number,
) {
  const regions = archive.manifest.regions.flatMap((region) => {
    if (region.id === 'talkgroup-position') return [];
    if (region.id !== 'talkgroup-order') return [region];
    return orderBytes > 0 ? [{ ...region, byteLength: orderBytes }] : [];
  });
  return { ...archive, manifest: { ...archive.manifest, regions } };
}

describe.each(PROFILES)('%s: the Contacts list through backup and restore', (profileId) => {
  it.each([
    ['a new backup', null],
    ['an older backup with 512 order entries', OLD_ORDER_BYTES],
    ['an older backup with no tables', 0],
  ] as const)(
    '%s: a list over 512 comes back with tables that match it',
    async (_, orderBytes) => {
      const source = await holding(profileId, LIB_A, 600, 4_000_000);
      const before = tables(source.pipe);
      expect(before.order.length).toBeGreaterThan(600);
      const backup = await backupOf(source);
      const regionBytes = (id: string) =>
        backup.manifest.regions.find((r) => r.id === id)?.byteLength ?? 0;
      expect(regionBytes('talkgroup-order')).toBeGreaterThan(before.order.length * 8);
      expect(regionBytes('talkgroup-position')).toBeGreaterThan(before.count * 4);
      const archive = orderBytes === null ? backup : olderBackup(backup, orderBytes);

      // A radio with a longer list, so anything left of its tables shows.
      const { pipe, open } = await holding(profileId, LIB_B, 900, 4_500_000);
      pipe.erases = true;
      const session = (await open()) as RadioSession;
      pipe.watch();
      await restoreRadioBackup(session, archive);
      const firstWrite = pipe.frames.findIndex((f) => f.kind === 'W');
      expect(pipe.frames.slice(firstWrite).filter((f) => f.kind === 'R')).toEqual([]);
      await closeRadioSession(session);

      const after = tables(pipe);
      expect(after).toEqual(before);
      expect(after.orderTail).toBe(true);
    },
    SLOW,
  );

  it(
    'an empty list replaces the one on the radio, tables included',
    async () => {
      const source = await holding(profileId, LIB_A, 0, 0);
      for (const [start, length] of [
        [D890_MAP.TalkgroupSet, 0x4f0],
        [D890_MAP.TalkgroupPosition, AT_D890UV_LIMITS.TALK_GROUPS_MAX * 4],
        [D890_MAP.TalkgroupOrder, D890_MAP.TalkgroupOrderLength],
      ] as const)
        for (let at = start; at < start + length; at += 16)
          source.pipe.cells.set(at, new Uint8Array(16).fill(0xff));
      const archive = await backupOf(source);

      const { pipe, open } = await holding(profileId, LIB_B, 0, 0);
      pipe.erases = true;
      expect(tables(pipe).count).toBeGreaterThan(0);
      const session = (await open()) as RadioSession;
      await restoreRadioBackup(session, archive);
      await closeRadioSession(session);
      expect(tables(pipe)).toEqual({ list: [], order: [], orderTail: true, count: 0 });
    },
    SLOW,
  );

  it(
    'the read-back check passes, and reports an order table that does not match the list',
    async () => {
      const radio = await holding(profileId, LIB_A, 600, 4_000_000);
      const archive = olderBackup(await backupOf(radio), OLD_ORDER_BYTES);
      const check = async () => {
        const session = (await radio.open()) as RadioSession;
        const result = await checkAtD890RestoredRegions(session.pipe, archive);
        await closeRadioSession(session);
        return result.differences;
      };
      expect(await check()).toEqual([]);
      // Past the first 512 entries, where the older backup has nothing to compare with.
      radio.pipe.cells.set(
        D890_MAP.TalkgroupOrder + OLD_ORDER_BYTES,
        new Uint8Array(16).fill(0xff),
      );
      expect(await check()).toEqual([
        { regionId: 'talkgroup-order', label: 'Talk group order', blocks: 1 },
      ]);
    },
    SLOW,
  );

  it(
    'the order alone is rebuilt from the list on the radio, not copied from the backup',
    async () => {
      const source = await holding(profileId, LIB_A, 600, 4_000_000);
      const archive = await backupOf(source);
      const { pipe, open } = await holding(profileId, LIB_B, 700, 4_500_000);
      pipe.erases = true;
      const before = tables(pipe);
      const session = (await open()) as RadioSession;
      await restoreRadioBackup(session, archive, { regionIds: ['talkgroup-order'] });
      await closeRadioSession(session);
      expect(tables(pipe)).toEqual(before);
    },
    SLOW,
  );
});
