import { describe, expect, it } from 'vitest';
import { newChannel, newRadioBuild } from '@core/domain/factories.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import {
  channelDroppedModesWarning,
  channelEligibleForRadio,
  channelStatusInBuild,
  collectPartialModeDropWarnings,
  formatChannelEligibilityWarning,
  getChannelIneligibilityReason,
  projectChannelForRadioTarget,
  supportedChannelModes,
} from './channelEligibility.ts';
import { getRadioRfCapabilities } from '@core/radio-targets/rfCapabilities.ts';

const projectId = '11111111-1111-4111-8111-111111111111';

function channelWith(modes: Array<'fm' | 'am' | 'dmr'>, rxHz: number | null, name = 'Test') {
  const ch = newChannel(projectId, name);
  ch.rxFrequency = rxHz;
  ch.modeProfiles = modes.map((mode) => {
    if (mode === 'dmr') {
      return {
        mode: 'dmr' as const,
        dmrMode: null,
        colourCode: null,
        timeslot: null,
        ownDigitalIdId: null,
        contactRef: null,
        rxGroupListId: null,
        sendTalkerAlias: 'default' as const,
      };
    }
    if (mode === 'am') {
      return {
        mode: 'am' as const,
        rxTone: 'none' as const,
        txTone: 'none' as const,
        squelch: null,
        bandwidthKHz: null,
        analogSquelchMode: 'default' as const,
      };
    }
    return {
      mode: 'fm' as const,
      rxTone: 'none' as const,
      txTone: 'none' as const,
      squelch: null,
      bandwidthKHz: 12.5,
      analogSquelchMode: 'default' as const,
    };
  });
  return ch;
}

