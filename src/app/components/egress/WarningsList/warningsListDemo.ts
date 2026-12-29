import { RADIOFOUNDRY_LIMITS } from '@core/radios/radiofoundry/limits.ts';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import { pushKepsExcludedWarning } from '@core/import-export/exportWarning.ts';

export function styleguideWarningsListDemo(): ExportWarning[] {
  const warnings: ExportWarning[] = [
    {
      kind: 'wire_name',
      severity: 'problem',
      remediation: 'truncated',
      entityKind: 'Channel',
      original: 'Very Long Repeater Name',
      exported: 'Very Long Rep',
      limit: 16,
      entityId: 'ch-demo-1',
    },
    {
      kind: 'member_cap',
      severity: 'problem',
      capKind: 'zone-expanded-cap',
      label: 'Scotland',
      count: 24,
      cap: 16,
    },
    {
      kind: 'build_default',
      source: 'build',
      changed: Array.from({ length: 12 }, (_, i) => ({
        channelId: 'ch-' + i,
        label: 'Local ' + (i + 1),
      })),
      severity: 'problem',
      field: 'transmit',
      buildValue: 'RX only',
      libraryValue: 'Allow TX',
      changedCount: 12,
      kept: [
        { channelId: 'ch-demo-2', label: 'GB3XX — Demo repeater', value: 'Allow TX' },
        { channelId: 'ch-demo-3', label: 'Simplex', value: 'Allow TX' },
      ],
    },
    {
      kind: 'build_default',
      source: 'build',
      changed: Array.from({ length: 9 }, (_, i) => ({
        channelId: 'ch-' + i,
        label: 'Local ' + (i + 1),
      })),
      severity: 'info',
      field: 'talkerAlias',
      buildValue: 'Off',
      libraryValue: 'On',
      changedCount: 9,
      kept: [{ channelId: 'ch-demo-4', label: 'GB3YY — DMR repeater', value: 'On' }],
    },
  ];

  for (let i = 0; i < 46; i++) {
    warnings.push({
      kind: 'wire_name',
      severity: 'info',
      remediation: 'shortened',
      entityKind: 'Channel',
      original: `Clean Shorten Original ${i + 1}`,
      exported: `Short ${i + 1}`,
      limit: 16,
      entityId: `ch-clean-${i}`,
    });
  }

  pushKepsExcludedWarning(warnings, {
    satelliteId: 'FOX-1A',
    transmitterId: null,
    reason: 'not supported on this radio',
    label: 'Fox-1A',
  });

  return warnings;
}

export function styleguideChannelLabel(entityId: string): string | undefined {
  if (entityId === 'ch-demo-1') return 'GB3XX — Glasgow North';
  if (entityId.startsWith('ch-clean-')) return `GB3CL — Channel ${entityId.slice(-1)}`;
  return undefined;
}

/** Synthetic busy build for exercising the compact summary and the phone comparison. */
export function busyBuildDemo() {
  const channels = Array.from({ length: 25 }, (_, i) => ({
    channelId: 'own-' + i,
    label: 'GB3' + i + ' — Local ' + (i + 1),
  }));
  const settings = {
    channelCount: 201,
    buildDefaults: 0,
    overrideChannels: 25,
    choices: channels.map((c, i) => ({
      group: 'behaviour' as const,
      entityId: c.channelId,
      label: c.label,
      field: 'Transmit permission',
      before: 'Allow TX',
      after: i < 8 ? 'RX only' : 'Allow TX',
      source: i < 8 ? 'Channel · overrides library default' : 'Channel · same as library default',
    })),
  };
  const warnings: ExportWarning[] = [
    {
      kind: 'general',
      severity: 'info',
      message: 'Unsupported modes',
      fact: {
        type: 'excluded',
        reason: 'unsupported-mode',
        channels: channels.map((_, i) => ({ channelId: 'omit-' + i, label: 'Digital ' + (i + 1) })),
      },
    },
    {
      kind: 'build_default',
      field: 'transmit',
      source: 'library',
      severity: 'info',
      buildValue: 'Allow TX',
      libraryValue: 'Allow TX',
      changedCount: 0,
      changed: [],
      kept: channels.slice(0, 8).map((c) => ({ ...c, value: 'RX only' })),
    },
    {
      kind: 'general',
      severity: 'info',
      message: 'Tones, systems and keys stay.',
      fact: {
        type: 'settings-merge',
        replaces: {
          'M17 callsign': true,
          'YSF callsign': false,
          'P25 unit ID': false,
          'NXDN unit ID': true,
        },
      },
    },
    {
      kind: 'general',
      severity: 'info',
      message: 'Contact capacity',
      fact: {
        type: 'contacts',
        used: 56,
        capacity: RADIOFOUNDRY_LIMITS.CONTACTS_MAX,
        byMode: { dmr: 49, nxdn: 4, m17: 3 },
      },
    },
  ];
  for (let i = 0; i < 11; i++)
    warnings.push({
      kind: 'general',
      severity: 'info',
      message: 'Unsupported modes',
      fact: {
        type: 'modes',
        channel: channels[i]!,
        kept: ['fm', 'dmr'],
        dropped: i === 0 ? ['dstar', 'tetra'] : ['dstar'],
      },
    });
  for (let i = 0; i < 40; i++) {
    const source = i < 38 ? i % 23 : i;
    const entityKind = i === 38 ? 'Zone' : i === 39 ? 'APRS' : 'Channel';
    warnings.push({
      kind: 'wire_name',
      severity: 'info',
      remediation: 'shortened',
      entityKind,
      entityId: 'name-' + source,
      outputKey: 'row-' + i,
      limit: 16,
      original: entityKind + ' Long Harbour ' + (source + 1),
      exported: 'Harbour ' + (source + 1) + (i >= 23 && i < 38 ? '-D' : ' '),
    });
  }
  return { warnings, settings };
}
