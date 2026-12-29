import { describe, expect, it } from 'vitest';
import {
  buildZoneBehaviourContext,
  includeInScanListFromLegacyBoolean,
  normalizeIncludeInScanListOverride,
  resolveEffectiveIncludeInZoneDerivedScanList,
  resolveIncludeInZoneDerivedScanListWithLayer,
} from './resolve.ts';
import { DEFAULT_ZONE_BEHAVIOUR_DEFAULTS } from '@core/models/zoneBehaviourDefaults.ts';

const CHANNEL_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CHANNEL_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('zoneBehaviourDefaults resolve', () => {
  it('migrates legacy boolean includeInScanList', () => {
    expect(includeInScanListFromLegacyBoolean(true)).toBe('default');
    expect(includeInScanListFromLegacyBoolean(false)).toBe('skip');
    expect(normalizeIncludeInScanListOverride(false)).toBe('skip');
    expect(normalizeIncludeInScanListOverride(true)).toBe('default');
    expect(normalizeIncludeInScanListOverride('include')).toBe('include');
  });

  it('defaults to library include', () => {
    expect(
      resolveEffectiveIncludeInZoneDerivedScanList({
        channelId: CHANNEL_A,
        memberOverride: 'default',
      }),
    ).toBe('include');
  });

  it('honours library default skip', () => {
    expect(
      resolveEffectiveIncludeInZoneDerivedScanList({
        channelId: CHANNEL_A,
        memberOverride: 'default',
        context: {
          libraryDefaults: { includeInZoneDerivedScanList: false },
        },
      }),
    ).toBe('skip');
  });

  it('member override beats library', () => {
    expect(
      resolveEffectiveIncludeInZoneDerivedScanList({
        channelId: CHANNEL_A,
        memberOverride: 'skip',
        context: {
          libraryDefaults: { ...DEFAULT_ZONE_BEHAVIOUR_DEFAULTS },
        },
      }),
    ).toBe('skip');
    expect(
      resolveEffectiveIncludeInZoneDerivedScanList({
        channelId: CHANNEL_A,
        memberOverride: 'include',
        context: {
          libraryDefaults: { includeInZoneDerivedScanList: false },
        },
      }),
    ).toBe('include');
  });

  // Every combination; `undefined` is a build with no default, a zone with no choice of its own.
  const cases = [true, false].flatMap((library) =>
    [undefined, true, false].flatMap((build) =>
      (['default', 'include', 'skip'] as const).flatMap((member) =>
        ([undefined, 'include', 'skip'] as const).map((projected) => ({
          library,
          build,
          member,
          projected,
        })),
      ),
    ),
  );

  it.each(cases)(
    'library $library, build $build, member $member, exported zone $projected: the last one set wins',
    ({ library, build, member, projected }) => {
      const word = (include: boolean) => (include ? 'include' : 'skip');
      let expected: { value: string; layer: string } = { value: word(library), layer: 'library' };
      if (build !== undefined) expected = { value: word(build), layer: 'build' };
      if (member !== 'default') expected = { value: member, layer: 'member' };
      if (projected) expected = { value: projected, layer: 'projection' };
      const args = {
        channelId: CHANNEL_A,
        memberOverride: member,
        context: buildZoneBehaviourContext(
          { includeInZoneDerivedScanList: library },
          { defaultIncludeInZoneDerivedScanList: build },
        ),
        projection: projected ? { [CHANNEL_A]: projected } : undefined,
      };
      expect(resolveIncludeInZoneDerivedScanListWithLayer(args)).toEqual(expected);
      expect(resolveEffectiveIncludeInZoneDerivedScanList(args)).toBe(expected.value);
    },
  );

  it("a member's own setting beats the build default, both ways round", () => {
    const resolved = (memberOverride: 'include' | 'skip', build: boolean) =>
      resolveIncludeInZoneDerivedScanListWithLayer({
        channelId: CHANNEL_A,
        memberOverride,
        context: buildZoneBehaviourContext(undefined, {
          defaultIncludeInZoneDerivedScanList: build,
        }),
      });
    expect(resolved('include', false)).toEqual({ value: 'include', layer: 'member' });
    expect(resolved('skip', true)).toEqual({ value: 'skip', layer: 'member' });
  });

  it('projection beats build and is per-channel', () => {
    const context = buildZoneBehaviourContext(
      { includeInZoneDerivedScanList: true },
      { defaultIncludeInZoneDerivedScanList: true },
    );
    expect(
      resolveEffectiveIncludeInZoneDerivedScanList({
        channelId: CHANNEL_A,
        memberOverride: 'include',
        context,
        projection: { [CHANNEL_A]: 'skip', [CHANNEL_B]: 'include' },
      }),
    ).toBe('skip');
    expect(
      resolveEffectiveIncludeInZoneDerivedScanList({
        channelId: CHANNEL_B,
        memberOverride: 'default',
        context,
        projection: { [CHANNEL_A]: 'skip' },
      }),
    ).toBe('include');
  });

  it('reports winning layer', () => {
    expect(
      resolveIncludeInZoneDerivedScanListWithLayer({
        channelId: CHANNEL_A,
        memberOverride: 'default',
        projection: { [CHANNEL_A]: 'skip' },
      }).layer,
    ).toBe('projection');
    expect(
      resolveIncludeInZoneDerivedScanListWithLayer({
        channelId: CHANNEL_A,
        memberOverride: 'skip',
      }).layer,
    ).toBe('member');
    expect(
      resolveIncludeInZoneDerivedScanListWithLayer({
        channelId: CHANNEL_A,
        memberOverride: 'default',
        context: buildZoneBehaviourContext(undefined, {
          defaultIncludeInZoneDerivedScanList: false,
        }),
      }).layer,
    ).toBe('build');
  });
});
