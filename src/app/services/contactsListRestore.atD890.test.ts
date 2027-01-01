import { describe, expect, it } from 'vitest';
import { allowLeakedD890MarkersInThisFile } from '../../test/leakedD890Marker.ts';
import { AT_D890UV_LIMITS } from '@core/radios/anytone/at-d890uv/limits.ts';
import type { RadioBackupManifestV1 } from '@integrations/radio-io/backup/index.ts';
import { D890_MAP } from '@integrations/radio-io/radios/at-d890uv/constants.ts';
import type { MemoryMap, RadioSession } from '@integrations/radio-io/types.ts';
import { LIB_A, LIB_B, type Lib } from './__fixtures__/singlePartWrite.ts';
import {
  contactList,
  freeSlots,
  orderTable,
  radioHolding,
  setPositionTable,
  shownSlots,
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

const tables = (pipe: StatefulD890) => ({
  list: contactList(pipe),
  order: orderTable(pipe),
  orderTail: pipe
    .peek(D890_MAP.TalkgroupOrder, D890_MAP.TalkgroupOrderLength)
    .subarray((orderTable(pipe).length + 1) * 8)
    .every((b) => b === 0xff),
  rows: shownSlots(pipe),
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
      expect(regionBytes('talkgroup-position')).toBeGreaterThan(before.rows.length * 4);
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

  it.each([
    ['its own list order', (own: number[]) => own, false],
    ['slot order from an older backup', (own: number[]) => [...own].sort((a, b) => a - b), true],
  ] as const)(
    'a list with gaps comes back whole in %s',
    async (_, expected, older) => {
      const source = await holding(profileId, LIB_A, 600, 4_000_000);
      const gaps = [3, 4, 100, 604];
      freeSlots(source.pipe, gaps);
      const used = contactList(source.pipe).map(([slot]) => slot);
      const own = [...used].reverse();
      // A row of a deleted record, and one left out, as a table this list should not have.
      setPositionTable(source.pipe, [100, ...own.slice(0, -1)]);
      const backup = await backupOf(source);
      const archive = older ? olderBackup(backup, OLD_ORDER_BYTES) : backup;

      const { pipe, open } = await holding(profileId, LIB_B, 900, 4_500_000);
      pipe.erases = true;
      const session = (await open()) as RadioSession;
      await restoreRadioBackup(session, archive);
      await closeRadioSession(session);
      expect(contactList(pipe)).toEqual(contactList(source.pipe));
      expect(shownSlots(pipe)).toEqual(expected(own));

      const again = (await open()) as RadioSession;
      const check = await checkAtD890RestoredRegions(again.pipe, archive);
      await closeRadioSession(again);
      expect(check.differences).toEqual([]);
    },
    SLOW,
  );

  it(
    'the records alone leave the radio its own list order',
    async () => {
      const source = await holding(profileId, LIB_A, 20, 4_000_000);
      const archive = await backupOf(source);
      const { pipe, open } = await holding(profileId, LIB_B, 20, 4_500_000);
      pipe.erases = true;
      const own = shownSlots(pipe).reverse();
      setPositionTable(pipe, own);
      const session = (await open()) as RadioSession;
      await restoreRadioBackup(session, archive, { regionIds: ['talkgroup-data'] });
      await closeRadioSession(session);
      expect(shownSlots(pipe)).toEqual(own);
    },
    SLOW,
  );

  it(
    'the records alone leave the contact after the last one as it is on the radio',
    async () => {
      const source = await holding(profileId, LIB_A, 600, 4_000_000);
      const archive = await backupOf(source);
      const count = contactList(source.pipe).length;
      // Its record ends inside a 16-byte block, which the backup holds to its end.
      expect((count * 200) % 16).not.toBe(0);
      const { pipe, open } = await holding(profileId, LIB_B, 900, 4_500_000);
      pipe.erases = true;
      const before = contactList(pipe);
      const session = (await open()) as RadioSession;
      await restoreRadioBackup(session, archive, { regionIds: ['talkgroup-data'] });
      await closeRadioSession(session);
      const again = (await open()) as RadioSession;
      const check = await checkAtD890RestoredRegions(again.pipe, {
        ...archive,
        manifest: {
          ...archive.manifest,
          regions: archive.manifest.regions.filter((r) => r.id === 'talkgroup-data'),
        },
      });
      await closeRadioSession(again);
      expect(contactList(pipe)).toEqual([...contactList(source.pipe), ...before.slice(count)]);
      expect(check.differences).toEqual([]);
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
      expect(tables(pipe).rows.length).toBeGreaterThan(0);
      const session = (await open()) as RadioSession;
      await restoreRadioBackup(session, archive);
      await closeRadioSession(session);
      expect(tables(pipe)).toEqual({ list: [], order: [], orderTail: true, rows: [] });
    },
    SLOW,
  );

  it(
    'the read-back check passes, and names the table that does not match the list',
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
      setPositionTable(radio.pipe, shownSlots(radio.pipe).slice(0, -1));
      expect(await check()).toEqual([
        { regionId: 'talkgroup-position', label: 'Talk group count', blocks: 1 },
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
