import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useProjects } from './useProjects.ts';

vi.mock('./persistence.ts', () => ({
  persistence: {
    listProjects: () => Promise.reject(new Error('IndexedDB open failed')),
    getStorageStatus: () => 'ok',
    onStorageStatus: () => () => {},
  },
}));

const { default: ProjectProvider } = await import('./ProjectProvider.tsx');

function Probe() {
  const { storageError, loading } = useProjects();
  return <p>{loading ? 'loading' : (storageError ?? 'no error')}</p>;
}

describe('ProjectProvider', () => {
  it('shows an error when the project list cannot be loaded', async () => {
    render(
      <ProjectProvider>
        <Probe />
      </ProjectProvider>,
    );
    await waitFor(() =>
      expect(screen.getByText(/Could not open your projects: IndexedDB open failed/)).toBeTruthy(),
    );
  });
});
