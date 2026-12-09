import { describe, expect, it } from 'vitest';
import { getProfileExportLimits } from '../../profileExportLimits.ts';
import { AT_D890UV_LIMITS } from '@core/radios/anytone/at-d890uv/limits.ts';
import { DM32UV_LIMITS } from '@core/radios/baofeng/dm-32uv/limits.ts';
import { DM32UV_RADIOFOUNDRY_LIMITS } from '@core/radios/baofeng/dm-32uv-radiofoundry/limits.ts';
import { UV5R_MINI_LIMITS } from '@core/radios/baofeng/uv-5r-mini/limits.ts';
import { KT_WP12_LIMITS } from '@core/radios/qyt/kt-wp12/limits.ts';
import { RT95_LIMITS } from '@core/radios/retevis/rt95/limits.ts';
import { OPENGD77_FAMILY_LIMITS } from '@core/radios/opengd77/limits.ts';
import { getAnytoneProfile } from '../anytone/profiles.ts';
import { getDm32Profile } from '../dm32/profiles.ts';
import { getOpenGd77Profile } from '../opengd77/profiles.ts';
import {
  getRadioIoProfile,
  isFlatMemoryStockRadioIoProfileId,
  isMm9pdyRt95RadioIoProfileId,
  isMm9pdyUv5rMiniProfileId,
  isOpenUv5rMiniProfileId,
  isUv5rMiniRadioIoProfileId,
  uv5rMiniProfileWritesZoneTable,
  isRadioIoAtD890uvProfile,
  isRt95RadioIoProfileId,
  isRadioIoDm32uvProfile,
  isRadioIoRadioFoundryProfile,
  isRadioIoOpenGd771701Profile,
} from './profiles.ts';

