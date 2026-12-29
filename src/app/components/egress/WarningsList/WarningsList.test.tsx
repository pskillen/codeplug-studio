import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import { pushKepsExcludedWarning } from '@core/import-export/exportWarning.ts';
import { busyBuildDemo } from './warningsListDemo.ts';
import WarningsList from './WarningsList.tsx';

function wrap(ui: ReactElement) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

function cleanShorten(i: number): ExportWarning {
  return {
    kind: 'wire_name',
    severity: 'info',
    remediation: 'shortened',
    entityKind: 'Channel',
    original: `Name ${i}`,
    exported: `N${i}`,
    limit: 16,
  };
}

function unlinked(message: string): ExportWarning {
  return { kind: 'unlinked', severity: 'problem', message };
}

describe('Output report', () => {
  it('turns the busy two-pass build into six outcomes with item counts', () => {
    const { warnings, settings } = busyBuildDemo();
    wrap(<WarningsList warnings={warnings} channelSettings={settings} mode="full" />);
    expect(screen.getAllByRole('button')).toHaveLength(6);
    for (const title of [
      '25 channels left out',
      '11 channels keep only some modes',
      '25 channels have overrides',
      '40 name changes',
      'Channel tags replaced',
      '56 of 1,024 contact slots used',
    ]) {
      expect(screen.getByText(title)).toBeVisible();
    }
    expect(screen.getByText(/8 channels keep RX only/)).toBeVisible();
    fireEvent.click(screen.getByText('40 name changes'));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Harbour 2-D' } });
    expect(screen.getByText('Harbour 2-D')).toBeVisible();
    expect(screen.getByText('1–1 of 1')).toBeVisible();
  });
  it('keeps problems first and restores the inspection filter, page and focus', () => {
    const names = Array.from({ length: 24 }, (_, i) => cleanShorten(i));
    wrap(
      <WarningsList
        warnings={[
          ...names,
          unlinked('Including 19 channels'),
          unlinked('Including 22304 contacts'),
        ]}
        mode="full"
      />,
    );
    expect(screen.getByText('Check before export')).toBeVisible();
    const button = screen.getAllByRole('button')[0]!;
    expect(button).toHaveTextContent('Unlinked items included');
    fireEvent.click(button);
    expect(screen.getByText('Including 19 channels')).toBeVisible();
    expect(screen.getByText('Including 22304 contacts')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /24 name changes/ }));
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'n1' } });
    fireEvent.click(screen.getByText('Next'));
    expect(screen.getByText('N19')).toBeVisible();
    fireEvent.click(screen.getByText('Back to summary'));
    expect(screen.getByRole('button', { name: /24 name changes/ })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: /24 name changes/ }));
    expect(screen.getByRole('searchbox')).toHaveValue('n1');
    expect(screen.getByText('N19')).toBeVisible();
  });
  it('shows both sides of a named collision, keeping callsign and name', () => {
    wrap(
      <WarningsList
        warnings={[
          {
            kind: 'wire_name',
            severity: 'problem',
            remediation: 'disambiguated',
            entityKind: 'Channel',
            original: 'North',
            exported: 'North2',
            entityId: 'a',
            peerId: 'b',
            limit: 0,
          },
        ]}
        channelLabel={(id) => (id === 'a' ? 'GB3XX — Glasgow North' : 'GB3YY — North')}
        mode="problems"
      />,
    );
    fireEvent.click(screen.getByText('1 name collision'));
    expect(screen.getByText('GB3XX — Glasgow North')).toBeVisible();
    expect(screen.getByText(/GB3YY — North/)).toBeVisible();
    expect(screen.getByText('North2')).toBeVisible();
  });
  it('keeps clean name changes outside Review and marks significant spaces', () => {
    const clean: ExportWarning = {
      ...cleanShorten(1),
      kind: 'wire_name',
      severity: 'info',
      remediation: 'shortened',
      original: 'Long name',
      exported: 'Short ',
      entityKind: 'Channel',
      limit: 6,
    };
    const view = wrap(<WarningsList warnings={[clean]} mode="problems" />);
    expect(screen.queryByTestId('warnings-list')).toBeNull();
    view.unmount();
    wrap(<WarningsList warnings={[clean]} mode="full" />);
    expect(screen.queryByText('Check before export')).toBeNull();
    fireEvent.click(screen.getByText('1 name change'));
    expect(screen.getByText('Short·')).toBeVisible();
  });
  it.each(['problems', 'full', 'recap'] as const)(
    '%s shows every general problem in full, even when they share a topic',
    (mode) => {
      wrap(
        <WarningsList
          warnings={['Channel overflow', 'Missing bank'].map((message) => ({
            kind: 'general',
            severity: 'problem',
            topic: 'Radio settings',
            message,
          }))}
          mode={mode}
        />,
      );
      expect(screen.getByText('Channel overflow')).toBeVisible();
      expect(screen.getByText('Missing bank')).toBeVisible();
    },
  );
  it('says the library is RX only when the build allows TX', () => {
    wrap(
      <WarningsList
        warnings={[
          {
            kind: 'build_default',
            severity: 'info',
            field: 'transmit',
            source: 'build',
            buildValue: 'Allow TX',
            libraryValue: 'RX only',
            changedCount: 1,
            changed: [{ channelId: 'a', label: 'GB3XX' }],
            kept: [],
          },
        ]}
        channelSettings={{
          channelCount: 1,
          buildDefaults: 1,
          overrideChannels: 0,
          choices: [
            {
              group: 'behaviour',
              entityId: 'a',
              label: 'GB3XX',
              field: 'Transmit permission',
              before: 'RX only',
              after: 'Allow TX',
              source: 'Build default',
            },
          ],
        }}
        mode="full"
      />,
    );
    expect(screen.getByText(/The library default is RX only/)).toBeVisible();
  });
  it('uses meaningful units on a chip', () => {
    wrap(<WarningsList warnings={[cleanShorten(1), unlinked('One zone')]} mode="chip" />);
    expect(screen.getByText('1 problem · 1 name change')).toBeVisible();
  });
  it('keeps satellite losses on the receipt', () => {
    const warnings: ExportWarning[] = [cleanShorten(1)];
    pushKepsExcludedWarning(warnings, {
      satelliteId: 'AO-91',
      transmitterId: null,
      reason: 'wrong mode',
    });
    wrap(<WarningsList warnings={warnings} mode="recap" />);
    expect(screen.getByText('Full report')).toBeVisible();
    fireEvent.click(screen.getByText('Satellite data left out'));
    expect(screen.getByText('AO-91')).toBeVisible();
    expect(screen.getByText('wrong mode')).toBeVisible();
  });
});

