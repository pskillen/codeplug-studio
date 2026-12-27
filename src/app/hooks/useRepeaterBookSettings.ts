import { loadRepeaterBookToken, saveRepeaterBookToken } from '@integrations/preferences/index.ts';
import { useStoredCredential } from './useStoredCredential.ts';

/** RepeaterBook is paused: a token saved by an earlier version can only be removed. */
export function useRepeaterBookSettings() {
  const credential = useStoredCredential(loadRepeaterBookToken, saveRepeaterBookToken);

  return {
    hasToken: credential.hasSavedValue,
    clearToken: credential.clear,
  };
}
