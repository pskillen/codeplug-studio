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
  DigitalIdDirectoryPageQuery,
  DigitalIdDirectoryPageResult,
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
import {
  DIRECTORY_STREAM_BATCH_SIZE,
  hasDirectoryPageFilters,
  matchesDirectoryFilters,
  normalizedDirectoryFilterQuery,
  queryDigitalIdDirectoryPageInMemory,
  type DigitalIdDirectoryDeleteQuery,
} from './digitalIdDirectoryQuery.ts';
import { assertSeedProjectId } from './projectSeed.ts';
import { readChannelRow } from './channelRow.ts';
import { readEgressPathRow } from './egressPathRow.ts';
import { readRadioBuildRow } from './radioBuildRow.ts';

type RowMap<T extends { id: string; projectId: string }> = Map<string, T>;

function rowKey(projectId: string, id: string): string {
  return `${projectId}:${id}`;
}

function directoryRowKey(projectId: string, digitalId: number): string {
  return `${projectId}:${digitalId}`;
}

function checkRevision<T extends { revision: number }>(
  stored: T | undefined,
  expectedRevision: number | null,
): PutResult | null {
  if (stored && expectedRevision !== null && stored.revision !== expectedRevision) {
    return { ok: false, reason: 'revision_conflict' };
  }
  return null;
}

export class InMemoryProjectPersistence implements ProjectPersistence {
  private projects: RowMap<ProjectMeta> = new Map();
  private channels: RowMap<Channel> = new Map();
  private zones: RowMap<Zone> = new Map();
  private talkGroups: RowMap<TalkGroup> = new Map();
  private digitalContacts: RowMap<DigitalContact> = new Map();
  private analogContacts: RowMap<AnalogContact> = new Map();
  private rxGroupLists: RowMap<RxGroupList> = new Map();
  private scanLists: RowMap<ScanList> = new Map();
  private ownDigitalIds: RowMap<OwnDigitalId> = new Map();
  private aprsConfigurations: RowMap<AprsConfiguration> = new Map();
  private satellites: RowMap<Satellite> = new Map();
  private trackingSettings: RowMap<TrackingSettings> = new Map();
  private radioBuilds: RowMap<RadioBuild> = new Map();
  private egressPaths: RowMap<EgressPath> = new Map();
  private digitalIdDirectory: Map<string, DigitalIdDirectoryEntry> = new Map();
  /** Per-project Digital IDs, sorted lazily on read: batch reads never sort per call. */
  private directoryIdIndex: Map<string, { ids: number[]; sorted: boolean }> = new Map();
  private listeners = new Set<PersistenceListener>();
  private directoryListeners = new Set<DirectoryPersistenceListener>();
  private notificationDepth = 0;
  private suppressedProjectId: string | null = null;
  private suppressedDirectoryChange: DirectoryPersistenceChange | null = null;