describe('WarningsList problems mode shows every problem (G55)', () => {
  const problems: ExportWarning[] = [
    {
      kind: 'wire_name',
      severity: 'problem',
      remediation: 'shortened',
      entityKind: 'Channel',
      original: 'ABCDEFGHIJKLMNOPQ',
      exported: 'ABCDEFGHIJKLMNOP',
      limit: 16,
    },
    {
      kind: 'wire_name',
      severity: 'problem',
      remediation: 'disambiguated',
      entityKind: 'Zone',
      original: 'Home',
      exported: 'Home2',
      limit: 16,
    },
    {
      kind: 'member_cap',
      severity: 'problem',
      capKind: 'zone-expanded-cap',
      label: 'Big zone',
      count: 300,
      cap: 250,
    },
    { kind: 'unlinked', severity: 'problem', message: 'Orphan included.' },
    { kind: 'general', severity: 'problem', message: 'A general problem.' },
    { kind: 'zone_order', severity: 'problem', zoneName: 'Zed' },
    { kind: 'zone_scan_set', severity: 'problem', issue: 'too-few', zoneName: 'Tiny', count: 1 },
    {
      kind: 'zone_scan_set',
      severity: 'problem',
      issue: 'firmware-too-old',
      reason: 'Firmware is old.',
    },
    {
      kind: 'zone_scan_set',
      severity: 'problem',
      issue: 'room-exceeded',
      limit: 10,
      needed: 12,
      unit: 'sets',
      consequence: 'Some are dropped.',
    },
  ];

  it.each(problems.map((w, i) => [`${w.kind} #${i}`, w] as const))(
    'renders something for %s',
    (_name, warning) => {
      wrap(<WarningsList warnings={[warning]} mode="problems" />);
      const list = screen.getByTestId('warnings-list');
      expect(list.textContent?.trim().length ?? 0).toBeGreaterThan(0);
    },
  );
});

