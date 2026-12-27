import type { RepeaterSource } from '@integrations/repeaters/index.ts';

export interface RepeaterSearchCapabilities {
  unifiedQuery: boolean;
  bandFilter: boolean;
  modeFilter: boolean;
  geometryFilter: boolean;
  operationalOnly: boolean;
  titleCaseNames: boolean;
  useMyLocation: boolean;
  locationLabel: 'Town' | 'City';
}

export function repeaterSearchCapabilities(source: RepeaterSource): RepeaterSearchCapabilities {
  if (source === 'ukrepeater') {
    return {
      unifiedQuery: true,
      bandFilter: true,
      modeFilter: true,
      geometryFilter: true,
      operationalOnly: true,
      titleCaseNames: true,
      useMyLocation: true,
      locationLabel: 'Town',
    };
  }
  if (source === 'irts') {
    return {
      unifiedQuery: false,
      bandFilter: true,
      modeFilter: true,
      geometryFilter: false,
      operationalOnly: false,
      titleCaseNames: true,
      useMyLocation: false,
      locationLabel: 'City',
    };
  }
  return {
    unifiedQuery: false,
    bandFilter: false,
    modeFilter: false,
    geometryFilter: false,
    operationalOnly: false,
    titleCaseNames: false,
    useMyLocation: false,
    locationLabel: 'City',
  };
}
