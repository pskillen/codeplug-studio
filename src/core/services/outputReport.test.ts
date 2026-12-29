import { describe, expect, it } from 'vitest';
import { listRadioTargets } from '@core/radio-targets/index.ts';
import {
  matrixBuild,
  matrixLibrary,
} from '@core/import-export/channelExpansion/__testUtils__/multiModeMatrix.ts';
import { assemble, exportChannelEligibilityWarnings } from './assemble.ts';
import { outputReport } from './outputReport.ts';
import { reconcileNameWarnings, dedupeWarnings } from '@core/import-export/dedupeWarnings.ts';
import { applyWireNameLimits } from '@core/import-export/channelExpansion/exportWireNames.ts';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import { channelBehaviourReport } from '@core/import-export/channelBehaviourDefaults/buildDefaultNotes.ts';

describe('Build report across all configured pathways', () => {
  it.each(
    listRadioTargets().flatMap((target) =>
      target.compatibleEgress.map((path) => [target.id, path.profileId] as const),
    ),
  )('%s · %s', (target, profile) => {
    const { library } = matrixLibrary();
    const { build, egress } = matrixBuild(target, profile);
    expect(egress.profileId).toBe(profile);
    const channel = library.channels.find((row) => row.name === 'FmOnly')!;
    channel.forbidTransmit = 'allow';
    channel.callsign = 'GB3XX';
    build.exportSettings = { defaultForbidTransmit: 'forbid', defaultSendTalkerAlias: 'off' };
    build.channelOverrides = [{ libraryEntityId: channel.id, wireName: 'Local' }];
    const assembled = assemble(build, library, egress);
    const snapshot = structuredClone(assembled);
    const report = outputReport(build, library, assembled);
    expect(report.summary.choices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: expect.stringContaining('GB3XX'),
          field: 'Channel · Export name',
          after: 'Local',
        }),
        expect.objectContaining({
          field: 'Transmit permission',
          after: 'Allow TX',
          before: 'RX only',
        }),
      ]),
    );
    expect(report.notes).toEqual(
      channelBehaviourReport({
        ...egress,
        channels: assembled.channels.map((row) => row.entity),
        exportSettings: build.exportSettings,
        libraryDefaults: library.channelDefaults,
      }).notes,
    );
    expect(report.notes.some((n) => n.severity === 'problem')).toBe(true);
    expect(assembled).toEqual(snapshot);
    build.exportSettings.defaultForbidTransmit = 'allow';
    const matching = outputReport(build, library, assemble(build, library, egress));
    expect(matching.summary.choices).toContainEqual(
      expect.objectContaining({
        entityId: channel.id,
        field: 'Transmit permission',
        before: 'Allow TX',
        after: 'Allow TX',
        source: expect.stringContaining('same as build'),
      }),
    );
    expect(matching.notes.some((note) => note.severity === 'problem')).toBe(false);
    const empty = { ...library, channels: [], zones: [] };
    build.channelOverrides = [];
    const none = outputReport(build, empty, assemble(build, empty, egress));
    expect(none.summary.channelCount).toBe(0);
    expect(none.notes).toHaveLength(0);
    expect(none.summary.choices).toContainEqual(
      expect.objectContaining({ field: 'Transmit permission', group: 'unused' }),
    );
  });
  it('says when a selected channel is not carried by the output', () => {
    const { library } = matrixLibrary();
    const { build, egress } = matrixBuild('baofeng-uv5r-mini');
    const id = library.channels.find((c) => c.name === 'FmOnly')!.id;
    const assembled = assemble(build, library, egress);
    const sent = assembled.channels.map((row) => row.entity).filter((row) => row.id !== id);
    expect(outputReport(build, library, assembled, sent).summary.choices).toContainEqual(
      expect.objectContaining({
        group: 'omitted',
        entityId: id,
        source: 'Not carried by this output',
      }),
    );
  });
  it('distinguishes whole and partial omissions and excludes explicit skips from eligibility', () => {
    const { library } = matrixLibrary();
    const { build, egress } = matrixBuild('baofeng-uv5r-mini');
    const id = library.channels.find((c) => c.name === 'FmOnly')!.id;
    build.channelOverrides = [{ libraryEntityId: id, excluded: true, wireName: 'Unused' }];
    const report = outputReport(build, library, assemble(build, library, egress));
    expect(report.summary.choices).toContainEqual(
      expect.objectContaining({ group: 'unused', after: 'Unused' }),
    );
    expect(report.summary.choices).toContainEqual(
      expect.objectContaining({ group: 'inclusion', entityId: id }),
    );
    const warnings = exportChannelEligibilityWarnings(build, library);
    expect(warnings).toContainEqual(
      expect.objectContaining({ fact: expect.objectContaining({ type: 'modes', kept: ['fm'] }) }),
    );
    expect(warnings).toContainEqual(
      expect.objectContaining({ fact: expect.objectContaining({ type: 'excluded' }) }),
    );
  });
  it('matches repeated passes only for the same source, output, result and severity', () => {
    const item = {
      kind: 'wire_name',
      severity: 'info',
      entityKind: 'Channel',
      original: 'Callsign',
      exported: 'Cal',
      limit: 3,
      remediation: 'shortened',
      entityId: 'a',
    } as const;
    const other = { ...item, entityId: 'b' };
    const second = { ...item, outputKey: 'a:F' };
    const missing = { ...item, entityId: undefined };
    const problem = { ...item, severity: 'problem' } as const;
    const entries = [item, other, second, missing, problem];
    expect(reconcileNameWarnings([item, missing], entries)).toEqual([
      item,
      missing,
      other,
      second,
      missing,
      problem,
    ]);
    expect(reconcileNameWarnings([item], [item, item])).toEqual([item, item]);
    expect(dedupeWarnings(entries)).toEqual(entries);
  });
  it('identifies the other channel without changing the allocated names', () => {
    const { library } = matrixLibrary();
    const reserved = new Set<string>();
    const warnings: ExportWarning[] = [];
    const [one, two] = library.channels;
    const names = [one!, two!].map((row) =>
      applyWireNameLimits('Port', row, reserved, undefined, undefined, warnings),
    );
    expect(names[0]).toBe('Port');
    expect(names[1]).not.toBe('Port');
    expect(warnings).toContainEqual(
      expect.objectContaining({
        peerId: one!.id,
        entityId: two!.id,
        exported: names[1],
        severity: 'problem',
      }),
    );
  });
});