describe('build defaults in place', () => {
  const note: ExportWarning = {
    kind: 'build_default',
    source: 'build',
    changed: [],
    severity: 'info',
    field: 'transmit',
    buildValue: 'Allow TX',
    libraryValue: 'RX only',
    changedCount: 3,
    kept: [{ channelId: 'a', label: 'GB3XX — Repeater', value: 'RX only' }],
  };

  it('shows them open and leaves them out of the folded notes', () => {
    wrap(<WarningsList warnings={[note, cleanShorten(1)]} mode="full" />);
    const block = screen.getByTestId('warnings-list');
    expect(block).toHaveTextContent('3 channels use Allow TX in this build');
    expect(block).toHaveTextContent('The library default is RX only.');
    expect(screen.getByText('1 name change')).toBeInTheDocument();
    fireEvent.click(screen.getByText('3 channels use Allow TX in this build'));
    expect(block).toHaveTextContent('GB3XX — Repeater');
  });

  it('counts open notices separately from details and keeps the TX result visible on Done', () => {
    const danger: ExportWarning = {
      ...note,
      field: 'transmit',
      buildValue: 'RX only',
      severity: 'problem',
      kept: [{ channelId: 'b', value: 'Allow TX', label: 'Harbour' }],
    };
    wrap(
      <WarningsList
        warnings={[danger, { ...note, field: 'txPermit' }, cleanShorten(1)]}
        mode="recap"
      />,
    );
    expect(screen.getByRole('heading', { name: '1 channel still allows TX' })).toBeVisible();
    expect(screen.getByText(/1 problem .*1 name change/)).toBeVisible();
  });

  it('shows an inherited RX only exception before expanding a large, searchable list', async () => {
    const kept = Array.from({ length: 1001 }, (_, i) => ({
      channelId: String(i),
      label: 'GB3' + i + ' — Hill ' + i,
      value: 'Allow TX',
    }));
    wrap(
      <WarningsList
        warnings={[
          {
            ...note,
            source: 'library',
            changedCount: 0,
            buildValue: 'RX only',
            severity: 'problem',
            kept,
          },
        ]}
        mode="problems"
      />,
    );
    expect(screen.getByText('1001 channels still allow TX')).toBeVisible();
    expect(screen.getByText(/uses the library default of RX only/)).toBeVisible();
    expect(screen.getByText('GB30 — Hill 0')).toBeVisible();
    expect(screen.queryByText('GB31000 — Hill 1000')).toBeNull();
    fireEvent.click(screen.getByText(/Show all 1001/));
    const search = await screen.findByLabelText('Find by callsign or name');
    fireEvent.click(screen.getByText('Next'));
    expect(screen.getByText('GB325 — Hill 25')).toBeVisible();
    fireEvent.change(search, { target: { value: 'gb31000' } });
    expect(screen.getByText('GB31000 — Hill 1000')).toBeVisible();
    fireEvent.change(search, { target: { value: 'hill 999' } });
    expect(screen.getByText('GB3999 — Hill 999')).toBeVisible();
  });

  it('shows no folded notes when they are the only info', () => {
    wrap(<WarningsList warnings={[note]} mode="full" />);
    expect(screen.queryByTestId('warnings-list-notes')).not.toBeInTheDocument();
  });

  it('puts a receive-only build that still transmits with the problems', () => {
    wrap(
      <WarningsList
        warnings={[
          { ...note, severity: 'problem', buildValue: 'RX only', libraryValue: 'Allow TX' },
        ]}
        mode="problems"
      />,
    );
    expect(screen.getByText('Check before writing')).toBeInTheDocument();
    expect(screen.getByText('GB3XX — Repeater')).toBeInTheDocument();
  });
});
