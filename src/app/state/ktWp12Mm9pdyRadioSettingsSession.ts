/**
 * QYT KT-WP12 (MM9PDY firmware): each build's own radio settings.
 *
 * A build has a full set or none. The set, and what was read from a radio, live in memory until the page is
 * refreshed. They are never written to the build, IndexedDB, localStorage or YAML.
 */
import { useSyncExternalStore } from 'react';
import type { RadioSettings } from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import type { CalibrationCheck } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/calibrationCheck.ts';

/** What a radio had when the settings page read it. */
export interface KtWp12Mm9pdySettingsRead {
  readonly readAt: number;
  readonly firmware?: string;
  readonly settings: RadioSettings;
  /** What it holds that Studio doesn't know, one line each. */
  readonly unknown: readonly string[];
  /** How the radio's calibration check stood then. */
  readonly calibration: CalibrationCheck;
}

export interface KtWp12Mm9pdyRadioSettingsState {
  /** `null`: the build has none, so a load keeps the radio's own. */
  readonly settings: RadioSettings | null;
  /** Goes up when the whole set is replaced, so fields being typed in start again. */
  readonly revision: number;
  readonly read?: KtWp12Mm9pdySettingsRead;
}

const EMPTY: KtWp12Mm9pdyRadioSettingsState = { settings: null, revision: 0 };
const states = new Map<string, KtWp12Mm9pdyRadioSettingsState>();
const listeners = new Set<() => void>();

function update(
  buildId: string,
  fn: (s: KtWp12Mm9pdyRadioSettingsState) => KtWp12Mm9pdyRadioSettingsState,
): void {
  const now = get(buildId);
  const next = fn(now);
  if (next === now) return;
  states.set(buildId, next);
  for (const l of listeners) l();
}
const get = (buildId: string) => states.get(buildId) ?? EMPTY;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The settings a load of this build sends, or `undefined` for a build that has none. */
export const ktWp12Mm9pdySettingsForWrite = (buildId: string): RadioSettings | undefined =>
  get(buildId).settings ?? undefined;

/** Give the build this whole set, or `null` for none. */
export function replaceSettings(buildId: string, settings: RadioSettings | null): void {
  update(buildId, (s) => ({ ...s, settings, revision: s.revision + 1 }));
}

/**
 * Change some of the build's settings. Nothing happens for a build that has none, or whose set was replaced since
 * `revision`: a field saves what was typed as it goes away, and that belongs to the set it was typed in.
 */
export function editSettings(
  buildId: string,
  revision: number,
  change: (s: RadioSettings) => RadioSettings,
): void {
  update(buildId, (s) =>
    s.settings && s.revision === revision ? { ...s, settings: change(s.settings) } : s,
  );
}

/** Keep what a radio had beside the build's settings. It changes none of them. */
export function setRead(buildId: string, read: KtWp12Mm9pdySettingsRead): void {
  update(buildId, (s) => ({ ...s, read }));
}

export function clearKtWp12Mm9pdyRadioSettings(): void {
  states.clear();
  for (const l of listeners) l();
}

export function useKtWp12Mm9pdyRadioSettings(buildId: string): KtWp12Mm9pdyRadioSettingsState {
  return useSyncExternalStore(
    subscribe,
    () => get(buildId),
    () => EMPTY,
  );
}
