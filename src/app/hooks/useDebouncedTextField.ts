import { useCallback, useEffect, useRef, useState } from 'react';
import { LIST_NAME_FILTER_DEBOUNCE_MS } from '@integrations/listPrefs/index.ts';

/**
 * A text field that commits a moment after the last key, and at once on blur (`flush`) or when the field goes
 * away. The field starts from
 * `committed` and isn't changed by it afterwards: give the component a new `key` to load another value into it.
 */
export function useDebouncedTextField(
  committed: string,
  commit: (value: string) => void,
): { value: string; setValue: (value: string) => void; flush: () => void } {
  const [value, setDraft] = useState(committed);
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latestCommit = useRef(commit);
  useEffect(() => {
    latestCommit.current = commit;
  });
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const text = pending.current;
    pending.current = null;
    if (text !== null) latestCommit.current(text);
  }, []);
  useEffect(() => flush, [flush]);
  const setValue = useCallback(
    (text: string) => {
      setDraft(text);
      pending.current = text;
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, LIST_NAME_FILTER_DEBOUNCE_MS);
    },
    [flush],
  );
  return { value, setValue, flush };
}
