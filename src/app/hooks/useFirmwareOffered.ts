import { useCallback } from 'react';
import type { FirmwareOffered } from '@core/radio-targets/index.ts';
import { resolveFirmwareVariantGate } from '../services/prodFeatureGate.ts';
import { useDeveloperMode } from './useDeveloperMode.ts';

/** Whether this site offers a firmware variant; a new function (so a re-render) when developer mode is switched. */
export function useFirmwareOffered(): FirmwareOffered {
  const [developerMode] = useDeveloperMode();
  return useCallback(
    (firmware) => resolveFirmwareVariantGate(firmware, { developerMode }) === 'allowed',
    [developerMode],
  );
}