describe('channelEligibility', () => {
  it('RT95 rejects AM channels regardless of frequency', () => {
    const air = channelWith(['am'], 118_800_000);
    expect(channelEligibleForRadio(air, 'retevis-rt95')).toBe(false);
    expect(getChannelIneligibilityReason(air, 'retevis-rt95')).toBe('unsupported-mode');
  });

  it('hides a 485 MHz channel and an AM airband channel on the KT-WP12, keeps 145.5 MHz', () => {
    expect(channelEligibleForRadio(channelWith(['fm'], 485_000_000), 'qyt-kt-wp12')).toBe(false);
    expect(channelEligibleForRadio(channelWith(['am'], 118_800_000), 'qyt-kt-wp12')).toBe(false);
    expect(channelEligibleForRadio(channelWith(['fm'], 145_500_000), 'qyt-kt-wp12')).toBe(true);
  });

  it('RT95 accepts in-band FM', () => {
    const fm = channelWith(['fm'], 145_500_000);
    expect(channelEligibleForRadio(fm, 'retevis-rt95')).toBe(true);
  });

  it('UV-5R Mini accepts in-band AM airband', () => {
    const air = channelWith(['am'], 118_800_000);
    expect(channelEligibleForRadio(air, 'baofeng-uv5r-mini')).toBe(true);
  });

  it('DM-32UV accepts AM airband in the receive-only 87–136 MHz band', () => {
    const air = channelWith(['am'], 118_800_000);
    expect(channelEligibleForRadio(air, 'baofeng-dm32uv')).toBe(true);
    expect(getChannelIneligibilityReason(air, 'baofeng-dm32uv')).toBeNull();
  });

  it('DM-32UV rejects AM above the receive-only band', () => {
    const air = channelWith(['am'], 145_500_000);
    expect(channelEligibleForRadio(air, 'baofeng-dm32uv')).toBe(false);
    expect(getChannelIneligibilityReason(air, 'baofeng-dm32uv')).toBe('out-of-range');
  });

  it('DM-1701 rejects AM channels', () => {
    const air = channelWith(['am'], 118_800_000);
    expect(channelEligibleForRadio(air, 'baofeng-dm1701')).toBe(false);
    expect(getChannelIneligibilityReason(air, 'baofeng-dm1701')).toBe('unsupported-mode');
  });

  it('DM-1701 accepts in-band FM and DMR', () => {
    const fm = channelWith(['fm'], 145_500_000);
    const dmr = channelWith(['dmr'], 430_125_000);
    expect(channelEligibleForRadio(fm, 'baofeng-dm1701')).toBe(true);
    expect(channelEligibleForRadio(dmr, 'baofeng-dm1701')).toBe(true);
  });

  it('rejects out-of-band FM when frequency gate is on', () => {
    const fm = channelWith(['fm'], 500_000_000);
    expect(channelEligibleForRadio(fm, 'baofeng-dm1701')).toBe(false);
    expect(getChannelIneligibilityReason(fm, 'baofeng-dm1701')).toBe('out-of-range');
  });

  it('allows out-of-band FM when frequency gate is off', () => {
    const fm = channelWith(['fm'], 500_000_000);
    expect(
      channelEligibleForRadio(fm, 'baofeng-dm1701', { hideOutsideFrequencyRange: false }),
    ).toBe(true);
  });

  it('treats missing RX as out-of-range when frequency gate is on', () => {
    const fm = channelWith(['fm'], null);
    expect(channelEligibleForRadio(fm, 'baofeng-dm1701')).toBe(false);
    expect(getChannelIneligibilityReason(fm, 'baofeng-dm1701')).toBe('out-of-range');
  });

  it('dual-mode channel passes when at least one supported mode matches band', () => {
    const dual = channelWith(['fm', 'dmr'], 145_500_000);
    const modes = supportedChannelModes(dual, getRadioRfCapabilities('baofeng-dm1701')!);
    expect(modes).toEqual(['fm', 'dmr']);
    expect(channelEligibleForRadio(dual, 'baofeng-dm1701')).toBe(true);
  });

  it('rejects digital-only channel on flat-memory UV Mini', () => {
    const dmr = channelWith(['dmr'], 430_125_000);
    expect(channelEligibleForRadio(dmr, 'baofeng-uv5r-mini')).toBe(false);
    expect(getChannelIneligibilityReason(dmr, 'baofeng-uv5r-mini')).toBe('unsupported-mode');
  });
  describe('NXDN', () => {
    function nxdnChannel(rxHz: number) {
      const ch = channelWith([], rxHz, 'Nxdn');
      ch.modeProfiles = [
        {
          mode: 'nxdn',
          rxRan: 1,
          txRan: 1,
          ownDigitalIdId: null,
          contactRef: null,
          rxGroupListId: null,
          nxdnRate: null,
        },
      ];
      return ch;
    }

    it('an NXDN-only channel is eligible on the MM9PDY AT-D890UV target', () => {
      const ch = nxdnChannel(446_000_000);
      expect(channelEligibleForRadio(ch, 'anytone-at-d890uv-mm9pdy')).toBe(true);
      expect(getRadioRfCapabilities('anytone-at-d890uv-mm9pdy')!.supportedModes).toContain('nxdn');
    });

    it('an NXDN-only channel is unsupported-mode on the stock AT-D890UV target', () => {
      const ch = nxdnChannel(446_000_000);
      expect(channelEligibleForRadio(ch, 'anytone-at-d890uv')).toBe(false);
      expect(getChannelIneligibilityReason(ch, 'anytone-at-d890uv')).toBe('unsupported-mode');
    });

    it('MM9PDY NXDN is limited to the 2 m and 70 cm bands', () => {
      expect(channelEligibleForRadio(nxdnChannel(121_500_000), 'anytone-at-d890uv-mm9pdy')).toBe(
        false,
      );
    });
  });
});

