/**
 * The one gate for features the prod site hides (#1650). Every prod-hidden feature asks this function, directly or
 * through its own resolver (`resolveRadioWriteGate`, `resolveFirmwareFlashGate`, `resolveDebugPagesGate`); none keeps
 * its own `buildEnv === 'prod'` check.
 *
 * Rule: a feature marked prod-hidden is hidden on the prod build unless developer mode is on for this device. On every
 * other build (local, next, dev, staging) it is shown. A feature may also ask to be hidden on the next build
 * (`hideOnNext`); only dPMR does. Developer mode changes visibility only: the safety interlocks
 * inside a feature are the feature's own code and never read it.
 *
 * Uses Vite-injected {@link __BUILD_ENV__} (see docs/build/README.md). See docs/features/developer-mode/README.md.
 */

import type { FirmwareVariant } from '@core/radio-targets/index.ts';
import { isDeveloperModeOn } from '@integrations/preferences/developerMode.ts';

export type ProdFeatureGate = 'hidden' | 'allowed';

export interface ProdFeatureGateOptions {
  /** Deploy environment. Default `__BUILD_ENV__`; pass it in tests. */
  buildEnv?: string;
  /** Developer mode on this device. Default: read from local storage at call time; pass it in tests. */
  developerMode?: boolean;
  /** Also hide on the next build. Default false: hidden on prod only. */
  hideOnNext?: boolean;
}

/** The next site's `BUILD_ENV`: `.github/workflows/main.yaml` builds it as `main`. */
const NEXT_BUILD_ENV = 'main';

export function isProdBuildEnv(buildEnv: string = __BUILD_ENV__): boolean {
  return buildEnv === 'prod';
}

/** Pure given its options. `prodHidden` is the feature's own flag (`prodFlashDisabled`, `prodWriteDisabled`, ...). */
export function resolveProdFeatureGate(
  prodHidden: boolean,
  options: ProdFeatureGateOptions = {},
): ProdFeatureGate {
  if (!prodHidden) return 'allowed';
  const buildEnv = options.buildEnv ?? __BUILD_ENV__;
  const hiddenHere =
    isProdBuildEnv(buildEnv) || (!!options.hideOnNext && buildEnv === NEXT_BUILD_ENV);
  if (!hiddenHere) return 'allowed';
  if (options.developerMode ?? isDeveloperModeOn()) return 'allowed';
  return 'hidden';
}

/** The Debug pages (`/debug/*`) and their nav entry are prod-hidden. */
export function resolveDebugPagesGate(options: ProdFeatureGateOptions = {}): ProdFeatureGate {
  return resolveProdFeatureGate(true, options);
}

/**
 * A firmware variant marked `prodHidden` in the radio catalog is left out of the radio picker, the support tables and
 * Start from my radio on prod. Visibility only: a build that already targets it opens, reads and backs up the same.
 */
export function resolveFirmwareVariantGate(
  firmware: Pick<FirmwareVariant, 'prodHidden'>,
  options: ProdFeatureGateOptions = {},
): ProdFeatureGate {
  return resolveProdFeatureGate(firmware.prodHidden === true, options);
}

/**
 * dPMR is offered (mode picker, filters, channel set, support tables, copy) on staging, dev and local only, unless
 * developer mode is on. Visibility only: dPMR channels in a project open, edit, export and write the same.
 */
export function resolveDpmrGate(options: ProdFeatureGateOptions = {}): ProdFeatureGate {
  return resolveProdFeatureGate(true, { ...options, hideOnNext: true });
}
