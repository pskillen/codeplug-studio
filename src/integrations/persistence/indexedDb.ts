import type { SpacecraftEdit } from '@core/domain/satellite/spacecraftEdit.ts';
import { commitSpacecraftEdit } from './commitSpacecraftEdit.ts';
import { STUDIO_SCHEMA_VERSION } from '@core/models/schemaVersion.ts';
import { migrateLegacyDigitalContact } from '@core/domain/digitalContactModes.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { AprsConfiguration } from '@core/models/aprs.ts';
import type { Satellite } from '@core/models/satellite.ts';
import type { TrackingSettings } from '@core/models/trackingSettings.ts';
import type {
  AnalogContact,
  Channel,
  DigitalContact,
  RxGroupList,
  OwnDigitalId,
  ScanList,
  TalkGroup,
  Zone,
} from '@core/models/library.ts';
import type { DigitalIdDirectoryEntry } from '@core/models/digitalIdDirectory.ts';
import type { ProjectMeta } from '@core/models/project.ts';
import { isoNow, nextRevision } from '@core/models/revision.ts';
import type {
  BatchPutItemResult,
  BatchPutResult,
  DigitalContactPut,
  DigitalIdDirectoryBatchOptions,
  DirectoryPersistenceChange,
  DirectoryPersistenceListener,
  EntityKind,
  PersistenceChange,
  PersistenceListener,
  ProjectPersistence,
  ProjectSeed,
  PutResult,
  SatellitePut,
} from './types.ts';
import { DEFAULT_DB_NAME, DIRECTORY_STORES, STORES, STORE_NAMES } from './stores.ts';
import {
  DIRECTORY_STREAM_BATCH_SIZE,
  directoryPrefixUpperBound,
  directoryProjectNameRangeUpper,
  hasDirectoryPageFilters,
  matchesDirectoryFilters,
  normalizeDirectoryTextPrefix,
  normalizeDigitalIdPrefix,
  normalizedDirectoryFilterQuery,
  type DigitalIdDirectoryDeleteQuery,
  type DigitalIdDirectoryPageQuery,
  type DigitalIdDirectoryPageResult,
} from './digitalIdDirectoryQuery.ts';
import {
  stripDirectoryIdbRowIfNeeded,
  toDirectoryIdbRow,
  type DigitalIdDirectoryIdbRow,
} from './digitalIdDirectoryIdbRow.ts';
import { assertSeedProjectId } from './projectSeed.ts';
import { readChannelRow } from './channelRow.ts';
import { readEgressPathRow } from './egressPathRow.ts';
import { readRadioBuildRow } from './radioBuildRow.ts';
import { migrateLegacyOwnIds } from '@core/domain/ownDigitalIds.ts';
import { readSatelliteRow } from './satelliteRow.ts';

/** Legacy IndexedDB store name dropped in schema v22 (#654) — no build data migration. */
const LEGACY_FORMAT_BUILDS_STORE = 'formatBuilds';

type PersistableRow = {
  id: string;
  projectId: string;
  revision: number;
  updatedAt: string;
  name?: string;
};

function promisifyRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Bulk directory puts prefer relaxed durability so the dump ingest is not fsync-bound. */
function openDirectoryWriteTransaction(db: IDBDatabase, storeName: string): IDBTransaction {
  try {
    return db.transaction(storeName, 'readwrite', { durability: 'relaxed' });
  } catch {
    return db.transaction(storeName, 'readwrite');
  }
}

/**
 * Primary-key range over one project's directory rows (`[projectId, digitalId]`), optionally
 * strictly after `afterDigitalId`. Primary-key reads do not touch the secondary indexes.
 */
function directoryPrimaryRange(projectId: string, afterDigitalId?: number): IDBKeyRange {
  return IDBKeyRange.bound(
    [projectId, afterDigitalId ?? Number.NEGATIVE_INFINITY],
    [projectId, Number.POSITIVE_INFINITY],
    afterDigitalId !== undefined,
    false,
  );
}

/**
 * Delete one project's directory rows with a single primary-key range delete (no per-row requests
 * and no secondary-index scan). Counts the range first, in the same transaction, for the result.
 * The range is bounded by `projectId` in the key, so no other project's rows can match.
 */
function deleteDirectoryPartition(
  os: IDBObjectStore,
  projectId: string,
  onCount: (count: number) => void,
): void {
  const range = directoryPrimaryRange(projectId);
  const countReq = os.count(range);
  countReq.onsuccess = () => {
    onCount(countReq.result);
    if (countReq.result > 0) os.delete(range);
  };
}

/** Directory rows deleted per transaction by the orphan sweep, so no one transaction runs long. */
const ORPHAN_SWEEP_CHUNK = 5000;

/**
 * Find the IDs of projects that have directory rows but no `projects` row. Read-only: it reads the
 * project IDs, then walks the directory's primary keys by jumping from one project's range to the
 * next, so the cost is one step per project rather than per row.
 */
