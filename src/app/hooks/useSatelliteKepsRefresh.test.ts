import { renderHook, act } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useSatelliteKepsRefresh } from './useSatelliteKepsRefresh.ts';
const state = vi.hoisted(() => ({
  activeProjectId: 'one',
  refreshProjects: vi.fn(),
  update: vi.fn(),
}));
vi.mock('../state/useProjects.ts', () => ({ useProjects: () => state }));
vi.mock('../state/persistence.ts', () => ({ persistence: {} }));
vi.mock('../services/satelliteKepsRefresh.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/satelliteKepsRefresh.ts')>()),
  refreshSatelliteKeps: state.update,
}));

it('reports errors, allows retry, coalesces clicks and scopes results to the active project', async () => {
  state.update
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({
      source: 'AMSAT',
      groups: { updated: [{ id: '1' }], older: [], missing: [], unchanged: [], failed: [] },
      warnings: [],
      error: null,
    });
  const { result, rerender } = renderHook(useSatelliteKepsRefresh);
  await act(async () => {
    await result.current.refresh();
  });
  expect(result.current.error).toBe('Offline');
  await act(async () => {
    await Promise.all([result.current.refresh(), result.current.refresh()]);
  });
  expect(state.update).toHaveBeenCalledTimes(2);
  expect(state.refreshProjects).toHaveBeenCalledOnce();
  expect(result.current).toMatchObject({
    refreshing: false,
    error: null,
    message: 'AMSAT · 1 updated',
  });
  act(() => result.current.dismiss());
  state.activeProjectId = 'two';
  rerender();
  expect(result.current.message).toBeNull();
  state.activeProjectId = 'one';
  rerender();
  expect(result.current.dismissed).toBe(true);
  expect(result.current.report?.source).toBe('AMSAT');
});
