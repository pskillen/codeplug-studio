import { resolveDpmrGate } from '../services/prodFeatureGate.ts';
import { useDeveloperMode } from './useDeveloperMode.ts';

/** Whether this build offers dPMR; re-renders when developer mode is switched. */
export function useDpmrOffered(): boolean {
  const [developerMode] = useDeveloperMode();
  return resolveDpmrGate({ developerMode }) === 'allowed';
}
