import type { CpsExportOptions } from '@core/import-export/types.ts';
import type { BuildExportSettings } from '@core/models/formatBuild.ts';
import type {
  AnalogSquelchMode,
  ChannelBehaviourDefaults,
  EffectiveForbidTransmit,
  ForbidTransmitOverride,
  SendTalkerAliasMode,
  TxPermitMode,
} from '@core/models/channelBehaviourDefaults.ts';
import {
  DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS,
  DEFAULT_CHANNEL_BEHAVIOUR_OVERRIDES,
} from '@core/models/channelBehaviourDefaults.ts';
import type {
  Channel,
  ChannelModeProfileAnalog,
  ChannelModeProfileDMR,
} from '@core/models/library.ts';

export type BehaviourResolutionLayer = 'library' | 'build' | 'channel';

export interface ResolvedBehaviourField<T> {
  value: T;
  layer: BehaviourResolutionLayer;
}

export interface ChannelBehaviourContext {
  libraryDefaults?: ChannelBehaviourDefaults;
  buildOverrides?: Pick<
    BuildExportSettings,
    | 'defaultForbidTransmit'
    | 'defaultTxPermit'
    | 'defaultSendTalkerAlias'
    | 'defaultAnalogSquelchMode'
  >;
}

type ChannelBehaviourPick = Pick<Channel, 'forbidTransmit' | 'txPermit'>;

export function libraryBehaviourDefaults(
  defaults?: ChannelBehaviourDefaults | null,
): ChannelBehaviourDefaults {
  return defaults ?? DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS;
}

export function forbidTransmitFromLegacyBoolean(value: boolean): ForbidTransmitOverride {
  return value ? 'forbid' : 'default';
}

/**
 * The most specific setting that is set wins: the channel's (or mode profile's) own, then the
 * build default, then the library default. The layer is the one that decided, also when a more
 * general one says the same.
 */
function mostSpecific<T extends string>(
  own: T | 'default' | undefined,
  build: T | undefined,
  library: T,
): ResolvedBehaviourField<T> {
  if (own !== undefined && own !== 'default') return { value: own as T, layer: 'channel' };
  if (build !== undefined) return { value: build, layer: 'build' };
  return { value: library, layer: 'library' };
}

export function resolveForbidTransmitWithLayer(
  channel: Pick<Channel, 'forbidTransmit'>,
  context?: ChannelBehaviourContext,
): ResolvedBehaviourField<EffectiveForbidTransmit> {
  const library = libraryBehaviourDefaults(context?.libraryDefaults);
  return mostSpecific<EffectiveForbidTransmit>(
    channel.forbidTransmit,
    context?.buildOverrides?.defaultForbidTransmit,
    library.forbidTransmit ? 'forbid' : 'allow',
  );
}

export function resolveTxPermitWithLayer(
  channel: Pick<Channel, 'txPermit'>,
  context?: ChannelBehaviourContext,
): ResolvedBehaviourField<TxPermitMode> {
  return mostSpecific<TxPermitMode>(
    channel.txPermit,
    context?.buildOverrides?.defaultTxPermit,
    libraryBehaviourDefaults(context?.libraryDefaults).txPermit,
  );
}

export function resolveSendTalkerAliasWithLayer(
  profile: Pick<ChannelModeProfileDMR, 'sendTalkerAlias'>,
  context?: ChannelBehaviourContext,
): ResolvedBehaviourField<SendTalkerAliasMode> {
  return mostSpecific<SendTalkerAliasMode>(
    profile.sendTalkerAlias,
    context?.buildOverrides?.defaultSendTalkerAlias,
    libraryBehaviourDefaults(context?.libraryDefaults).sendTalkerAlias,
  );
}

export function resolveAnalogSquelchModeWithLayer(
  profile: Pick<ChannelModeProfileAnalog, 'analogSquelchMode'>,
  context?: ChannelBehaviourContext,
): ResolvedBehaviourField<AnalogSquelchMode> {
  return mostSpecific<AnalogSquelchMode>(
    profile.analogSquelchMode,
    context?.buildOverrides?.defaultAnalogSquelchMode,
    libraryBehaviourDefaults(context?.libraryDefaults).analogSquelchMode,
  );
}

export function resolveEffectiveForbidTransmit(
  channel: Pick<Channel, 'forbidTransmit'>,
  context?: ChannelBehaviourContext,
): EffectiveForbidTransmit {
  return resolveForbidTransmitWithLayer(channel, context).value;
}

export function resolveEffectiveTxPermit(
  channel: Pick<Channel, 'txPermit'>,
  context?: ChannelBehaviourContext,
): TxPermitMode {
  return resolveTxPermitWithLayer(channel, context).value;
}

export function resolveEffectiveSendTalkerAlias(
  profile: Pick<ChannelModeProfileDMR, 'sendTalkerAlias'>,
  context?: ChannelBehaviourContext,
): SendTalkerAliasMode {
  return resolveSendTalkerAliasWithLayer(profile, context).value;
}

export function resolveEffectiveAnalogSquelchMode(
  profile: Pick<ChannelModeProfileAnalog, 'analogSquelchMode'>,
  context?: ChannelBehaviourContext,
): AnalogSquelchMode {
  return resolveAnalogSquelchModeWithLayer(profile, context).value;
}

/** Prefer merged export options; fall back to library defaults on the assembled slice. */
export function resolveChannelBehaviourContextForExport(
  assembled: { library?: { channelDefaults?: ChannelBehaviourDefaults } },
  options?: Pick<CpsExportOptions, 'channelBehaviourContext'>,
): ChannelBehaviourContext | undefined {
  if (options?.channelBehaviourContext) return options.channelBehaviourContext;
  if (assembled.library?.channelDefaults !== undefined) {
    return buildChannelBehaviourContext(assembled.library.channelDefaults);
  }
  return undefined;
}

export function buildChannelBehaviourContext(
  libraryDefaults?: ChannelBehaviourDefaults | null,
  exportSettings?: BuildExportSettings,
): ChannelBehaviourContext {
  return {
    libraryDefaults: libraryDefaults ?? undefined,
    buildOverrides: exportSettings
      ? {
          defaultForbidTransmit: exportSettings.defaultForbidTransmit,
          defaultTxPermit: exportSettings.defaultTxPermit,
          defaultSendTalkerAlias: exportSettings.defaultSendTalkerAlias,
          defaultAnalogSquelchMode: exportSettings.defaultAnalogSquelchMode,
        }
      : undefined,
  };
}

export function effectiveForbidTransmit(
  channel: Pick<Channel, 'forbidTransmit'>,
  context?: ChannelBehaviourContext,
): boolean {
  return resolveEffectiveForbidTransmit(channel, context) === 'forbid';
}

export function defaultChannelBehaviourOverrides(): ChannelBehaviourPick {
  return { ...DEFAULT_CHANNEL_BEHAVIOUR_OVERRIDES };
}