  async listProjects(): Promise<ProjectMeta[]> {
    return [...this.projects.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  async loadProjectMeta(projectId: string): Promise<ProjectMeta | null> {
    return this.projects.get(rowKey(projectId, projectId)) ?? null;
  }

  async putProjectMeta(row: ProjectMeta, expectedRevision: number | null): Promise<PutResult> {
    const key = rowKey(row.projectId, row.id);
    const stored = this.projects.get(key);
    const conflict = checkRevision(stored, expectedRevision);
    if (conflict) return conflict;
    const updated: ProjectMeta = {
      ...row,
      revision: stored ? nextRevision(stored.revision) : row.revision,
      updatedAt: isoNow(),
    };
    this.projects.set(key, updated);
    this.emit({ projectId: row.projectId, kind: 'project', id: row.id, op: 'put' });
    return { ok: true, revision: updated.revision };
  }

  async getChannel(projectId: string, id: string): Promise<Channel | null> {
    const row = this.channels.get(rowKey(projectId, id));
    return row ? readChannelRow(row) : null;
  }

  async putChannel(row: Channel, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('channel', this.channels, row, expectedRevision);
  }

  async listChannels(projectId: string): Promise<Channel[]> {
    return this.listRows(this.channels, projectId).map(readChannelRow);
  }

  async getZone(projectId: string, id: string): Promise<Zone | null> {
    return this.zones.get(rowKey(projectId, id)) ?? null;
  }

  async putZone(row: Zone, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('zone', this.zones, row, expectedRevision);
  }

  async listZones(projectId: string): Promise<Zone[]> {
    return this.listRows(this.zones, projectId);
  }

  async getTalkGroup(projectId: string, id: string): Promise<TalkGroup | null> {
    return this.talkGroups.get(rowKey(projectId, id)) ?? null;
  }

  async putTalkGroup(row: TalkGroup, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('talkGroup', this.talkGroups, row, expectedRevision);
  }

  async listTalkGroups(projectId: string): Promise<TalkGroup[]> {
    return this.listRows(this.talkGroups, projectId);
  }

  async getDigitalContact(projectId: string, id: string): Promise<DigitalContact | null> {
    return this.digitalContacts.get(rowKey(projectId, id)) ?? null;
  }

  async putDigitalContact(
    row: DigitalContact,
    expectedRevision: number | null,
  ): Promise<PutResult> {
    return this.putRow('digitalContact', this.digitalContacts, row, expectedRevision);
  }

  async putDigitalContactsBatch(puts: DigitalContactPut[]): Promise<BatchPutResult> {
    const results: BatchPutItemResult[] = [];
    let anySuccess = false;
    let projectId: string | null = null;
    let firstId: string | null = null;

    for (const put of puts) {
      const outcome = this.putRow(
        'digitalContact',
        this.digitalContacts,
        put.row,
        put.expectedRevision,
        { suppressEmit: true },
      );
      results.push(outcome);
      if (outcome.ok) {
        anySuccess = true;
        projectId ??= put.row.projectId;
        firstId ??= put.row.id;
      }
    }

    if (anySuccess && projectId && firstId) {
      this.emit({ projectId, kind: 'digitalContact', id: firstId, op: 'put' });
    }
    return { results };
  }

  async deleteDigitalContactsForProject(projectId: string): Promise<{ deletedCount: number }> {
    let deletedCount = 0;
    for (const [key, row] of [...this.digitalContacts.entries()]) {
      if (row.projectId === projectId) {
        this.digitalContacts.delete(key);
        deletedCount += 1;
      }
    }
    if (deletedCount > 0) {
      this.emit({ projectId, kind: 'digitalContact', id: projectId, op: 'delete' });
    }
    return { deletedCount };
  }

  async listDigitalContacts(projectId: string): Promise<DigitalContact[]> {
    return this.listRows(this.digitalContacts, projectId);
  }

  async putDigitalIdDirectoryEntriesBatch(
    entries: readonly DigitalIdDirectoryEntry[],
  ): Promise<{ written: number }> {
    if (entries.length === 0) return { written: 0 };

    for (const entry of entries) {
      const key = directoryRowKey(entry.projectId, entry.digitalId);
      const isNew = !this.digitalIdDirectory.has(key);
      this.digitalIdDirectory.set(key, { ...entry });
      const index = this.directoryIdIndex.get(entry.projectId);
      if (isNew && index) {
        index.ids.push(entry.digitalId);
        index.sorted = false;
      }
    }
    const first = entries[0]!;
    this.emitDirectory({ projectId: first.projectId, digitalId: first.digitalId, op: 'put' });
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
    const ids = this.sortedDirectoryIds(projectId);
    let lo = 0;
    if (options.afterDigitalId !== undefined) {
      let hi = ids.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (ids[mid]! <= options.afterDigitalId) lo = mid + 1;
        else hi = mid;
      }
    }
    const rows: DigitalIdDirectoryEntry[] = [];
    for (let i = lo; i < ids.length && rows.length < options.limit; i++) {
      const row = this.digitalIdDirectory.get(directoryRowKey(projectId, ids[i]!));
      if (row) rows.push({ ...row });
    }
    return rows;
  }

  async queryDigitalIdDirectoryPage(
    args: DigitalIdDirectoryPageQuery,
  ): Promise<DigitalIdDirectoryPageResult> {
    return queryDigitalIdDirectoryPageInMemory(this.digitalIdDirectory.values(), args);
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
    return this.digitalIdDirectory.get(directoryRowKey(projectId, digitalId)) ?? null;
  }

  async getDigitalIdDirectoryEntriesByIds(
    projectId: string,
    digitalIds: readonly number[],
  ): Promise<DigitalIdDirectoryEntry[]> {
    const rows: DigitalIdDirectoryEntry[] = [];
    for (const digitalId of digitalIds) {
      const row = this.digitalIdDirectory.get(directoryRowKey(projectId, digitalId));
      if (row) rows.push({ ...row });
    }
    return rows;
  }

  async deleteDigitalIdDirectoryForProject(projectId: string): Promise<{ deletedCount: number }> {
    let deletedCount = 0;
    for (const [key, row] of [...this.digitalIdDirectory.entries()]) {
      if (row.projectId === projectId) {
        this.digitalIdDirectory.delete(key);
        deletedCount += 1;
      }
    }
    this.directoryIdIndex.delete(projectId);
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

    const filterQuery = normalizedDirectoryFilterQuery(query);
    let deletedCount = 0;
    for (const [key, row] of [...this.digitalIdDirectory.entries()]) {
      if (row.projectId === query.projectId && matchesDirectoryFilters(row, filterQuery)) {
        this.digitalIdDirectory.delete(key);
        deletedCount += 1;
      }
    }
    this.directoryIdIndex.delete(query.projectId);
    if (deletedCount > 0) {
      this.emitDirectory({ projectId: query.projectId, digitalId: 0, op: 'delete' });
    }
    return { deletedCount };
  }

  async countDigitalIdDirectoryEntries(projectId: string): Promise<number> {
    let count = 0;
    for (const row of this.digitalIdDirectory.values()) {
      if (row.projectId === projectId) count += 1;
    }
    return count;
  }

  async getAnalogContact(projectId: string, id: string): Promise<AnalogContact | null> {
    return this.analogContacts.get(rowKey(projectId, id)) ?? null;
  }

  async putAnalogContact(row: AnalogContact, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('analogContact', this.analogContacts, row, expectedRevision);
  }

  async listAnalogContacts(projectId: string): Promise<AnalogContact[]> {
    return this.listRows(this.analogContacts, projectId);
  }

  async getRxGroupList(projectId: string, id: string): Promise<RxGroupList | null> {
    return this.rxGroupLists.get(rowKey(projectId, id)) ?? null;
  }

  async putRxGroupList(row: RxGroupList, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('rxGroupList', this.rxGroupLists, row, expectedRevision);
  }

  async listRxGroupLists(projectId: string): Promise<RxGroupList[]> {
    return this.listRows(this.rxGroupLists, projectId);
  }

  async getScanList(projectId: string, id: string): Promise<ScanList | null> {
    return this.scanLists.get(rowKey(projectId, id)) ?? null;
  }

  async putScanList(row: ScanList, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('scanList', this.scanLists, row, expectedRevision);
  }

  async listScanLists(projectId: string): Promise<ScanList[]> {
    return this.listRows(this.scanLists, projectId);
  }

  async getOwnDigitalId(projectId: string, id: string): Promise<OwnDigitalId | null> {
    return this.ownDigitalIds.get(rowKey(projectId, id)) ?? null;
  }

  async putOwnDigitalId(row: OwnDigitalId, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('ownDigitalId', this.ownDigitalIds, row, expectedRevision);
  }

  async listOwnDigitalIds(projectId: string): Promise<OwnDigitalId[]> {
    return this.listRows(this.ownDigitalIds, projectId);
  }

  async getAprsConfiguration(projectId: string, id: string): Promise<AprsConfiguration | null> {
    return this.aprsConfigurations.get(rowKey(projectId, id)) ?? null;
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
    return this.putRow('aprsConfiguration', this.aprsConfigurations, row, expectedRevision);
  }

  async listAprsConfigurations(projectId: string): Promise<AprsConfiguration[]> {
    return this.listRows(this.aprsConfigurations, projectId);
  }

  async getSatellite(projectId: string, id: string): Promise<Satellite | null> {
    return this.satellites.get(rowKey(projectId, id)) ?? null;
  }

  async putSatellite(row: Satellite, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('satellite', this.satellites, row, expectedRevision);
  }

  async putSatellitesBatch(puts: SatellitePut[]): Promise<BatchPutResult> {
    const results: BatchPutItemResult[] = [];
    let anySuccess = false;
    let projectId: string | null = null;
    let firstId: string | null = null;

    for (const put of puts) {
      const outcome = this.putRow('satellite', this.satellites, put.row, put.expectedRevision, {
        suppressEmit: true,
      });
      results.push(outcome);
      if (outcome.ok) {
        anySuccess = true;
        projectId ??= put.row.projectId;
        firstId ??= put.row.id;
      }
    }

    if (anySuccess && projectId && firstId) {
      this.emit({ projectId, kind: 'satellite', id: firstId, op: 'put' });
    }
    return { results };
  }

  async listSatellites(projectId: string): Promise<Satellite[]> {
    return this.listRows(this.satellites, projectId);
  }

  async getTrackingSettings(projectId: string, id: string): Promise<TrackingSettings | null> {
    return this.trackingSettings.get(rowKey(projectId, id)) ?? null;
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
    return this.putRow('trackingSettings', this.trackingSettings, row, expectedRevision);
  }

  async listTrackingSettings(projectId: string): Promise<TrackingSettings[]> {
    return this.listRows(this.trackingSettings, projectId);
  }

  async getRadioBuild(projectId: string, id: string): Promise<RadioBuild | null> {
    const row = this.radioBuilds.get(rowKey(projectId, id));
    return row ? readRadioBuildRow(row) : null;
  }

  async putRadioBuild(row: RadioBuild, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('radioBuild', this.radioBuilds, readRadioBuildRow(row), expectedRevision);
  }

  async listRadioBuilds(projectId: string): Promise<RadioBuild[]> {
    return this.listRows(this.radioBuilds, projectId).map(readRadioBuildRow);
  }

  async getEgressPath(projectId: string, id: string): Promise<EgressPath | null> {
    const row = this.egressPaths.get(rowKey(projectId, id));
    return row ? readEgressPathRow(row) : null;
  }

  async putEgressPath(row: EgressPath, expectedRevision: number | null): Promise<PutResult> {
    return this.putRow('egressPath', this.egressPaths, readEgressPathRow(row), expectedRevision);
  }

  async listEgressPaths(projectId: string): Promise<EgressPath[]> {
    return this.listRows(this.egressPaths, projectId).map(readEgressPathRow);
  }

  async listEgressPathsForBuild(projectId: string, radioBuildId: string): Promise<EgressPath[]> {
    return this.listRows(this.egressPaths, projectId)
      .filter((row) => row.radioBuildId === radioBuildId)
      .map(readEgressPathRow);
  }

  async deleteEntity(projectId: string, kind: EntityKind, id: string): Promise<void> {
    if (kind === 'project') {
      this.deleteAllProjectRows(projectId);
      // The directory is outside the seed (replaceProject keeps it) but goes with the project.
      await this.deleteDigitalIdDirectoryForProject(projectId);
      this.emit({ projectId, kind, id, op: 'delete' });
      return;
    }
    const map = this.mapForKind(kind);
    if (!map) return;
    map.delete(rowKey(projectId, id));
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
    this.deleteAllProjectRows(projectId);
    this.writeSeed(seed);
    this.emit({ projectId, kind: 'project', id: seed.meta.id, op: 'put' });
  }

  async seedProject(seed: ProjectSeed): Promise<void> {
    this.writeSeed(seed);
    this.emit({ projectId: seed.meta.projectId, kind: 'project', id: seed.meta.id, op: 'put' });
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

  private writeSeed(seed: ProjectSeed): void {
    const { meta } = seed;
    this.projects.set(rowKey(meta.projectId, meta.id), { ...meta });
    for (const row of seed.channels ?? []) {
      this.channels.set(rowKey(row.projectId, row.id), { ...row });
    }
    for (const row of seed.zones ?? []) {
      this.zones.set(rowKey(row.projectId, row.id), { ...row });
    }
    for (const row of seed.talkGroups ?? []) {
      this.talkGroups.set(rowKey(row.projectId, row.id), { ...row });
    }
    for (const row of seed.digitalContacts ?? []) {
      this.digitalContacts.set(rowKey(row.projectId, row.id), { ...row });
    }
    for (const row of seed.analogContacts ?? []) {
      this.analogContacts.set(rowKey(row.projectId, row.id), { ...row });
    }
    for (const row of seed.rxGroupLists ?? []) {
      this.rxGroupLists.set(rowKey(row.projectId, row.id), { ...row });
    }
    for (const row of seed.scanLists ?? []) {
      this.scanLists.set(rowKey(row.projectId, row.id), { ...row });
    }
    for (const row of seed.ownDigitalIds ?? []) {
      this.ownDigitalIds.set(rowKey(row.projectId, row.id), { ...row });
    }
    for (const row of seed.aprsConfigurations ?? []) {
      this.aprsConfigurations.set(rowKey(row.projectId, row.id), { ...row });
    }
    for (const row of seed.satellites ?? []) {
      this.satellites.set(rowKey(row.projectId, row.id), { ...row });
    }
    for (const row of seed.trackingSettings ?? []) {
      this.trackingSettings.set(rowKey(row.projectId, row.id), { ...row });
    }
    for (const row of seed.radioBuilds ?? []) {
      this.radioBuilds.set(rowKey(row.projectId, row.id), { ...row });
    }
    for (const row of seed.egressPaths ?? []) {
      this.egressPaths.set(rowKey(row.projectId, row.id), readEgressPathRow({ ...row }));
    }
  }

  private deleteAllProjectRows(projectId: string): void {
    for (const map of [
      this.projects,
      this.channels,
      this.zones,
      this.talkGroups,
      this.digitalContacts,
      this.analogContacts,
      this.rxGroupLists,
      this.scanLists,
      this.ownDigitalIds,
      this.aprsConfigurations,
      this.satellites,
      this.trackingSettings,
      this.radioBuilds,
      this.egressPaths,
    ]) {
      for (const [key, row] of [...map.entries()]) {
        if (row.projectId === projectId) {
          map.delete(key);
        }
      }
    }
  }

  private sortedDirectoryIds(projectId: string): number[] {
    let index = this.directoryIdIndex.get(projectId);
    if (!index) {
      const ids: number[] = [];
      for (const row of this.digitalIdDirectory.values()) {
        if (row.projectId === projectId) ids.push(row.digitalId);
      }
      index = { ids, sorted: false };
      this.directoryIdIndex.set(projectId, index);
    }
    if (!index.sorted) {
      index.ids.sort((a, b) => a - b);
      index.sorted = true;
    }
    return index.ids;
  }

  private emit(change: PersistenceChange): void {
    if (this.notificationDepth > 0) {
      this.suppressedProjectId = change.projectId;
      return;
    }
    this.emitImmediate(change);
  }

  private emitImmediate(change: PersistenceChange): void {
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
    for (const listener of this.directoryListeners) {
      listener(change);
    }
  }

  private listRows<T extends { id: string; projectId: string; name?: string }>(
    store: RowMap<T>,
    projectId: string,
  ): T[] {
    return [...store.values()]
      .filter((row) => row.projectId === projectId)
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  }

  private putRow<T extends { id: string; projectId: string; revision: number }>(
    kind: EntityKind,
    store: RowMap<T>,
    row: T,
    expectedRevision: number | null,
    options?: { suppressEmit?: boolean },
  ): PutResult {
    const key = rowKey(row.projectId, row.id);
    const stored = store.get(key);
    if (kind === 'satellite' && !stored && expectedRevision !== null)
      return { ok: false, reason: 'not_found' };
    const conflict = checkRevision(stored, expectedRevision);
    if (conflict) return conflict;
    const updated = {
      ...row,
      revision: stored ? nextRevision(stored.revision) : row.revision,
      updatedAt: isoNow(),
    } as T & { updatedAt: string };
    store.set(key, updated);
    if (!options?.suppressEmit) {
      this.emit({ projectId: row.projectId, kind, id: row.id, op: 'put' });
    }
    return { ok: true, revision: updated.revision };
  }

  private mapForKind(
    kind: EntityKind,
  ): RowMap<
    | Channel
    | Zone
    | TalkGroup
    | DigitalContact
    | AnalogContact
    | RxGroupList
    | ScanList
    | OwnDigitalId
    | AprsConfiguration
    | Satellite
    | TrackingSettings
    | RadioBuild
    | EgressPath
  > | null {
    switch (kind) {
      case 'channel':
        return this.channels;
      case 'zone':
        return this.zones;
      case 'talkGroup':
        return this.talkGroups;
      case 'digitalContact':
        return this.digitalContacts;
      case 'analogContact':
        return this.analogContacts;
      case 'rxGroupList':
        return this.rxGroupLists;
      case 'scanList':
        return this.scanLists;
      case 'ownDigitalId':
        return this.ownDigitalIds;
      case 'aprsConfiguration':
        return this.aprsConfigurations;
      case 'satellite':
        return this.satellites;
      case 'trackingSettings':
        return this.trackingSettings;
      case 'radioBuild':
        return this.radioBuilds;
      case 'egressPath':
        return this.egressPaths;
      case 'project':
        return null;
      default:
        return null;
    }
  }
}
