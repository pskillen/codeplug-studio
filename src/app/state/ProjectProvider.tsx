import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { ProjectMeta } from '@core/models/project.ts';
import { loadActiveProjectId, saveActiveProjectId } from '@integrations/preferences/index.ts';
import { ProjectContext, type ProjectContextValue } from './ProjectContext.ts';
import {
  STORAGE_BLOCKED_MESSAGE,
  STORAGE_OUTDATED_MESSAGE,
  type StorageStatus,
} from '@integrations/persistence/indexedDb.ts';
import { persistence } from './persistence.ts';
import { ProjectStore } from './projectStore.ts';

interface ProjectProviderProps {
  children: ReactNode;
}

export default function ProjectProvider({ children }: ProjectProviderProps) {
  // Lazily created once and kept stable across renders so in-memory project
  // state survives re-renders. A ref (not useMemo) guarantees it is never
  // recreated; callbacks read storeRef.current rather than depending on it.
  const storeRef = useRef<ProjectStore | null>(null);
  storeRef.current ??= new ProjectStore(persistence);

  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  // Restore the last active project from localStorage; reconciled against the
  // loaded project list below in case it was deleted elsewhere.
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() =>
    loadActiveProjectId(),
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const storageStatus = useSyncExternalStore<StorageStatus>(
    (listener) => persistence.onStorageStatus(listener),
    () => persistence.getStorageStatus(),
  );

  const refreshProjects = useCallback(async () => {
    setProjects(await storeRef.current!.list());
  }, []);

  useEffect(() => {
    let cancelled = false;
    void storeRef
      .current!.list()
      .then((list) => {
        if (cancelled) return;
        setLoadError(null);
        setProjects(list);
        // Drop a restored active id that no longer exists.
        setActiveProjectId((current) =>
          current && list.some((p) => p.projectId === current) ? current : null,
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // Never fall back silently to an empty project list: say why it is empty.
        setLoadError(
          `Could not open your projects: ${err instanceof Error ? err.message : String(err)}`,
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist the active-project selection so it survives reloads.
  useEffect(() => {
    saveActiveProjectId(activeProjectId);
  }, [activeProjectId]);

  const createProject = useCallback(
    async (name: string) => {
      const created = await storeRef.current!.create(name);
      await refreshProjects();
      setActiveProjectId(created.projectId);
      return created.projectId;
    },
    [refreshProjects],
  );

  const switchProject = useCallback((projectId: string) => {
    setActiveProjectId(projectId);
  }, []);

  const renameProject = useCallback(
    async (projectId: string, name: string) => {
      await storeRef.current!.rename(projectId, name);
      await refreshProjects();
    },
    [refreshProjects],
  );

  const deleteProject = useCallback(
    async (projectId: string) => {
      await storeRef.current!.delete(projectId);
      setActiveProjectId((current) => (current === projectId ? null : current));
      await refreshProjects();
    },
    [refreshProjects],
  );

  const value = useMemo<ProjectContextValue>(() => {
    const storageError =
      storageStatus === 'blocked'
        ? STORAGE_BLOCKED_MESSAGE
        : storageStatus === 'outdated'
          ? STORAGE_OUTDATED_MESSAGE
          : loadError;
    const activeProject = projects.find((p) => p.projectId === activeProjectId) ?? null;
    return {
      projects,
      activeProjectId,
      activeProject,
      loading,
      storageError,
      createProject,
      switchProject,
      renameProject,
      deleteProject,
      refreshProjects,
    };
  }, [
    projects,
    activeProjectId,
    loading,
    loadError,
    storageStatus,
    createProject,
    switchProject,
    renameProject,
    deleteProject,
    refreshProjects,
  ]);

  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
}
