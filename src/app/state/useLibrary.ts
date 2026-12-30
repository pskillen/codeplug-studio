import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Library } from '@core/models/library.ts';
import { emptyLibrary } from '@core/domain/factories.ts';
import type { LibraryEntityKind } from '@integrations/persistence/index.ts';
import {
  LibraryService,
  type DeleteAllDigitalContactsResult,
  type DeleteOutcome,
} from './libraryService.ts';
import { persistence } from './persistence.ts';
import { useProjects } from './useProjects.ts';

export interface UseLibraryResult {
  projectId: string | null;
  library: Library;
  loading: boolean;
  reload: () => Promise<void>;
  deleteEntity: (kind: LibraryEntityKind, id: string) => Promise<DeleteOutcome>;
  deleteAllDigitalContacts: () => Promise<DeleteAllDigitalContactsResult>;
  /** Make a Digital ID the default for its protocol. */
  setDefaultOwnDigitalId: (id: string) => Promise<void>;
}

export function useLibrary(): UseLibraryResult {
  const { activeProjectId, trackingStore: store = persistence } = useProjects();
  const service = useMemo(() => new LibraryService(store), [store]);

  const [library, setLibrary] = useState<Library>(emptyLibrary());
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!activeProjectId) {
      setLibrary(emptyLibrary());
      return;
    }
    setLibrary(await service.loadLibrary(activeProjectId));
  }, [activeProjectId, service]);

  useEffect(() => {
    let cancelled = false;
    const initialLoad = async () => {
      if (!activeProjectId) {
        setLibrary(emptyLibrary());
        setLoading(false);
        return;
      }
      setLoading(true);
      const lib = await service.loadLibrary(activeProjectId);
      if (!cancelled) {
        setLibrary(lib);
        setLoading(false);
      }
    };
    void initialLoad();
    // Refresh when any row for the active project changes (this tab or another).
    const unsubscribe = store.subscribe((change) => {
      if (!cancelled && change.projectId === activeProjectId) {
        void reload();
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [activeProjectId, reload, service, store]);

  const deleteEntity = useCallback(
    async (kind: LibraryEntityKind, id: string): Promise<DeleteOutcome> => {
      if (!activeProjectId) return { ok: true };
      const outcome = await service.deleteWithIntegrity(activeProjectId, kind, id);
      if (outcome.ok) await reload();
      return outcome;
    },
    [activeProjectId, reload, service],
  );

  const deleteAllDigitalContacts =
    useCallback(async (): Promise<DeleteAllDigitalContactsResult> => {
      if (!activeProjectId) {
        return {
          deletedCount: 0,
          clearedChannelRefs: 0,
          clearedRxMembers: 0,
          prunedBuildOverrides: 0,
        };
      }
      const outcome = await service.deleteAllDigitalContacts(activeProjectId);
      await reload();
      return outcome;
    }, [activeProjectId, reload, service]);

  const setDefaultOwnDigitalId = useCallback(
    async (id: string): Promise<void> => {
      if (!activeProjectId) return;
      await service.setDefaultOwnDigitalId(activeProjectId, id);
      await reload();
    },
    [activeProjectId, reload, service],
  );

  return useMemo(
    () => ({
      projectId: activeProjectId,
      library,
      loading,
      reload,
      deleteEntity,
      deleteAllDigitalContacts,
      setDefaultOwnDigitalId,
    }),
    [
      activeProjectId,
      library,
      loading,
      reload,
      deleteEntity,
      deleteAllDigitalContacts,
      setDefaultOwnDigitalId,
    ],
  );
}
