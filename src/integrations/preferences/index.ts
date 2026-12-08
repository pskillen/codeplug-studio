/**
 * Browser-local UI preferences (not project/library data). Stored in
 * `localStorage` so the app layer never touches the storage API directly,
 * keeping `localStorage` access on the integrations side of the boundary.
 */

import type { MaidenheadGridMode } from '@core/domain/maidenheadGrid.ts';

export const ACTIVE_PROJECT_KEY = 'codeplug-studio:activeProjectId';
export const MAPBOX_TOKEN_KEY = 'codeplug-studio:mapboxToken';
export const OPENAIP_API_KEY = 'codeplug-studio:openaipApiKey';
export const REPEATERBOOK_TOKEN_KEY = 'codeplug-studio:repeaterbookToken';
export const MAIDENHEAD_GRID_KEY = 'codeplug-studio:maidenheadGrid';
export const RADIO_LINK_KEY = 'codeplug-studio:radioLink';
export const DISTANCE_UNIT_KEY = 'codeplug-studio:distanceUnit';
export const PREFERENCES_STORAGE_PREFIX = 'codeplug-studio:';

const MAIDENHEAD_GRID_MODES = new Set<MaidenheadGridMode>(['off', '4', '6']);

export function loadActiveProjectId(): string | null {
  try {
    return globalThis.localStorage?.getItem(ACTIVE_PROJECT_KEY) ?? null;
  } catch {
    // localStorage may be unavailable (private mode, disabled). Fail soft.
    return null;
  }
}

export function saveActiveProjectId(projectId: string | null): void {
  try {
    if (projectId) {
      globalThis.localStorage?.setItem(ACTIVE_PROJECT_KEY, projectId);
    } else {
      globalThis.localStorage?.removeItem(ACTIVE_PROJECT_KEY);
    }
  } catch {
    // Ignore write failures (quota, disabled storage).
  }
}

export function loadMapboxToken(): string {
  try {
    return globalThis.localStorage?.getItem(MAPBOX_TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveMapboxToken(token: string): void {
  try {
    const trimmed = token.trim();
    if (trimmed) {
      globalThis.localStorage?.setItem(MAPBOX_TOKEN_KEY, trimmed);
    } else {
      globalThis.localStorage?.removeItem(MAPBOX_TOKEN_KEY);
    }
  } catch {
    // Ignore write failures.
  }
}

export function loadOpenAipApiKey(): string {
  try {
    return globalThis.localStorage?.getItem(OPENAIP_API_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveOpenAipApiKey(apiKey: string): void {
  try {
    const trimmed = apiKey.trim();
    if (trimmed) {
      globalThis.localStorage?.setItem(OPENAIP_API_KEY, trimmed);
    } else {
      globalThis.localStorage?.removeItem(OPENAIP_API_KEY);
    }
  } catch {
    // Ignore write failures.
  }
}

export function loadRepeaterBookToken(): string {
  try {
    return globalThis.localStorage?.getItem(REPEATERBOOK_TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveRepeaterBookToken(token: string): void {
  try {
    const trimmed = token.trim();
    if (trimmed) {
      globalThis.localStorage?.setItem(REPEATERBOOK_TOKEN_KEY, trimmed);
    } else {
      globalThis.localStorage?.removeItem(REPEATERBOOK_TOKEN_KEY);
    }
  } catch {
    // Ignore write failures.
  }
}

export function loadMaidenheadGridMode(): MaidenheadGridMode {
  try {
    const raw = globalThis.localStorage?.getItem(MAIDENHEAD_GRID_KEY);
    if (raw === '8') return '6';
    if (raw && MAIDENHEAD_GRID_MODES.has(raw as MaidenheadGridMode)) {
      return raw as MaidenheadGridMode;
    }
  } catch {
    // localStorage may be unavailable.
  }
  return 'off';
}

export function saveMaidenheadGridMode(mode: MaidenheadGridMode): void {
  try {
    if (mode === 'off') {
      globalThis.localStorage?.removeItem(MAIDENHEAD_GRID_KEY);
    } else {
      globalThis.localStorage?.setItem(MAIDENHEAD_GRID_KEY, mode);
    }
  } catch {
    // Ignore write failures.
  }
}

export type DistanceUnitPreference = 'km' | 'mi';

/** Distance unit for the Field tools; defaults to miles (UK amateur convention). */
export function loadDistanceUnit(): DistanceUnitPreference {
  try {
    const raw = globalThis.localStorage?.getItem(DISTANCE_UNIT_KEY);
    if (raw === 'km' || raw === 'mi') return raw;
  } catch {
    // localStorage may be unavailable.
  }
  return 'mi';
}

export function saveDistanceUnit(unit: DistanceUnitPreference): void {
  try {
    globalThis.localStorage?.setItem(DISTANCE_UNIT_KEY, unit);
  } catch {
    // Ignore write failures.
  }
}

export type RadioLinkPreference = 'serial' | 'ble';

/** The Cable / Bluetooth choice the operator last made, or null when they never chose. */
export function loadRadioLinkPreference(): RadioLinkPreference | null {
  try {
    const raw = globalThis.localStorage?.getItem(RADIO_LINK_KEY);
    if (raw === 'serial' || raw === 'ble') return raw;
  } catch {
    // localStorage may be unavailable.
  }
  return null;
}

export function saveRadioLinkPreference(kind: RadioLinkPreference): void {
  try {
    globalThis.localStorage?.setItem(RADIO_LINK_KEY, kind);
  } catch {
    // Ignore write failures.
  }
}

export {
  ANALYTICS_CONSENT_KEY,
  ANALYTICS_CONSENT_VERSION,
  clearAnalyticsConsent,
  getAnalyticsConsent,
  isAnalyticsConsentAccepted,
  setAnalyticsConsent,
  subscribeAnalyticsConsent,
  type AnalyticsConsentChoice,
  type AnalyticsConsentState,
} from './analyticsConsent.ts';
