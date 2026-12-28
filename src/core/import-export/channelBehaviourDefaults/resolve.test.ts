import { describe, expect, it } from 'vitest';
import {
  buildChannelBehaviourContext,
  forbidTransmitFromLegacyBoolean,
  resolveAnalogSquelchModeWithLayer,
  resolveEffectiveAnalogSquelchMode,
  resolveEffectiveForbidTransmit,
  resolveEffectiveSendTalkerAlias,
  resolveEffectiveTxPermit,
  resolveForbidTransmitWithLayer,
  resolveSendTalkerAliasWithLayer,
  resolveTxPermitWithLayer,
  type BehaviourResolutionLayer,
} from './resolve.ts';
import { DEFAULT_CHANNEL_BEHAVIOUR_OVERRIDES } from '@core/models/channelBehaviourDefaults.ts';
import { DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS } from '@core/models/channelBehaviourDefaults.ts';
import type { Channel } from '@core/models/library.ts';

function channel(partial: Partial<Channel>): Channel {
  return {
    id: 'ch-1',
    projectId: 'proj',
    revision: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    name: 'Test',
    callsign: '',
    rxFrequency: null,
    txFrequency: null,
    location: null,
    useLocation: false,
    maidenheadLocator: null,
    power: null,
    scanInclusion: 'default',
    ...DEFAULT_CHANNEL_BEHAVIOUR_OVERRIDES,
    comment: '',
    modeProfiles: [],
    ...partial,
  };
}

describe('channelBehaviourDefaults resolve', () => {
  it('migrates legacy forbid boolean', () => {
    expect(forbidTransmitFromLegacyBoolean(true)).toBe('forbid');
    expect(forbidTransmitFromLegacyBoolean(false)).toBe('default');
  });

  it('resolves tx permit and talker alias from library defaults', () => {
    const ctx = buildChannelBehaviourContext({
      ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS,
      txPermit: 'busyLock',
      sendTalkerAlias: 'on',
    });
    expect(resolveEffectiveTxPermit(channel({}), ctx)).toBe('busyLock');
    expect(resolveEffectiveSendTalkerAlias({ sendTalkerAlias: 'default' }, ctx)).toBe('on');
    expect(resolveEffectiveTxPermit(channel({ txPermit: 'permitAlways' }), ctx)).toBe(
      'permitAlways',
    );
    expect(resolveEffectiveSendTalkerAlias({ sendTalkerAlias: 'off' }, ctx)).toBe('off');
  });

  it('reports winning layer for forbid transmit', () => {
    expect(
      resolveForbidTransmitWithLayer(
        channel({ forbidTransmit: 'default' }),
        buildChannelBehaviourContext({
          ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS,
          forbidTransmit: true,
        }),
      ),
    ).toEqual({ value: 'forbid', layer: 'library' });
    expect(resolveForbidTransmitWithLayer(channel({ forbidTransmit: 'allow' }))).toEqual({
      value: 'allow',
      layer: 'channel',
    });
  });

  it('reads a mode profile that stores no setting as default', () => {
    const ctx = buildChannelBehaviourContext(undefined, {
      defaultSendTalkerAlias: 'off',
      defaultAnalogSquelchMode: 'tone',
    });
    expect(resolveSendTalkerAliasWithLayer({}, ctx)).toEqual({ value: 'off', layer: 'build' });
    expect(resolveAnalogSquelchModeWithLayer({}, ctx)).toEqual({ value: 'tone', layer: 'build' });
  });
});