function findOrphanDirectoryProjectIds(db: IDBDatabase): Promise<string[]> {
  return new Promise<string[]>((resolve, reject) => {
    const tx = db.transaction([STORES.project, DIRECTORY_STORES.digitalIdDirectory], 'readonly');
    const orphans: string[] = [];
    const projectKeys = tx.objectStore(STORES.project).getAllKeys();
    projectKeys.onsuccess = () => {
      const existing = new Set<string>();
      for (const key of projectKeys.result) {
        if (Array.isArray(key) && typeof key[0] === 'string') existing.add(key[0]);
      }
      const cursorReq = tx.objectStore(DIRECTORY_STORES.digitalIdDirectory).openKeyCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        const projectId = (cursor.key as [string, number])[0];
        if (!existing.has(projectId)) orphans.push(projectId);
        // Skip the rest of this project's rows.
        cursor.continue([projectId, Number.POSITIVE_INFINITY]);
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    };
    projectKeys.onerror = () => reject(projectKeys.error);
    tx.oncomplete = () => resolve(orphans);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * Delete one chunk (up to {@link ORPHAN_SWEEP_CHUNK} rows) of an orphan project's directory rows
 * in its own transaction. The transaction first re-reads the `projects` row and does nothing if it
 * now exists, so a project created since the read-only pass is never swept. Resolves true when
 * more rows may remain. (IndexedDB has one mode per transaction, so `projects` is in scope but
 * only read; the chunk size keeps each transaction short.)
 */
function deleteOrphanChunk(db: IDBDatabase, projectId: string): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    const tx = db.transaction([STORES.project, DIRECTORY_STORES.digitalIdDirectory], 'readwrite');
    let more = false;
    const exists = tx.objectStore(STORES.project).count(IDBKeyRange.only([projectId, projectId]));
    exists.onsuccess = () => {
      if (exists.result > 0) return;
      const os = tx.objectStore(DIRECTORY_STORES.digitalIdDirectory);
      const range = directoryPrimaryRange(projectId);
      const keysReq = os.getAllKeys(range, ORPHAN_SWEEP_CHUNK);
      keysReq.onsuccess = () => {
        const keys = keysReq.result;
        if (keys.length === 0) return;
        if (keys.length < ORPHAN_SWEEP_CHUNK) {
          os.delete(range);
        } else {
          os.delete(IDBKeyRange.bound(keys[0], keys[keys.length - 1]));
          more = true;
        }
      };
      keysReq.onerror = () => reject(keysReq.error);
    };
    exists.onerror = () => reject(exists.error);
    tx.oncomplete = () => resolve(more);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * Delete directory rows whose project no longer exists: a short read-only pass finds the orphan
 * project IDs, then each is deleted in short chunked transactions that never hold up the
 * `projects` store for long. Returns the number of orphaned projects found.
 */
async function sweepOrphanDirectoryRows(db: IDBDatabase): Promise<number> {
  const orphans = await findOrphanDirectoryProjectIds(db);
  for (const projectId of orphans) {
    while (await deleteOrphanChunk(db, projectId)) {
      // Let other transactions (the home page's reads) in between chunks.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  return orphans.length;
}

function ensureDigitalIdDirectoryIndexes(os: IDBObjectStore): void {
  if (!os.indexNames.contains('byProject')) {
    os.createIndex('byProject', 'projectId', { unique: false });
  }
  if (!os.indexNames.contains('byProjectCallsign')) {
    os.createIndex('byProjectCallsign', ['projectId', 'callsign'], { unique: false });
  }
  if (!os.indexNames.contains('byProjectName')) {
    os.createIndex('byProjectName', ['projectId', 'name'], { unique: false });
  }
  if (!os.indexNames.contains('byProjectCountry')) {
    os.createIndex('byProjectCountry', ['projectId', 'country'], { unique: false });
  }
  if (!os.indexNames.contains('byProjectCallsignLower')) {
    os.createIndex('byProjectCallsignLower', ['projectId', 'callsignLower'], { unique: false });
  }
  if (!os.indexNames.contains('byProjectNameLower')) {
    os.createIndex('byProjectNameLower', ['projectId', 'nameLower'], { unique: false });
  }
  if (!os.indexNames.contains('byProjectDigitalIdStr')) {
    os.createIndex('byProjectDigitalIdStr', ['projectId', 'digitalIdStr'], { unique: false });
  }
}

/**
 * Schema v30: per-channel `dmrId` / `unitId` numbers become Digital IDs. Runs inside the
 * version-change transaction (no awaits). Channel revision and updatedAt are kept: this is a
 * format change, not an edit. Channels without a legacy key are not rewritten.
 */
function migrateChannelOwnIds(tx: IDBTransaction): void {
  const channelStore = tx.objectStore(STORES.channel);
  const idStore = tx.objectStore(STORES.ownDigitalId);
  const req = channelStore.getAll();
  req.onsuccess = () => {
    const byProject = new Map<string, Channel[]>();
    for (const row of req.result as Channel[]) {
      const list = byProject.get(row.projectId) ?? [];
      list.push(row);
      byProject.set(row.projectId, list);
    }
    for (const [projectId, channels] of byProject) {
      const { channels: migrated, ownDigitalIds } = migrateLegacyOwnIds(projectId, channels, []);
      for (const row of ownDigitalIds) idStore.put(row);
      migrated.forEach((row, index) => {
        if (row !== channels[index]) channelStore.put(row);
      });
    }
  };
}

/**
 * Schema v32: a contact's one `mode` becomes `modes`, and a P25 or NXDN contact's ID moves from
 * `digitalId` to `p25Id` / `nxdnId`. One row in, one row out, inside the version-change
 * transaction (no awaits). Revision and updatedAt are kept: a format change, not an edit.
 */
function migrateDigitalContactModes(tx: IDBTransaction): void {
  const req = tx.objectStore(STORES.digitalContact).openCursor();
  req.onsuccess = () => {
    const cursor = req.result;
    if (!cursor) return;
    const row = cursor.value as object;
    const migrated = migrateLegacyDigitalContact(row);
    if (migrated !== row) cursor.update(migrated);
    cursor.continue();
  };
}

function backfillDirectoryIndexFields(os: IDBObjectStore): void {
  const req = os.openCursor();
  req.onsuccess = () => {
    const cursor = req.result;
    if (!cursor) return;
    const row = stripDirectoryIdbRowIfNeeded(cursor.value as DigitalIdDirectoryIdbRow);
    cursor.update(toDirectoryIdbRow(row));
    cursor.continue();
  };
}

type DirectoryScanSource = {
  readonly source: IDBObjectStore | IDBIndex;
  readonly range: IDBKeyRange | undefined;
  readonly needsClientFilter: boolean;
};

function planDirectoryScan(
  os: IDBObjectStore,
  query: DigitalIdDirectoryPageQuery,
): DirectoryScanSource {
  const {
    projectId,
    digitalIdPrefix: digitalIdPrefixRaw,
    callsignPrefix: callsignPrefixRaw,
    namePrefix: namePrefixRaw,
    countryEquals,
    orderBy = 'name',
  } = query;
  const digitalIdPrefix =
    digitalIdPrefixRaw !== undefined ? normalizeDigitalIdPrefix(digitalIdPrefixRaw) : undefined;
  const callsignPrefix =
    callsignPrefixRaw !== undefined ? normalizeDirectoryTextPrefix(callsignPrefixRaw) : undefined;
  const namePrefix =
    namePrefixRaw !== undefined ? normalizeDirectoryTextPrefix(namePrefixRaw) : undefined;
  const activeFilters =
    (digitalIdPrefix !== undefined ? 1 : 0) +
    (callsignPrefix !== undefined ? 1 : 0) +
    (namePrefix !== undefined ? 1 : 0) +
    (countryEquals !== undefined ? 1 : 0);
  const needsClientFilter = activeFilters > 1;

  if (digitalIdPrefix !== undefined) {
    return {
      source: os.index('byProjectDigitalIdStr'),
      range: IDBKeyRange.bound(
        [projectId, digitalIdPrefix],
        [projectId, directoryPrefixUpperBound(digitalIdPrefix)],
      ),
      needsClientFilter,
    };
  }
  if (callsignPrefix !== undefined) {
    return {
      source: os.index('byProjectCallsignLower'),
      range: IDBKeyRange.bound(
        [projectId, callsignPrefix],
        [projectId, directoryPrefixUpperBound(callsignPrefix)],
      ),
      needsClientFilter,
    };
  }
  if (namePrefix !== undefined) {
    return {
      source: os.index('byProjectNameLower'),
      range: IDBKeyRange.bound(
        [projectId, namePrefix],
        [projectId, directoryPrefixUpperBound(namePrefix)],
      ),
      needsClientFilter,
    };
  }
  if (countryEquals !== undefined) {
    return {
      source: os.index('byProjectCountry'),
      range: IDBKeyRange.only([projectId, countryEquals]),
      needsClientFilter,
    };
  }

  if (orderBy === 'digitalId') {
    return {
      source: os,
      range: IDBKeyRange.bound([projectId, 0], [projectId, Number.MAX_SAFE_INTEGER]),
      needsClientFilter: false,
    };
  }
  if (orderBy === 'callsign') {
    return {
      source: os.index('byProjectCallsignLower'),
      range: IDBKeyRange.bound([projectId, ''], directoryProjectNameRangeUpper(projectId)),
      needsClientFilter: false,
    };
  }
  return {
    source: os.index('byProjectNameLower'),
    range: IDBKeyRange.bound([projectId, ''], directoryProjectNameRangeUpper(projectId)),
    needsClientFilter: false,
  };
}

async function idbCountMatchingDirectoryRows(
  scan: DirectoryScanSource,
  query: DigitalIdDirectoryPageQuery,
): Promise<number> {
  const filterQuery = normalizedDirectoryFilterQuery(query);
  if (!scan.needsClientFilter && scan.range === undefined) {
    return promisifyRequest(scan.source.count());
  }
  if (!scan.needsClientFilter && scan.range !== undefined) {
    return promisifyRequest(scan.source.count(scan.range));
  }

  let total = 0;
  await new Promise<void>((resolve, reject) => {
    const req = scan.source.openCursor(scan.range);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      const row = stripDirectoryIdbRowIfNeeded(cursor.value as DigitalIdDirectoryIdbRow);
      if (matchesDirectoryFilters(row, filterQuery)) total += 1;
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
  return total;
}

async function idbCollectDirectoryPage(
  scan: DirectoryScanSource,
  query: DigitalIdDirectoryPageQuery,
): Promise<DigitalIdDirectoryEntry[]> {
  const filterQuery = normalizedDirectoryFilterQuery(query);
  const rows: DigitalIdDirectoryEntry[] = [];
  let matchedIndex = 0;

  await new Promise<void>((resolve, reject) => {
    const req = scan.source.openCursor(scan.range);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      const row = stripDirectoryIdbRowIfNeeded(cursor.value as DigitalIdDirectoryIdbRow);
      if (matchesDirectoryFilters(row, filterQuery)) {
        if (matchedIndex >= query.offset && rows.length < query.limit) {
          rows.push(row);
        }
        matchedIndex += 1;
      }
      if (rows.length >= query.limit) {
        resolve();
        return;
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });

  return rows;
}

/**
 * IndexedDB implementation of {@link ProjectPersistence}. Stores one row per
 * entity (keyed by `[projectId, id]`) across per-kind object stores, enforces
 * optimistic concurrency via `revision`, and broadcasts {@link PersistenceChange}
 * events to other tabs via `BroadcastChannel`.
 *
 * See docs/poc-migration/storage.md for the design rationale.
 */
export type StorageStatus = 'ok' | 'blocked' | 'outdated';

/** User-facing text for a storage status other than `ok`. */
export const STORAGE_BLOCKED_MESSAGE =
  'Codeplug Studio was updated, but another Studio tab is still using the old version. Close your other Codeplug Studio tabs and this page will carry on loading.';
export const STORAGE_OUTDATED_MESSAGE =
  'Codeplug Studio was updated in another tab, so this tab is out of date. Reload this page to carry on.';

/** Thrown by every storage call after another tab upgraded the database under this one. */
export class StorageOutdatedError extends Error {
  constructor() {
    super(STORAGE_OUTDATED_MESSAGE);
    this.name = 'StorageOutdatedError';
  }
}

export class IndexedDbProjectPersistence implements ProjectPersistence {
  private readonly dbName: string;
  private status: StorageStatus = 'ok';
  private readonly statusListeners = new Set<(status: StorageStatus) => void>();
  private openDb: IDBDatabase | null = null;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private readonly listeners = new Set<PersistenceListener>();
  private readonly directoryListeners = new Set<DirectoryPersistenceListener>();
  private readonly channel: BroadcastChannel | null;
  private readonly directoryChannel: BroadcastChannel | null;
  private notificationDepth = 0;
  private suppressedProjectId: string | null = null;
  private suppressedDirectoryChange: DirectoryPersistenceChange | null = null;

  constructor(dbName: string = DEFAULT_DB_NAME) {
    this.dbName = dbName;
    this.channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(`${dbName}:persistence`)
        : null;
    this.directoryChannel =
      typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(`${dbName}:directory`) : null;
    if (this.channel) {
      this.channel.onmessage = (event: MessageEvent<PersistenceChange>) => {
        this.notifyLocal(event.data);
      };
    }
    if (this.directoryChannel) {
      this.directoryChannel.onmessage = (event: MessageEvent<DirectoryPersistenceChange>) => {
        this.notifyDirectoryLocal(event.data);
      };
    }
  }

  getStorageStatus(): StorageStatus {
    return this.status;
  }

  /** Subscribe to blocked / out-of-date changes; returns the unsubscribe function. */
  onStorageStatus(listener: (status: StorageStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private setStatus(status: StorageStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const listener of this.statusListeners) listener(status);
  }

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = this.open();
    }
    return this.dbPromise;
  }

  private open(): Promise<IDBDatabase> {
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB is not available in this environment'));
    }
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, STUDIO_SCHEMA_VERSION);
      // Migration hook: create/upgrade stores as the schema version bumps.
      request.onupgradeneeded = (event) => {
        const db = request.result;
        const oldVersion = event.oldVersion;
        // Schema v22 (#654): drop the legacy formatBuilds store outright — builds are
        // not migrated to radioBuilds/egressPaths; library rows are untouched.
        if (db.objectStoreNames.contains(LEGACY_FORMAT_BUILDS_STORE)) {
          db.deleteObjectStore(LEGACY_FORMAT_BUILDS_STORE);
        }
        for (const store of Object.values(STORES)) {
          if (!db.objectStoreNames.contains(store)) {
            const os = db.createObjectStore(store, { keyPath: ['projectId', 'id'] });
            os.createIndex('byProject', 'projectId', { unique: false });
            if (store === STORES.egressPath) {
              os.createIndex('byRadioBuild', ['projectId', 'radioBuildId'], { unique: false });
            }
          }
        }
        if (oldVersion > 0 && oldVersion < 30) {
          migrateChannelOwnIds(request.transaction!);
        }
        if (oldVersion > 0 && oldVersion < 32) {
          migrateDigitalContactModes(request.transaction!);
        }
        const directoryStore = DIRECTORY_STORES.digitalIdDirectory;
        if (!db.objectStoreNames.contains(directoryStore)) {
          const os = db.createObjectStore(directoryStore, { keyPath: ['projectId', 'digitalId'] });
          ensureDigitalIdDirectoryIndexes(os);
        } else {
          const os = request.transaction!.objectStore(directoryStore);
          ensureDigitalIdDirectoryIndexes(os);
          if (oldVersion > 0 && oldVersion < 29) {
            backfillDirectoryIndexFields(os);
          }
        }
      };
      // Another tab holds an older version open, so the upgrade waits. Keep waiting (it
      // proceeds as soon as that tab closes or reloads) and tell the user meanwhile.
      request.onblocked = () => this.setStatus('blocked');
      request.onsuccess = () => {
        const db = request.result;
        this.openDb = db;
        this.setStatus('ok');
        // A newer tab wants to upgrade: release this connection at once so it is not blocked,
        // and refuse further use, since this tab's code no longer matches the database.
        db.onversionchange = () => {
          db.close();
          this.openDb = null;
          const outdated = Promise.reject<IDBDatabase>(new StorageOutdatedError());
          outdated.catch(() => {});
          this.dbPromise = outdated;
          this.setStatus('outdated');
        };
        // Once per open, before any other request: drop directory rows whose project is gone
        // (project delete used to leave them behind). Failure only leaves the rows for next time.
        void sweepOrphanDirectoryRows(db).catch(() => {});
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    });
  }

  /**
   * Delete directory rows whose project no longer exists. Runs automatically once each time the
   * database is opened; exposed for tests. Returns the number of orphaned projects removed.
   */
  async sweepOrphanDirectoryRows(): Promise<number> {
    return sweepOrphanDirectoryRows(await this.db());
  }

  async listProjects(): Promise<ProjectMeta[]> {
    const db = await this.db();
    const tx = db.transaction(STORES.project, 'readonly');
    const rows = await promisifyRequest<ProjectMeta[]>(tx.objectStore(STORES.project).getAll());
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  }

  async loadProjectMeta(projectId: string): Promise<ProjectMeta | null> {
    return this.getRow<ProjectMeta>('project', projectId, projectId);
  }

  async putProjectMeta(row: ProjectMeta, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('project', row, expectedRevision);
  }

  async getChannel(projectId: string, id: string): Promise<Channel | null> {
    const row = await this.getRow<Channel>('channel', projectId, id);
    return row ? readChannelRow(row) : null;
  }
  async putChannel(row: Channel, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('channel', row, expectedRevision);
  }
  async listChannels(projectId: string): Promise<Channel[]> {
    const rows = await this.listRows<Channel>('channel', projectId);
    return rows.map(readChannelRow);
  }

  async getZone(projectId: string, id: string): Promise<Zone | null> {
    return this.getRow<Zone>('zone', projectId, id);
  }
  async putZone(row: Zone, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('zone', row, expectedRevision);
  }
  async listZones(projectId: string): Promise<Zone[]> {
    return this.listRows<Zone>('zone', projectId);
  }

  async getTalkGroup(projectId: string, id: string): Promise<TalkGroup | null> {
    return this.getRow<TalkGroup>('talkGroup', projectId, id);
  }
  async putTalkGroup(row: TalkGroup, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('talkGroup', row, expectedRevision);
  }
  async listTalkGroups(projectId: string): Promise<TalkGroup[]> {
    return this.listRows<TalkGroup>('talkGroup', projectId);
  }

  async getDigitalContact(projectId: string, id: string): Promise<DigitalContact | null> {
    return this.getRow<DigitalContact>('digitalContact', projectId, id);
  }
  async putDigitalContact(
    row: DigitalContact,
    expectedRevision: number | null,
  ): Promise<PutResult> {
    return this.putRow('digitalContact', row, expectedRevision);
  }
  async putDigitalContactsBatch(puts: DigitalContactPut[]): Promise<BatchPutResult> {
    if (puts.length === 0) return { results: [] };

    const db = await this.db();
    const storeName = STORES.digitalContact;
    const results: BatchPutItemResult[] = new Array(puts.length);
    let anySuccess = false;
    const projectId = puts[0]!.row.projectId;
    const firstId = puts[0]!.row.id;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const os = tx.objectStore(storeName);

      for (let i = 0; i < puts.length; i++) {
        const { row, expectedRevision } = puts[i]!;
        const getReq = os.get([row.projectId, row.id]);
        getReq.onsuccess = () => {
          const stored = getReq.result as DigitalContact | undefined;
          if (stored && expectedRevision !== null && stored.revision !== expectedRevision) {
            results[i] = { ok: false, reason: 'revision_conflict' };
            return;
          }
          const revision = stored ? nextRevision(stored.revision) : row.revision;
          const updated = { ...row, revision, updatedAt: isoNow() };
          os.put(updated);
          results[i] = { ok: true, revision };
          anySuccess = true;
        };
        getReq.onerror = () => reject(getReq.error);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });

    if (anySuccess) {
      this.emit({ projectId, kind: 'digitalContact', id: firstId, op: 'put' });
    }
    return { results };
  }
  async deleteDigitalContactsForProject(projectId: string): Promise<{ deletedCount: number }> {
    const db = await this.db();
    const storeName = STORES.digitalContact;
    let deletedCount = 0;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const os = tx.objectStore(storeName);
      const req = os.index('byProject').openKeyCursor(IDBKeyRange.only(projectId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          os.delete(cursor.primaryKey);
          deletedCount += 1;
          cursor.continue();
        }
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });

    if (deletedCount > 0) {
      this.emit({ projectId, kind: 'digitalContact', id: projectId, op: 'delete' });
    }
    return { deletedCount };
  }
  async listDigitalContacts(projectId: string): Promise<DigitalContact[]> {
    return this.listRows<DigitalContact>('digitalContact', projectId);
  }

  async putDigitalIdDirectoryEntriesBatch(
    entries: readonly DigitalIdDirectoryEntry[],
  ): Promise<{ written: number }> {
    if (entries.length === 0) return { written: 0 };

    const db = await this.db();
    const storeName = DIRECTORY_STORES.digitalIdDirectory;
    const projectId = entries[0]!.projectId;
    const firstDigitalId = entries[0]!.digitalId;

    await new Promise<void>((resolve, reject) => {
      const tx = openDirectoryWriteTransaction(db, storeName);
      const os = tx.objectStore(storeName);
      for (const entry of entries) {
        os.put(toDirectoryIdbRow(entry));
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });

    this.emitDirectory({ projectId, digitalId: firstDigitalId, op: 'put' });
    return { written: entries.length };
  }

  async listDigitalIdDirectoryEntries(projectId: string): Promise<DigitalIdDirectoryEntry[]> {
    const rows: DigitalIdDirectoryEntry[] = [];
    await this.iterateDigitalIdDirectory(projectId, (row) => {
      rows.push(row);
    });
    return rows;
  }

  async readDigitalIdDirectoryBatch(
    projectId: string,
    options: DigitalIdDirectoryBatchOptions,
  ): Promise<DigitalIdDirectoryEntry[]> {
    const db = await this.db();
    const storeName = DIRECTORY_STORES.digitalIdDirectory;
    const tx = db.transaction(storeName, 'readonly');
    const rows = await promisifyRequest<DigitalIdDirectoryIdbRow[]>(
      tx
        .objectStore(storeName)
        .getAll(directoryPrimaryRange(projectId, options.afterDigitalId), options.limit),
    );
    return rows.map((row) => stripDirectoryIdbRowIfNeeded(row));
  }

  async queryDigitalIdDirectoryPage(
    args: DigitalIdDirectoryPageQuery,
  ): Promise<DigitalIdDirectoryPageResult> {
    const db = await this.db();
    const storeName = DIRECTORY_STORES.digitalIdDirectory;
    const tx = db.transaction(storeName, 'readonly');
    const os = tx.objectStore(storeName);
    const scan = planDirectoryScan(os, args);
    // Unfiltered, the total is the partition size: count the primary range, which is cheap and
    // unaffected by index debris, rather than an index range.
    const totalRequest = hasDirectoryPageFilters(args)
      ? idbCountMatchingDirectoryRows(scan, args)
      : promisifyRequest(os.count(directoryPrimaryRange(args.projectId)));
    const [rows, total] = await Promise.all([idbCollectDirectoryPage(scan, args), totalRequest]);
    return { rows, total };
  }

  async iterateDigitalIdDirectory(
    projectId: string,
    onRow: (row: DigitalIdDirectoryEntry) => void | Promise<void>,
    options?: { batchSize?: number },
  ): Promise<void> {
    const limit = options?.batchSize ?? DIRECTORY_STREAM_BATCH_SIZE;
    let afterDigitalId: number | undefined;
    while (true) {
      const rows = await this.readDigitalIdDirectoryBatch(projectId, { afterDigitalId, limit });
      for (const row of rows) {
        const pending = onRow(row);
        if (pending) await pending;
      }
      if (rows.length < limit) return;
      afterDigitalId = rows[rows.length - 1]!.digitalId;
    }
  }

  async getDigitalIdDirectoryEntry(
    projectId: string,
    digitalId: number,
  ): Promise<DigitalIdDirectoryEntry | null> {
    const db = await this.db();
    const storeName = DIRECTORY_STORES.digitalIdDirectory;
    const tx = db.transaction(storeName, 'readonly');
    const row = await promisifyRequest<DigitalIdDirectoryIdbRow | undefined>(
      tx.objectStore(storeName).get([projectId, digitalId]),
    );
    return row ? stripDirectoryIdbRowIfNeeded(row) : null;
  }

  async getDigitalIdDirectoryEntriesByIds(
    projectId: string,
    digitalIds: readonly number[],
  ): Promise<DigitalIdDirectoryEntry[]> {
    if (digitalIds.length === 0) return [];
    const db = await this.db();
    const storeName = DIRECTORY_STORES.digitalIdDirectory;
    const tx = db.transaction(storeName, 'readonly');
    const os = tx.objectStore(storeName);
    const rows = await Promise.all(
      digitalIds.map((digitalId) =>
        promisifyRequest<DigitalIdDirectoryIdbRow | undefined>(os.get([projectId, digitalId])),
      ),
    );
    return rows
      .filter((row): row is DigitalIdDirectoryIdbRow => row != null)
      .map((row) => stripDirectoryIdbRowIfNeeded(row));
  }

  async deleteDigitalIdDirectoryForProject(projectId: string): Promise<{ deletedCount: number }> {
    const db = await this.db();
    const storeName = DIRECTORY_STORES.digitalIdDirectory;
    let deletedCount = 0;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const os = tx.objectStore(storeName);
      deleteDirectoryPartition(os, projectId, (count) => {
        deletedCount = count;
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });

    if (deletedCount > 0) {
      this.emitDirectory({ projectId, digitalId: 0, op: 'delete' });
    }
    return { deletedCount };
  }

  async deleteDigitalIdDirectoryMatching(
    query: DigitalIdDirectoryDeleteQuery,
  ): Promise<{ deletedCount: number }> {
    if (!hasDirectoryPageFilters(query)) {
      return this.deleteDigitalIdDirectoryForProject(query.projectId);
    }

    const db = await this.db();
    const storeName = DIRECTORY_STORES.digitalIdDirectory;
    const filterQuery = normalizedDirectoryFilterQuery(query);
    const scanQuery: DigitalIdDirectoryPageQuery = {
      ...query,
      offset: 0,
      limit: 1,
      orderBy: 'name',
    };
    let deletedCount = 0;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const os = tx.objectStore(storeName);
      const scan = planDirectoryScan(os, scanQuery);
      const req = scan.source.openCursor(scan.range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const row = stripDirectoryIdbRowIfNeeded(cursor.value as DigitalIdDirectoryIdbRow);
        if (matchesDirectoryFilters(row, filterQuery)) {
          cursor.delete();
          deletedCount += 1;
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });

    if (deletedCount > 0) {
      this.emitDirectory({ projectId: query.projectId, digitalId: 0, op: 'delete' });
    }
    return { deletedCount };
  }

  async countDigitalIdDirectoryEntries(projectId: string): Promise<number> {
    const db = await this.db();
    const storeName = DIRECTORY_STORES.digitalIdDirectory;
    const tx = db.transaction(storeName, 'readonly');
    return promisifyRequest(tx.objectStore(storeName).count(directoryPrimaryRange(projectId)));
  }

  async getAnalogContact(projectId: string, id: string): Promise<AnalogContact | null> {
    return this.getRow<AnalogContact>('analogContact', projectId, id);
  }
  async putAnalogContact(row: AnalogContact, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('analogContact', row, expectedRevision);
  }
  async listAnalogContacts(projectId: string): Promise<AnalogContact[]> {
    return this.listRows<AnalogContact>('analogContact', projectId);
  }

  async getRxGroupList(projectId: string, id: string): Promise<RxGroupList | null> {
    return this.getRow<RxGroupList>('rxGroupList', projectId, id);
  }
  async putRxGroupList(row: RxGroupList, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('rxGroupList', row, expectedRevision);
  }
  async listRxGroupLists(projectId: string): Promise<RxGroupList[]> {
    return this.listRows<RxGroupList>('rxGroupList', projectId);
  }

  async getScanList(projectId: string, id: string): Promise<ScanList | null> {
    return this.getRow<ScanList>('scanList', projectId, id);
  }
  async putScanList(row: ScanList, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('scanList', row, expectedRevision);
  }
  async listScanLists(projectId: string): Promise<ScanList[]> {
    return this.listRows<ScanList>('scanList', projectId);
  }
  async getOwnDigitalId(projectId: string, id: string): Promise<OwnDigitalId | null> {
    return this.getRow<OwnDigitalId>('ownDigitalId', projectId, id);
  }
  async putOwnDigitalId(row: OwnDigitalId, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('ownDigitalId', row, expectedRevision);
  }
  async listOwnDigitalIds(projectId: string): Promise<OwnDigitalId[]> {
    return this.listRows<OwnDigitalId>('ownDigitalId', projectId);
  }

  async getAprsConfiguration(projectId: string, id: string): Promise<AprsConfiguration | null> {
    return this.getRow<AprsConfiguration>('aprsConfiguration', projectId, id);
  }
  async putAprsConfiguration(
    row: AprsConfiguration,
    expectedRevision: number | null,
  ): Promise<PutResult> {
    const existing = await this.listAprsConfigurations(row.projectId);
    for (const config of existing) {
      if (config.id !== row.id) {
        await this.deleteEntity(row.projectId, 'aprsConfiguration', config.id);
      }
    }
    return this.putRow('aprsConfiguration', row, expectedRevision);
  }
  async listAprsConfigurations(projectId: string): Promise<AprsConfiguration[]> {
    return this.listRows<AprsConfiguration>('aprsConfiguration', projectId);
  }

  async getSatellite(projectId: string, id: string): Promise<Satellite | null> {
    const row = await this.getRow<Satellite>('satellite', projectId, id);
    return row ? readSatelliteRow(row) : null;
  }
  async putSatellite(row: Satellite, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('satellite', row, expectedRevision);
  }
  async applySpacecraftEdit(edit: SpacecraftEdit) {
    const inverse = await commitSpacecraftEdit(await this.db(), edit);
    const { projectId } = edit.before;
    if (inverse) this.emit({ projectId, kind: 'project', id: projectId, op: 'put' });
    return inverse;
  }
  async putSatellitesBatch(puts: SatellitePut[]): Promise<BatchPutResult> {
    if (puts.length === 0) return { results: [] };

    const db = await this.db();
    const storeName = STORES.satellite;
    const results: BatchPutItemResult[] = new Array(puts.length);
    let anySuccess = false;
    const projectId = puts[0]!.row.projectId;
    const firstId = puts[0]!.row.id;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const os = tx.objectStore(storeName);

      for (let i = 0; i < puts.length; i++) {
        const { row, expectedRevision } = puts[i]!;
        const getReq = os.get([row.projectId, row.id]);
        getReq.onsuccess = () => {
          const stored = getReq.result as Satellite | undefined;
          if (expectedRevision !== null && stored?.revision !== expectedRevision) {
            results[i] = { ok: false, reason: 'revision_conflict' };
            return;
          }
          const revision = stored ? nextRevision(stored.revision) : row.revision;
          const updated = { ...row, revision, updatedAt: isoNow() };
          os.put(updated);
          results[i] = { ok: true, revision };
          anySuccess = true;
        };
        getReq.onerror = () => reject(getReq.error);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });

    if (anySuccess) {
      this.emit({ projectId, kind: 'satellite', id: firstId, op: 'put' });
    }
    return { results };
  }
  async listSatellites(projectId: string): Promise<Satellite[]> {
    const rows = await this.listRows<Satellite>('satellite', projectId);
    return rows.map(readSatelliteRow);
  }

  async getTrackingSettings(projectId: string, id: string): Promise<TrackingSettings | null> {
    return this.getRow<TrackingSettings>('trackingSettings', projectId, id);
  }
  async putTrackingSettings(
    row: TrackingSettings,
    expectedRevision: number | null,
  ): Promise<PutResult> {
    const existing = await this.listTrackingSettings(row.projectId);
    for (const settings of existing) {
      if (settings.id !== row.id) {
        await this.deleteEntity(row.projectId, 'trackingSettings', settings.id);
      }
    }
    return this.putRow('trackingSettings', row, expectedRevision);
  }
  async listTrackingSettings(projectId: string): Promise<TrackingSettings[]> {
    const db = await this.db();
    const storeName = STORES.trackingSettings;
    const tx = db.transaction(storeName, 'readonly');
    const index = tx.objectStore(storeName).index('byProject');
    return promisifyRequest<TrackingSettings[]>(index.getAll(projectId));
  }

  async getRadioBuild(projectId: string, id: string): Promise<RadioBuild | null> {
    const row = await this.getRow<RadioBuild>('radioBuild', projectId, id);
    return row ? readRadioBuildRow(row) : null;
  }
  async putRadioBuild(row: RadioBuild, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('radioBuild', readRadioBuildRow(row), expectedRevision);
  }
  async listRadioBuilds(projectId: string): Promise<RadioBuild[]> {
    const rows = await this.listRows<RadioBuild>('radioBuild', projectId);
    return rows.map(readRadioBuildRow);
  }

  async getEgressPath(projectId: string, id: string): Promise<EgressPath | null> {
    const row = await this.getRow<EgressPath>('egressPath', projectId, id);
    return row ? readEgressPathRow(row) : null;
  }
  async putEgressPath(row: EgressPath, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('egressPath', readEgressPathRow(row), expectedRevision);
  }
  async listEgressPaths(projectId: string): Promise<EgressPath[]> {
    const db = await this.db();
    const storeName = STORES.egressPath;
    const tx = db.transaction(storeName, 'readonly');
    const index = tx.objectStore(storeName).index('byProject');
    const rows = await promisifyRequest<EgressPath[]>(index.getAll(projectId));
    return rows.map(readEgressPathRow).sort((a, b) => (a.label ?? '').localeCompare(b.label ?? ''));
  }
  async listEgressPathsForBuild(projectId: string, radioBuildId: string): Promise<EgressPath[]> {
    const db = await this.db();
    const storeName = STORES.egressPath;
    const tx = db.transaction(storeName, 'readonly');
    const index = tx.objectStore(storeName).index('byRadioBuild');
    const rows = await promisifyRequest<EgressPath[]>(index.getAll([projectId, radioBuildId]));
    return rows.map(readEgressPathRow).sort((a, b) => (a.label ?? '').localeCompare(b.label ?? ''));
  }

  async deleteEntity(projectId: string, kind: EntityKind, id: string): Promise<void> {
    if (kind === 'project') {
      await this.deleteAllProjectRows(projectId);
      this.emit({ projectId, kind, id, op: 'delete' });
      return;
    }
    const db = await this.db();
    const storeName = STORES[kind];
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete([projectId, id]);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    this.emit({ projectId, kind, id, op: 'delete' });
  }

  async loadProjectSeed(projectId: string): Promise<ProjectSeed | null> {
    const meta = await this.loadProjectMeta(projectId);
    if (!meta) return null;
    const [
      channels,
      zones,
      talkGroups,
      digitalContacts,
      analogContacts,
      rxGroupLists,
      scanLists,
      ownDigitalIds,
      aprsConfigurations,
      satellites,
      trackingSettings,
      radioBuilds,
      egressPaths,
    ] = await Promise.all([
      this.listChannels(projectId),
      this.listZones(projectId),
      this.listTalkGroups(projectId),
      this.listDigitalContacts(projectId),
      this.listAnalogContacts(projectId),
      this.listRxGroupLists(projectId),
      this.listScanLists(projectId),
      this.listOwnDigitalIds(projectId),
      this.listAprsConfigurations(projectId),
      this.listSatellites(projectId),
      this.listTrackingSettings(projectId),
      this.listRadioBuilds(projectId),
      this.listEgressPaths(projectId),
    ]);
    return {
      meta,
      channels,
      zones,
      talkGroups,
      digitalContacts,
      analogContacts,
      rxGroupLists,
      scanLists,
      ownDigitalIds,
      aprsConfigurations,
      satellites,
      trackingSettings,
      radioBuilds,
      egressPaths,
    };
  }

  async replaceProject(projectId: string, seed: ProjectSeed): Promise<void> {
    assertSeedProjectId(projectId, seed);
    const db = await this.db();
    const writes: { kind: EntityKind; rows: PersistableRow[] }[] = [
      { kind: 'project', rows: [seed.meta] },
      { kind: 'channel', rows: seed.channels ?? [] },
      { kind: 'zone', rows: seed.zones ?? [] },
      { kind: 'talkGroup', rows: seed.talkGroups ?? [] },
      { kind: 'digitalContact', rows: seed.digitalContacts ?? [] },
      { kind: 'analogContact', rows: seed.analogContacts ?? [] },
      { kind: 'rxGroupList', rows: seed.rxGroupLists ?? [] },
      { kind: 'scanList', rows: seed.scanLists ?? [] },
      { kind: 'ownDigitalId', rows: seed.ownDigitalIds ?? [] },
      { kind: 'aprsConfiguration', rows: seed.aprsConfigurations ?? [] },
      { kind: 'satellite', rows: seed.satellites ?? [] },
      { kind: 'trackingSettings', rows: seed.trackingSettings ?? [] },
      { kind: 'radioBuild', rows: seed.radioBuilds ?? [] },
      { kind: 'egressPath', rows: (seed.egressPaths ?? []).map(readEgressPathRow) },
    ];
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAMES, 'readwrite');
      let pendingStores = STORE_NAMES.length;
      let putsScheduled = false;

      const schedulePuts = () => {
        if (putsScheduled) return;
        putsScheduled = true;
        for (const { kind, rows } of writes) {
          const os = tx.objectStore(STORES[kind]);
          for (const row of rows) os.put(row);
        }
      };

      const onStoreDone = () => {
        pendingStores -= 1;
        if (pendingStores === 0) schedulePuts();
      };

      for (const storeName of STORE_NAMES) {
        const os = tx.objectStore(storeName);
        const req = os.index('byProject').openKeyCursor(IDBKeyRange.only(projectId));
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            os.delete(cursor.primaryKey);
            cursor.continue();
          } else {
            onStoreDone();
          }
        };
        req.onerror = () => reject(req.error);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    this.emit({ projectId, kind: 'project', id: seed.meta.id, op: 'put' });
  }

  async seedProject(seed: ProjectSeed): Promise<void> {
    const db = await this.db();
    const { meta } = seed;
    const writes: { kind: EntityKind; rows: PersistableRow[] }[] = [
      { kind: 'project', rows: [meta] },
      { kind: 'channel', rows: seed.channels ?? [] },
      { kind: 'zone', rows: seed.zones ?? [] },
      { kind: 'talkGroup', rows: seed.talkGroups ?? [] },
      { kind: 'digitalContact', rows: seed.digitalContacts ?? [] },
      { kind: 'analogContact', rows: seed.analogContacts ?? [] },
      { kind: 'rxGroupList', rows: seed.rxGroupLists ?? [] },
      { kind: 'scanList', rows: seed.scanLists ?? [] },
      { kind: 'ownDigitalId', rows: seed.ownDigitalIds ?? [] },
      { kind: 'aprsConfiguration', rows: seed.aprsConfigurations ?? [] },
      { kind: 'satellite', rows: seed.satellites ?? [] },
      { kind: 'trackingSettings', rows: seed.trackingSettings ?? [] },
      { kind: 'radioBuild', rows: seed.radioBuilds ?? [] },
      { kind: 'egressPath', rows: (seed.egressPaths ?? []).map(readEgressPathRow) },
    ];
    const storeNames = writes.map((w) => STORES[w.kind]);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      for (const { kind, rows } of writes) {
        const os = tx.objectStore(STORES[kind]);
        for (const row of rows) os.put(row);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    this.emit({ projectId: meta.projectId, kind: 'project', id: meta.id, op: 'put' });
  }

  async runWithoutNotifications<T>(fn: () => Promise<T>): Promise<T> {
    this.notificationDepth += 1;
    try {
      return await fn();
    } finally {
      this.notificationDepth -= 1;
      if (this.notificationDepth === 0) {
        if (this.suppressedProjectId) {
          const projectId = this.suppressedProjectId;
          this.suppressedProjectId = null;
          this.emitImmediate({ projectId, kind: 'project', id: projectId, op: 'put' });
        }
        if (this.suppressedDirectoryChange) {
          const change = this.suppressedDirectoryChange;
          this.suppressedDirectoryChange = null;
          this.emitDirectoryImmediate(change);
        }
      }
    }
  }

  subscribe(listener: PersistenceListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeDirectory(listener: DirectoryPersistenceListener): () => void {
    this.directoryListeners.add(listener);
    return () => {
      this.directoryListeners.delete(listener);
    };
  }

  /** Release the BroadcastChannel. Mainly for tests / teardown. */
  close(): void {
    this.openDb?.close();
    this.openDb = null;
    this.channel?.close();
    this.directoryChannel?.close();
  }

  private async getRow<T>(kind: EntityKind, projectId: string, id: string): Promise<T | null> {
    const db = await this.db();
    const storeName = STORES[kind];
    const tx = db.transaction(storeName, 'readonly');
    const row = await promisifyRequest<T | undefined>(
      tx.objectStore(storeName).get([projectId, id]),
    );
    return row ?? null;
  }

  private async listRows<T extends { name?: string }>(
    kind: EntityKind,
    projectId: string,
  ): Promise<T[]> {
    const db = await this.db();
    const storeName = STORES[kind];
    const tx = db.transaction(storeName, 'readonly');
    const index = tx.objectStore(storeName).index('byProject');
    const rows = await promisifyRequest<T[]>(index.getAll(projectId));
    return rows.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  }

  private async putRow<T extends PersistableRow>(
    kind: EntityKind,
    row: T,
    expectedRevision: number | null,
  ): Promise<PutResult> {
    const db = await this.db();
    const storeName = STORES[kind];
    const result = await new Promise<PutResult>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const os = tx.objectStore(storeName);
      const getReq = os.get([row.projectId, row.id]);
      let outcome: PutResult = { ok: false, reason: 'not_found' };
      getReq.onsuccess = () => {
        const stored = getReq.result as T | undefined;
        if (kind === 'satellite' && !stored && expectedRevision !== null) {
          outcome = { ok: false, reason: 'not_found' };
          return;
        }
        if (stored && expectedRevision !== null && stored.revision !== expectedRevision) {
          outcome = { ok: false, reason: 'revision_conflict' };
          return; // skip write; transaction completes without change
        }
        const revision = stored ? nextRevision(stored.revision) : row.revision;
        const updated = { ...row, revision, updatedAt: isoNow() };
        os.put(updated);
        outcome = { ok: true, revision };
      };
      tx.oncomplete = () => resolve(outcome);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    if (result.ok) {
      this.emit({ projectId: row.projectId, kind, id: row.id, op: 'put' });
    }
    return result;
  }

  private async deleteAllProjectRows(projectId: string): Promise<void> {
    const db = await this.db();
    const directoryStore = DIRECTORY_STORES.digitalIdDirectory;
    let deletedDirectoryRows = 0;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([...STORE_NAMES, directoryStore], 'readwrite');

      for (const storeName of STORE_NAMES) {
        const os = tx.objectStore(storeName);
        const req = os.index('byProject').openKeyCursor(IDBKeyRange.only(projectId));
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            os.delete(cursor.primaryKey);
            cursor.continue();
          }
        };
        req.onerror = () => reject(req.error);
      }

      // The directory is outside the project seed but belongs to the project.
      deleteDirectoryPartition(tx.objectStore(directoryStore), projectId, (count) => {
        deletedDirectoryRows = count;
      });

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    if (deletedDirectoryRows > 0) {
      this.emitDirectory({ projectId, digitalId: 0, op: 'delete' });
    }
  }

  private emit(change: PersistenceChange): void {
    if (this.notificationDepth > 0) {
      this.suppressedProjectId = change.projectId;
      return;
    }
    this.emitImmediate(change);
  }

  private emitImmediate(change: PersistenceChange): void {
    this.notifyLocal(change);
    this.channel?.postMessage(change);
  }

  private notifyLocal(change: PersistenceChange): void {
    for (const listener of this.listeners) {
      listener(change);
    }
  }

  private emitDirectory(change: DirectoryPersistenceChange): void {
    if (this.notificationDepth > 0) {
      this.suppressedDirectoryChange = change;
      return;
    }
    this.emitDirectoryImmediate(change);
  }

  private emitDirectoryImmediate(change: DirectoryPersistenceChange): void {
    this.notifyDirectoryLocal(change);
    this.directoryChannel?.postMessage(change);
  }

  private notifyDirectoryLocal(change: DirectoryPersistenceChange): void {
    for (const listener of this.directoryListeners) {
      listener(change);
    }
  }
}

/** Convenience factory mirroring a future async-open API. */
export function openProjectPersistence(dbName?: string): IndexedDbProjectPersistence {
  return new IndexedDbProjectPersistence(dbName);
}