describe('DM-32UV RadioFoundry target', () => {
  const target = 'baofeng-dm32uv-radiofoundry';

  it('accepts in-band FM', () => {
    expect(channelEligibleForRadio(channelWith(['fm'], 145_000_000), target)).toBe(true);
  });

  it('rejects FM outside the board bands', () => {
    expect(channelEligibleForRadio(channelWith(['fm'], 220_000_000), target)).toBe(false);
  });

  it('takes NXDN, and rejects P25 as an unsupported mode', () => {
    const ch = channelWith([], 446_000_000, 'Nxdn');
    ch.modeProfiles = [
      {
        mode: 'nxdn',
        rxRan: 1,
        txRan: 1,
        ownDigitalIdId: null,
        contactRef: null,
        rxGroupListId: null,
        nxdnRate: null,
      },
    ];
    expect(getChannelIneligibilityReason(ch, target)).toBeNull();
    ch.modeProfiles = [
      { mode: 'p25' } as unknown as import('@core/models/library.ts').ChannelModeProfile,
    ];
    expect(getChannelIneligibilityReason(ch, target)).toBe('unsupported-mode');
  });
});

describe('formatChannelEligibilityWarning', () => {
  it('unsupported-mode skip is info', () => {
    const ch = channelWith(['dmr'], 430_125_000);
    const warnings = formatChannelEligibilityWarning([{ channel: ch, reason: 'unsupported-mode' }]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.severity).toBe('info');
  });

  it('out-of-range skip is info', () => {
    const ch = channelWith(['fm'], 500_000_000);
    const warnings = formatChannelEligibilityWarning([{ channel: ch, reason: 'out-of-range' }]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.severity).toBe('info');
  });
});

describe('channelStatusInBuild', () => {
  it('reports included, with the build wire-name override when set', () => {
    const fm = channelWith(['fm'], 145_500_000);
    const build = newRadioBuild(projectId, 'retevis-rt95');
    expect(channelStatusInBuild(fm, build)).toEqual({ kind: 'included', wireName: null });
    build.channelOverrides = [{ libraryEntityId: fm.id, wireName: ' S20 ' }];
    expect(channelStatusInBuild(fm, build)).toEqual({ kind: 'included', wireName: 'S20' });
  });

  it('reports a build exclusion before RF eligibility', () => {
    const air = channelWith(['am'], 118_800_000);
    const build = newRadioBuild(projectId, 'retevis-rt95');
    expect(channelStatusInBuild(air, build)).toEqual({ kind: 'unsupported-mode' });
    build.channelOverrides = [{ libraryEntityId: air.id, excluded: true }];
    expect(channelStatusInBuild(air, build)).toEqual({ kind: 'excluded' });
  });
});

describe('projectChannelForRadioTarget', () => {
  it('strips M17 and reconciles primaryMode onto DMR', () => {
    const mixed = channelWith(['dmr', 'fm'], 430_125_000, 'Mixed');
    mixed.primaryMode = 'm17';
    mixed.modeProfiles.push({
      mode: 'm17',
      can: 3,
      playEveryCan: null,
      destination: 'ECHO',
    });
    const { entity, droppedModes } = projectChannelForRadioTarget(mixed, 'baofeng-dm1701');
    expect(droppedModes).toEqual(['m17']);
    expect(entity.modeProfiles.map((p) => p.mode)).toEqual(['dmr', 'fm']);
    expect(entity.primaryMode).toBe('dmr');
  });

  it('leaves channels unchanged when the target has no RF row', () => {
    const m17Only = newChannel(projectId, 'M17 hub');
    m17Only.modeProfiles = [defaultModeProfile('m17')];
    const { entity, droppedModes } = projectChannelForRadioTarget(m17Only, 'unknown-target');
    expect(droppedModes).toEqual([]);
    expect(entity).toBe(m17Only);
  });

  it('emits an info note per included channel with dropped modes', () => {
    const mixed = channelWith(['fm'], 145_500_000, 'FM+M17');
    mixed.modeProfiles.push(defaultModeProfile('m17'));
    const warnings = collectPartialModeDropWarnings('retevis-rt95', [mixed]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.severity).toBe('info');
    expect(warnings[0]?.kind).toBe('general');
    if (warnings[0]?.kind === 'general') {
      expect(warnings[0].message).toBe(channelDroppedModesWarning('FM+M17', ['m17']));
    }
  });
});
