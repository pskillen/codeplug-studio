const KEY = 'codeplug-studio:trackingSource';

export function loadTrackingSource() {
  try {
    const source = globalThis.localStorage?.getItem(KEY);
    if (source === 'device' || source === 'library' || source?.startsWith('build:')) return source;
  } catch {
    /* Private storage may be unavailable. */
  }
  return null;
}

export function saveTrackingSource(value: string) {
  try {
    globalThis.localStorage?.setItem(KEY, value);
  } catch {
    /* Selection still works in this view. */
  }
}
