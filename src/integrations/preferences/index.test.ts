import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadActiveProjectId,
  loadMaidenheadGridMode,
  loadMapboxToken,
  MAIDENHEAD_GRID_KEY,
  saveActiveProjectId,
  saveMaidenheadGridMode,
  saveMapboxToken,
} from './index.ts';

function createLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', createLocalStorageMock());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('active project preference', () => {
  it('returns null when nothing is stored', () => {
    expect(loadActiveProjectId()).toBeNull();
  });

  it('round-trips a project id', () => {
    saveActiveProjectId('project-123');
    expect(loadActiveProjectId()).toBe('project-123');
  });

  it('clears the stored id when given null', () => {
    saveActiveProjectId('project-123');
    saveActiveProjectId(null);
    expect(loadActiveProjectId()).toBeNull();
  });
});

describe('Maidenhead grid preference', () => {
  it('defaults to six characters without a saved preference', () => {
    expect(loadMaidenheadGridMode()).toBe('6');
  });

  it.each(['off', '4', '6'] as const)('retains an explicit %s choice', (mode) => {
    saveMaidenheadGridMode(mode);
    expect(loadMaidenheadGridMode()).toBe(mode);
  });

  it('falls back to six characters when storage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadMaidenheadGridMode()).toBe('6');
  });

  it('still treats the old eight-character option as six', () => {
    localStorage.setItem(MAIDENHEAD_GRID_KEY, '8');
    expect(loadMaidenheadGridMode()).toBe('6');
  });
});

describe('mapbox token preference', () => {
  it('returns empty string when nothing is stored', () => {
    expect(loadMapboxToken()).toBe('');
  });

  it('round-trips a token', () => {
    saveMapboxToken('pk.test-token');
    expect(loadMapboxToken()).toBe('pk.test-token');
  });

  it('clears the token when given empty string', () => {
    saveMapboxToken('pk.test-token');
    saveMapboxToken('');
    expect(loadMapboxToken()).toBe('');
  });
});