describe('radio-io profiles', () => {
  it.each([
    ['radio-io-uv5r-mini', false, false, false],
    ['radio-io-uv5r-mini-mm9pdy', true, false, true],
    ['radio-io-uv5r-mini-open', false, true, true],
    ['radio-io-uv21', false, false, false],
  ])('UV-5R Mini predicates for %s', (id, mm9pdy, open, zones) => {
    expect(isMm9pdyUv5rMiniProfileId(id)).toBe(mm9pdy);
    expect(isOpenUv5rMiniProfileId(id)).toBe(open);
    expect(uv5rMiniProfileWritesZoneTable(id)).toBe(zones);
  });

  it('declares the Open-UV5R-Mini profile with its own zone caps and no stock spread', () => {
    const p = getRadioIoProfile('radio-io-uv5r-mini-open');
    expect(isUv5rMiniRadioIoProfileId(p.id)).toBe(true);
    expect(p).toMatchObject({
      maxMemorySlots: 999,
      nameLimit: 12,
      maxZones: UV5R_MINI_LIMITS.ZONE_MAX,
      zoneNameLimit: UV5R_MINI_LIMITS.ZONE_NAME_LENGTH,
    });
    expect(p).not.toBe(getRadioIoProfile('radio-io-uv5r-mini-mm9pdy'));
  });

  it.each([
    ['radio-io-uv5r-mini', true],
    ['radio-io-uv21', true],
    ['radio-io-rt95', true],
    ['radio-io-kt-wp12', true],
    ['radio-io-uv5r-mini-mm9pdy', false],
    ['radio-io-rt95-mm9pdy', false],
    ['radio-io-dm32uv', false],
  ])('flat-memory stock predicate for %s is %s', (profileId, expected) => {
    expect(isFlatMemoryStockRadioIoProfileId(profileId)).toBe(expected);
  });

  it('derives the KT-WP12 caps from KT_WP12_LIMITS', () => {
    const p = getRadioIoProfile('radio-io-kt-wp12');
    expect(p).toMatchObject({
      maxMemorySlots: KT_WP12_LIMITS.CHANNEL_MAX,
      nameLimit: KT_WP12_LIMITS.NAME_LENGTH,
    });
    expect(p.powerLadder.map((e) => e.wire)).toEqual(['High', 'Low']);
  });

  it.each(['radio-io-at-d890uv', 'radio-io-at-d890uv-mm9pdy'])(
    'shares the Anytone CSV power table with %s',
    (profileId) => {
      const csv = getAnytoneProfile('anytone-at-d890uv');
      expect(getRadioIoProfile(profileId).powerLadder).toBe(csv.powerLadder);
    },
  );

  it('derives the RT95 MM9PDY caps from RT95_LIMITS and leaves stock without zones', () => {
    const mm = getRadioIoProfile('radio-io-rt95-mm9pdy') as ReturnType<typeof getRadioIoProfile> & {
      maxZones?: number;
      zoneMembers?: number;
      zoneNameLimit?: number;
      descriptionLimit?: number;
    };
    expect(mm.maxZones).toBe(RT95_LIMITS.ZONE_MAX);
    expect(mm.zoneMembers).toBe(RT95_LIMITS.ZONE_MEMBERS_MAX);
    expect(mm.zoneNameLimit).toBe(RT95_LIMITS.ZONE_NAME_LENGTH);
    expect(mm.descriptionLimit).toBe(RT95_LIMITS.DESCRIPTION_LENGTH);
    expect((getRadioIoProfile('radio-io-rt95') as { maxZones?: number }).maxZones).toBeUndefined();
    expect(isRt95RadioIoProfileId('radio-io-rt95')).toBe(true);
    expect(isRt95RadioIoProfileId('radio-io-rt95-mm9pdy')).toBe(true);
    expect(isMm9pdyRt95RadioIoProfileId('radio-io-rt95')).toBe(false);
    expect(isMm9pdyRt95RadioIoProfileId('radio-io-rt95-mm9pdy')).toBe(true);
  });

  it('keeps radio-io-dm32uv caps identical to dm32-baofeng-dm32uv', () => {
    const radioIo = getRadioIoProfile('radio-io-dm32uv');
    const dm32 = getDm32Profile('dm32-baofeng-dm32uv');
    expect(isRadioIoDm32uvProfile(radioIo)).toBe(true);
    if (!isRadioIoDm32uvProfile(radioIo)) return;

    expect(radioIo.maxMemorySlots).toBe(dm32.maxChannels);
    expect(radioIo.maxZones).toBe(dm32.maxZones);
    expect(radioIo.zoneMembers).toBe(dm32.zoneMembers);
    expect(radioIo.maxScanLists).toBe(dm32.maxScanLists);
    expect(radioIo.scanListMembers).toBe(dm32.scanListMembers);
    expect(radioIo.maxRxGroupLists).toBe(dm32.maxRxGroupLists);
    expect(radioIo.rxGroupListMembers).toBe(dm32.rxGroupListMembers);
    expect(radioIo.maxContacts).toBe(dm32.maxContacts);
    expect(radioIo.maxTalkGroups).toBe(dm32.maxTalkGroups);
    expect(radioIo.maxRadioIds).toBe(dm32.maxRadioIds);
    expect(radioIo.nameLimit).toBe(dm32.nameLimit);
    expect(radioIo.scanListNameLimit).toBe(dm32.scanListNameLimit);
    expect(radioIo.rxGroupListNameLimit).toBe(dm32.rxGroupListNameLimit);
  });

  it('imports radio-io-dm32uv cardinality from DM32UV_LIMITS', () => {
    const profile = getRadioIoProfile('radio-io-dm32uv');
    if (!isRadioIoDm32uvProfile(profile)) return;
    expect(profile.maxMemorySlots).toBe(DM32UV_LIMITS.CHANNEL_MAX);
    expect(profile.maxContacts).toBe(DM32UV_LIMITS.CONTACTS_MAX);
    expect(profile.maxTalkGroups).toBe(DM32UV_LIMITS.TALK_GROUPS_MAX);
    expect(profile.maxRadioIds).toBe(DM32UV_LIMITS.RADIO_IDS_MAX);
  });

  it('keeps radio-io-opengd77-1701 caps aligned with opengd77-1701 CSV profile', () => {
    const radioIo = getRadioIoProfile('radio-io-opengd77-1701');
    const csv = getOpenGd77Profile('opengd77-1701');
    expect(isRadioIoOpenGd771701Profile(radioIo)).toBe(true);
    if (!isRadioIoOpenGd771701Profile(radioIo)) return;
    expect(radioIo.maxMemorySlots).toBe(csv.maxChannels);
    expect(radioIo.maxZones).toBe(csv.maxZones);
    expect(radioIo.maxRxGroupLists).toBe(csv.maxRxGroupLists);
    expect(radioIo.zoneMembers).toBe(csv.zoneMembers);
    expect(radioIo.rxGroupListMembers).toBe(csv.tgListMembers);
    expect(radioIo.nameLimit).toBe(OPENGD77_FAMILY_LIMITS.NAME_LENGTH_CHANNEL_ZONE_CONTACT_TG);
  });

  it('keeps radio-io-at-d890uv caps aligned with anytone-at-d890uv CSV profile', () => {
    const radioIo = getRadioIoProfile('radio-io-at-d890uv');
    const csv = getAnytoneProfile('anytone-at-d890uv');
    expect(isRadioIoAtD890uvProfile(radioIo)).toBe(true);
    if (!isRadioIoAtD890uvProfile(radioIo)) return;
    expect(radioIo.maxMemorySlots).toBe(csv.maxChannels);
    expect(radioIo.maxZones).toBe(csv.maxZones);
    expect(radioIo.maxScanLists).toBe(csv.maxScanLists);
    expect(radioIo.maxTalkGroups).toBe(csv.maxTalkGroups);
    expect(radioIo.maxRxGroupLists).toBe(csv.maxRxGroupLists);
    expect(radioIo.nameLimit).toBe(AT_D890UV_LIMITS.NAME_LENGTH);
  });

  it('marks MM9PDY AT-D890UV scan lists unused and keeps the other hardware caps', () => {
    const profile = getRadioIoProfile('radio-io-at-d890uv-mm9pdy');
    const stock = getRadioIoProfile('radio-io-at-d890uv');
    expect(isRadioIoAtD890uvProfile(profile)).toBe(true);
    expect(isRadioIoAtD890uvProfile(stock)).toBe(true);
    if (!isRadioIoAtD890uvProfile(profile) || !isRadioIoAtD890uvProfile(stock)) return;
    expect(profile.label).toContain('MM9PDY');
    expect(profile.maxScanLists).toBe('not_used');
    expect(profile.scanListMembers).toBe('not_used');
    expect(profile.maxMemorySlots).toBe(stock.maxMemorySlots);
    expect(profile.maxRxGroupLists).toBe(stock.maxRxGroupLists);
    expect(profile.nameLimit).toBe(AT_D890UV_LIMITS.NAME_LENGTH);
  });

  it('marks MM9PDY DM-32UV scan lists unused and keeps the other hardware caps', () => {
    const profile = getRadioIoProfile('radio-io-dm32uv-mm9pdy');
    const stock = getRadioIoProfile('radio-io-dm32uv');
    expect(isRadioIoDm32uvProfile(profile)).toBe(true);
    expect(isRadioIoDm32uvProfile(stock)).toBe(true);
    if (!isRadioIoDm32uvProfile(profile) || !isRadioIoDm32uvProfile(stock)) return;
    expect(profile.label).toContain('MM9PDY');
    expect(profile.maxScanLists).toBe('not_used');
    expect(profile.scanListMembers).toBe('not_used');
    expect(profile.maxMemorySlots).toBe(stock.maxMemorySlots);
    expect(profile.maxRxGroupLists).toBe(stock.maxRxGroupLists);
  });

  it('builds the DM-32UV RadioFoundry cable profile it had before', () => {
    const profile = getRadioIoProfile('radio-io-dm32uv-radiofoundry');
    expect(isRadioIoRadioFoundryProfile(profile)).toBe(true);
    if (!isRadioIoRadioFoundryProfile(profile)) return;
    expect(profile).toEqual({
      id: 'radio-io-dm32uv-radiofoundry',
      label: 'Baofeng DM-32UV (RadioFoundry)',
      maxMemorySlots: 1024,
      nameLimit: 16,
      maxZones: 68,
      zoneMembers: 80,
      maxContacts: 1024,
      maxRxGroupLists: 76,
      rxGroupListMembers: 32,
      maxRadioIds: 1,
      maxDigitalIdDatabase: 287_629,
      powerLadder: profile.powerLadder,
    });
    expect(profile.powerLadder).toHaveLength(9);
  });

  it('re-exports DM-32 RadioFoundry caps and stays off the stock DM-32 profile', () => {
    const profile = getRadioIoProfile('radio-io-dm32uv-radiofoundry');
    expect(isRadioIoRadioFoundryProfile(profile)).toBe(true);
    expect(isRadioIoDm32uvProfile(profile)).toBe(false);
    if (!isRadioIoRadioFoundryProfile(profile)) return;
    expect(profile.maxMemorySlots).toBe(DM32UV_RADIOFOUNDRY_LIMITS.CHANNEL_MAX);
    expect(profile.nameLimit).toBe(DM32UV_RADIOFOUNDRY_LIMITS.NAME_MAX);
    expect(profile.maxZones).toBe(DM32UV_RADIOFOUNDRY_LIMITS.ZONE_MAX);
    expect(profile.zoneMembers).toBe(DM32UV_RADIOFOUNDRY_LIMITS.ZONE_MEMBERS_MAX);
    expect(profile.maxContacts).toBe(DM32UV_RADIOFOUNDRY_LIMITS.CONTACTS_MAX);
    expect(profile.maxRxGroupLists).toBe(DM32UV_RADIOFOUNDRY_LIMITS.RX_GROUPS_MAX);
    expect(profile.rxGroupListMembers).toBe(DM32UV_RADIOFOUNDRY_LIMITS.RX_GROUP_MEMBERS_MAX);
    expect(profile.maxRadioIds).toBe(DM32UV_RADIOFOUNDRY_LIMITS.RADIO_IDS_MAX);
    expect(profile.powerLadder).toHaveLength(DM32UV_RADIOFOUNDRY_LIMITS.POWER_LEVELS);
  });

  it('re-exports DM-1701 RadioFoundry ID database cap', () => {
    expect(
      getProfileExportLimits('radio-io', 'radio-io-dm1701-radiofoundry')?.maxDigitalIdDatabase,
    ).toBe(520_646);
  });

  it('re-exports RT84 RadioFoundry ID database cap', () => {
    expect(
      getProfileExportLimits('radio-io', 'radio-io-rt84-radiofoundry')?.maxDigitalIdDatabase,
    ).toBe(520_646);
  });

  it('re-exports MD-9600 RadioFoundry ID database cap', () => {
    expect(
      getProfileExportLimits('radio-io', 'radio-io-md9600-radiofoundry')?.maxDigitalIdDatabase,
    ).toBe(520_646);
  });

  it('re-exports RT90 RadioFoundry ID database cap', () => {
    expect(
      getProfileExportLimits('radio-io', 'radio-io-rt90-radiofoundry')?.maxDigitalIdDatabase,
    ).toBe(520_646);
  });
});