/** Every combination of library, build and the channel's own setting. `-`: the build has none. */
type Setting = 'a' | 'b';
const SETTINGS_TABLE: [
  library: Setting,
  build: Setting | '-',
  own: Setting | 'default',
  value: Setting,
  layer: BehaviourResolutionLayer,
][] = [
  ['a', '-', 'default', 'a', 'library'],
  ['a', '-', 'a', 'a', 'channel'],
  ['a', '-', 'b', 'b', 'channel'],
  ['a', 'a', 'default', 'a', 'build'],
  ['a', 'a', 'a', 'a', 'channel'],
  ['a', 'a', 'b', 'b', 'channel'],
  ['a', 'b', 'default', 'b', 'build'],
  ['a', 'b', 'a', 'a', 'channel'],
  ['a', 'b', 'b', 'b', 'channel'],
  ['b', '-', 'default', 'b', 'library'],
  ['b', '-', 'a', 'a', 'channel'],
  ['b', '-', 'b', 'b', 'channel'],
  ['b', 'a', 'default', 'a', 'build'],
  ['b', 'a', 'a', 'a', 'channel'],
  ['b', 'a', 'b', 'b', 'channel'],
  ['b', 'b', 'default', 'b', 'build'],
  ['b', 'b', 'a', 'a', 'channel'],
  ['b', 'b', 'b', 'b', 'channel'],
];

describe('the most specific setting wins: library, build, then the channel', () => {
  function context(patch: {
    library: Partial<typeof DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS>;
    build: Parameters<typeof buildChannelBehaviourContext>[1];
  }) {
    return buildChannelBehaviourContext(
      { ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS, ...patch.library },
      patch.build,
    );
  }
  const pick = <T>(setting: Setting | '-' | 'default', a: T, b: T) =>
    setting === 'a' ? a : setting === 'b' ? b : undefined;

  it.each(SETTINGS_TABLE)(
    'library %s, build %s, channel %s: %s, from the %s',
    (library, build, own, value, layer) => {
      const forbid = {
        own: { forbidTransmit: pick(own, 'allow', 'forbid') ?? 'default' } as const,
        ctx: context({
          library: { forbidTransmit: library === 'b' },
          build: { defaultForbidTransmit: pick(build, 'allow', 'forbid') },
        }),
        value: pick(value, 'allow', 'forbid'),
      };
      expect(resolveForbidTransmitWithLayer(forbid.own, forbid.ctx)).toEqual({
        value: forbid.value,
        layer,
      });
      expect(resolveEffectiveForbidTransmit(forbid.own, forbid.ctx)).toBe(forbid.value);

      const permit = {
        own: { txPermit: pick(own, 'permitAlways', 'busyLock') ?? 'default' } as const,
        ctx: context({
          library: { txPermit: pick(library, 'permitAlways', 'busyLock') },
          build: { defaultTxPermit: pick(build, 'permitAlways', 'busyLock') },
        }),
        value: pick(value, 'permitAlways', 'busyLock'),
      };
      expect(resolveTxPermitWithLayer(permit.own, permit.ctx)).toEqual({
        value: permit.value,
        layer,
      });
      expect(resolveEffectiveTxPermit(permit.own, permit.ctx)).toBe(permit.value);

      const alias = {
        own: { sendTalkerAlias: pick(own, 'on', 'off') ?? 'default' } as const,
        ctx: context({
          library: { sendTalkerAlias: pick(library, 'on', 'off') },
          build: { defaultSendTalkerAlias: pick(build, 'on', 'off') },
        }),
        value: pick(value, 'on', 'off'),
      };
      expect(resolveSendTalkerAliasWithLayer(alias.own, alias.ctx)).toEqual({
        value: alias.value,
        layer,
      });
      expect(resolveEffectiveSendTalkerAlias(alias.own, alias.ctx)).toBe(alias.value);

      const squelch = {
        own: { analogSquelchMode: pick(own, 'carrier', 'tone') ?? 'default' } as const,
        ctx: context({
          library: { analogSquelchMode: pick(library, 'carrier', 'tone') },
          build: { defaultAnalogSquelchMode: pick(build, 'carrier', 'tone') },
        }),
        value: pick(value, 'carrier', 'tone'),
      };
      expect(resolveAnalogSquelchModeWithLayer(squelch.own, squelch.ctx)).toEqual({
        value: squelch.value,
        layer,
      });
      expect(resolveEffectiveAnalogSquelchMode(squelch.own, squelch.ctx)).toBe(squelch.value);
    },
  );
});
